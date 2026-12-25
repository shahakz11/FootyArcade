/*
 * Playmaker / FootyArcade — Standalone Query-Parameter League Mode Runtime
 * Loaded after footy-permalink.min.js on hub-linked game pages.
 * When ?league={slug} is valid for the current game, fetches the compact
 * manifest from games/league-packs/{slug}/{gameId}/index.json, loads only the
 * required 10-puzzle chunk (and shared step-0 pool for player_chain), renders
 * a localized EN/ES league context bar, and scopes FootyStorage/localStorage
 * keys per league so daily streaks and Back-in-Time archives remain untouched.
 */
(function () {
  'use strict';

  const DOMESTIC_LEAGUE_MODES = [
    'top_scorers',
    'top_transfers',
    'linem_up',
    'transfer_destination',
    'teammates',
    'more_or_less',
    'passport_fc',
    'this_and_that',
    'club_connect',
    'player_chain',
    'played_with',
    'anyone_but',
  ];

  const LEAGUE_MODES = {
    'premier-league': DOMESTIC_LEAGUE_MODES,
    'la-liga': DOMESTIC_LEAGUE_MODES,
    'champions-league': DOMESTIC_LEAGUE_MODES,
    'serie-a': DOMESTIC_LEAGUE_MODES,
    bundesliga: DOMESTIC_LEAGUE_MODES,
    'ligue-1': DOMESTIC_LEAGUE_MODES,
    // club_connect is structurally club-only and excluded from the international World Cup hub
    'world-cup': [
      'top_scorers',
      'top_transfers',
      'linem_up',
      'transfer_destination',
      'teammates',
      'more_or_less',
      'passport_fc',
      'this_and_that',
      'player_chain',
      'played_with',
      'anyone_but',
    ],
  };

  let activeState = null;
  let pendingLoad = false;
  const replaySessions = typeof WeakMap === 'function' ? new WeakMap() : null;
  let fallbackReplaySession = null;

  function getReplaySession(st) {
    if (!st) return null;
    if (replaySessions) {
      let sess = replaySessions.get(st);
      if (!sess) {
        sess = { results: Object.create(null), inProgress: Object.create(null) };
        replaySessions.set(st, sess);
      }
      return sess;
    }
    if (!fallbackReplaySession || fallbackReplaySession.state !== st) {
      fallbackReplaySession = {
        state: st,
        results: Object.create(null),
        inProgress: Object.create(null),
      };
    }
    return fallbackReplaySession;
  }

  function resolveLeagueHubUrl(slug, es) {
    if (!Object.prototype.hasOwnProperty.call(LEAGUE_MODES, slug)) return es ? '/es/' : '/';
    return es ? `/es/ligas/${slug === 'world-cup' ? 'mundial' : slug}/` : `/leagues/${slug}/`;
  }

  function readLeagueStorage(gameId, slug) {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(`footy_v2_${gameId}_league_${slug}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function getSolvedPuzzleNums(data) {
    const solved = new Set();
    const hist = data && data.history && typeof data.history === 'object' ? data.history : {};
    Object.keys(hist).forEach((k) => {
      if (typeof k === 'string' && !k.startsWith('bit_')) {
        const n = parseInt(k, 10);
        if (Number.isFinite(n) && n >= 1) solved.add(n);
      }
    });
    return solved;
  }

  function getPackProgress(gameIdArg) {
    const st = activeState;
    if (!st || (gameIdArg && st.gameId !== gameIdArg)) return null;
    const total = Math.max(1, Number(st.total) || 1);
    const puzzles = Array.isArray(st.puzzles) ? st.puzzles : null;
    const hrefSource = puzzles || st.manifest || null;

    if (st.isReplay) {
      const currentDone = Math.min(total, Math.max(1, (Number(st.index) || 0) + 1));
      const hasNext = st.index + 1 < total;
      const nextIdx = hasNext ? st.index + 1 : -1;
      const nextHref =
        nextIdx >= 0 ? buildPuzzleHref(st.gameId, st.slug, nextIdx, hrefSource, true) : null;
      return {
        solved: currentDone,
        total,
        remaining: Math.max(0, total - currentDone),
        percent: Math.round((currentDone / total) * 100),
        allCompleted: !hasNext,
        nextIndex: nextIdx,
        nextHref,
      };
    }

    const data = readLeagueStorage(st.gameId, st.slug);
    const solvedSet = getSolvedPuzzleNums(data);
    const solved = Math.min(total, solvedSet.size);

    let nextIdx = -1;
    if (solved < total) {
      for (let offset = 1; offset <= total; offset++) {
        const idx = (st.index + offset) % total;
        const entry = puzzles && puzzles[idx];
        const pNum =
          entry && typeof entry.puzzle_num === 'number' && entry.puzzle_num > 0
            ? entry.puzzle_num
            : idx + 1;
        if (!solvedSet.has(pNum)) {
          nextIdx = idx;
          break;
        }
      }
    }

    const nextHref =
      nextIdx >= 0 ? buildPuzzleHref(st.gameId, st.slug, nextIdx, hrefSource, false) : null;
    return {
      solved,
      total,
      remaining: Math.max(0, total - solved),
      percent: Math.round((solved / total) * 100),
      allCompleted: solved >= total,
      nextIndex: nextIdx,
      nextHref,
    };
  }

  function stripLeagueParamsFromUrl() {
    if (typeof window === 'undefined' || !window.location?.search) return;
    try {
      const params = new URLSearchParams(window.location.search);
      let changed = false;
      for (const k of ['league', 'p', 'idx', 'match', 'replay']) {
        if (params.has(k)) {
          params.delete(k);
          changed = true;
        }
      }
      if (!changed) return;
      const qs = params.toString();
      const nextUrl = `${window.location.pathname || ''}${qs ? `?${qs}` : ''}${window.location.hash || ''}`;
      window.history?.replaceState?.(window.history.state || null, '', nextUrl);
    } catch (_) {}
  }

  function hasBootSignal(searchRe, hashRe, prefixRe) {
    try {
      const { hash = '', search = '' } = (typeof window !== 'undefined' && window.location) || {};
      if (searchRe.test(search) || hashRe.test(hash)) return true;
      const ss = typeof window !== 'undefined' ? window.sessionStorage : null;
      if (ss) {
        if (typeof ss.length === 'number' && typeof ss.key === 'function') {
          for (let i = 0; i < ss.length; i++) {
            if (prefixRe.test(ss.key(i) || '')) return true;
          }
        } else if (typeof ss.getItem === 'function' && activeState) {
          const suffix = `${activeState.storageGameId}_${activeState.puzzleNum}`;
          if (
            (prefixRe.test('fa_challenge_') && ss.getItem(`fa_challenge_${suffix}`)) ||
            (prefixRe.test('fa_oc_scope_') && ss.getItem(`fa_oc_scope_${suffix}`))
          ) {
            return true;
          }
        }
      }
    } catch (_) {}
    return false;
  }

  function autoInitLeagueUi() {
    if (typeof window === 'undefined') return;
    const ui = window.FootyUI;
    if (!ui) return;

    if (
      hasBootSignal(
        /[?&](?:oc=|c=|mode=open-challenge)/,
        /[#&](?:oc|c)=/,
        /^fa_(?:oc_scope|challenge)_/
      )
    ) {
      if (typeof ui.autoInitChallenge === 'function') {
        ui.autoInitChallenge();
      } else {
        ui.initChallenge?.();
        ui.initOpenChallenge?.();
      }
    }

    if (typeof ui.autoInitHowToPlay === 'function') {
      ui.autoInitHowToPlay();
    } else if (typeof document !== 'undefined') {
      const htpModal = document.getElementById?.('how-to-play-modal');
      const gameId = ui.resolveOnboardingGameId?.() || '';
      if (
        htpModal &&
        !htpModal.dataset?.htp &&
        !hasBootSignal(
          /[?&](?:oc=|mode=(?:open-challenge|pass-and-play(?:&|$)))/,
          /[#&]oc=/,
          /^fa_oc_scope_/
        ) &&
        ui.shouldAutoOpenHowToPlay?.(gameId)
      ) {
        ui.initHowToPlay?.();
      }
    }
  }

  function fallbackToDaily(opts, startFn, origBoot) {
    activeState = null;
    pendingLoad = false;
    if (typeof window !== 'undefined' && window.FootyLeagueMode) {
      window.FootyLeagueMode.active = null;
    }
    stripLeagueParamsFromUrl();
    const res = typeof origBoot === 'function' ? origBoot(opts, startFn) : undefined;
    if (typeof window !== 'undefined') {
      window.FootyUI?.trackEvent?.('page_view', { league_id: '' });
      autoInitLeagueUi();
      window.FootyUI?.initGameSuggestions?.();
    }
    return res;
  }

  function getStaticLeagueSlug() {
    if (typeof document === 'undefined') return '';
    let raw = '';
    if (document.body && typeof document.body.getAttribute === 'function') {
      raw = document.body.getAttribute('data-league-slug') || '';
    }
    if (!raw && typeof document.querySelector === 'function') {
      const el = document.querySelector('[data-league-slug]');
      if (el && typeof el.getAttribute === 'function') {
        raw = el.getAttribute('data-league-slug') || '';
      }
    }
    const slug = String(raw || '')
      .trim()
      .toLowerCase();
    return slug && Object.prototype.hasOwnProperty.call(LEAGUE_MODES, slug) ? slug : '';
  }

  function parseLeagueParams(search, pathname, gameId) {
    const path =
      typeof pathname === 'string'
        ? pathname
        : typeof window !== 'undefined' && window.location && window.location.pathname
          ? window.location.pathname
          : '';
    // Never hijack permalink (_pN.html) or back-in-time (_dN.html) archive routes
    if (/_(?:p|d)\d+\.html$/i.test(path)) return null;

    const rawSearch =
      typeof search === 'string'
        ? search
        : typeof window !== 'undefined' && window.location && window.location.search
          ? window.location.search
          : '';

    let params = null;
    if (rawSearch) {
      try {
        params = new URLSearchParams(rawSearch);
      } catch (_) {
        params = null;
      }
    }

    const querySlug = params ? (params.get('league') || '').trim().toLowerCase() : '';
    const allowStaticFallback = !(typeof pathname === 'string' && /\/games\//i.test(pathname));
    const staticSlug = !querySlug && allowStaticFallback ? getStaticLeagueSlug() : '';
    const slug = querySlug || staticSlug;
    if (!slug || !Object.prototype.hasOwnProperty.call(LEAGUE_MODES, slug)) return null;
    if (gameId && LEAGUE_MODES[slug].indexOf(gameId) === -1) return null;

    const match = params ? (params.get('match') || '').trim() : '';
    const rawPage = params ? params.get('p') || params.get('idx') || '1' : '1';
    const parsedPage = parseInt(rawPage, 10);
    const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const rawReplay = params ? (params.get('replay') || '').trim().toLowerCase() : '';
    const replay = rawReplay === '1' || rawReplay === 'true';

    return { league: slug, match, page, replay, isStatic: Boolean(!querySlug && staticSlug) };
  }

  function resolveLeaguePacksBase() {
    let base = '../games/league-packs';
    try {
      const assetPrefix =
        typeof document !== 'undefined' &&
        document.body &&
        typeof document.body.getAttribute === 'function'
          ? document.body.getAttribute('data-asset-prefix') || ''
          : '';
      if (assetPrefix) {
        return `${assetPrefix}games/league-packs`;
      }
      const pathname =
        typeof window !== 'undefined' && window.location && window.location.pathname
          ? window.location.pathname
          : '';
      if (pathname.includes('/es/ligas/')) {
        base = '../../../../games/league-packs';
      } else if (pathname.includes('/leagues/')) {
        base = '../../../games/league-packs';
      } else if (pathname.includes('/es/games/')) {
        base = '../../games/league-packs';
      } else {
        const cat = typeof window !== 'undefined' && window.FootyUI && window.FootyUI.FootyCatalog;
        const catBase = cat && typeof cat.getConfig === 'function' ? cat.getConfig().baseUrl : '';
        if (typeof catBase === 'string' && /\/catalog\/?$/.test(catBase)) {
          base = catBase.replace(/\/catalog\/?$/, '/league-packs');
        }
      }
    } catch (_) {}
    return base;
  }

  function getAssetVersion() {
    try {
      const cat = typeof window !== 'undefined' && window.FootyUI && window.FootyUI.FootyCatalog;
      const version = cat && typeof cat.getConfig === 'function' ? cat.getConfig().version : '';
      return typeof version === 'string' && version ? version : '';
    } catch (_) {
      return '';
    }
  }

  function normalizePrefetchUrl(url) {
    if (typeof url !== 'string' || !url) return '';
    try {
      if (
        typeof URL === 'function' &&
        typeof window !== 'undefined' &&
        window.location &&
        window.location.href
      ) {
        return new URL(url, window.location.href).href;
      }
    } catch (_) {}
    return url;
  }

  function resolveLeaguePackUrl(league, gameId) {
    const base = resolveLeaguePacksBase();
    const version = getAssetVersion();
    const q = version ? `?v=${encodeURIComponent(version)}` : '';
    return `${base}/${encodeURIComponent(league)}/${encodeURIComponent(gameId)}/index.json${q}`;
  }

  function resolveLeagueChunkUrl(league, gameId, chunkIdx, chunkHash) {
    const base = resolveLeaguePacksBase();
    const q = chunkHash ? `?v=${encodeURIComponent(chunkHash)}` : '';
    return `${base}/${encodeURIComponent(league)}/${encodeURIComponent(gameId)}/c${chunkIdx}.json${q}`;
  }

  function resolveLeaguePoolUrl(poolId, poolHash) {
    const base = resolveLeaguePacksBase();
    const q = poolHash ? `?v=${encodeURIComponent(poolHash)}` : '';
    return `${base}/_pools/${encodeURIComponent(poolId)}.json${q}`;
  }

  function selectPuzzleIndex(manifestOrPuzzles, parsed) {
    if (Array.isArray(manifestOrPuzzles)) {
      const puzzles = manifestOrPuzzles;
      if (puzzles.length === 0) return -1;
      if (parsed && parsed.match) {
        const target = String(parsed.match).trim();
        const matchIdx = puzzles.findIndex((entry) => {
          if (!entry) return false;
          const mid =
            entry.match_id !== undefined && entry.match_id !== null ? String(entry.match_id) : '';
          const dgid =
            entry.data && entry.data.game_id !== undefined && entry.data.game_id !== null
              ? String(entry.data.game_id)
              : '';
          return (mid && mid === target) || (dgid && dgid === target);
        });
        if (matchIdx !== -1) return matchIdx;
      }
      const page = parsed && Number.isFinite(parsed.page) ? parsed.page : 1;
      return Math.max(0, Math.min(puzzles.length - 1, page - 1));
    }

    const manifest = manifestOrPuzzles;
    const total = manifest && Number.isFinite(Number(manifest.count)) ? Number(manifest.count) : 0;
    if (total <= 0) return -1;
    if (parsed && parsed.match && Array.isArray(manifest.match_ids)) {
      const target = String(parsed.match).trim();
      const matchIdx = manifest.match_ids.findIndex(
        (mid) => mid !== undefined && mid !== null && String(mid) === target
      );
      if (matchIdx !== -1) return matchIdx;
    }
    const page = parsed && Number.isFinite(parsed.page) ? parsed.page : 1;
    return Math.max(0, Math.min(total - 1, page - 1));
  }

  function buildPuzzleHref(gameId, slug, index, manifestOrPuzzles, replay) {
    const isStatic = getStaticLeagueSlug() === slug;
    const useReplay =
      replay !== undefined
        ? Boolean(replay)
        : Boolean(
            activeState &&
            activeState.isReplay &&
            activeState.gameId === gameId &&
            activeState.slug === slug
          );
    const replaySuffix = useReplay ? '&replay=1' : '';
    if (gameId === 'linem_up' && manifestOrPuzzles) {
      let mid = '';
      if (Array.isArray(manifestOrPuzzles)) {
        const entry = manifestOrPuzzles[index];
        if (entry) {
          mid =
            entry.match_id || (entry.data && entry.data.game_id ? String(entry.data.game_id) : '');
        }
      } else if (Array.isArray(manifestOrPuzzles.match_ids)) {
        const rawMid = manifestOrPuzzles.match_ids[index];
        mid = rawMid !== undefined && rawMid !== null ? String(rawMid) : '';
      }
      if (mid) {
        return isStatic
          ? `?match=${encodeURIComponent(mid)}${replaySuffix}`
          : `${gameId}.html?league=${encodeURIComponent(slug)}&match=${encodeURIComponent(mid)}${replaySuffix}`;
      }
    }
    return isStatic
      ? `?p=${index + 1}${replaySuffix}`
      : `${gameId}.html?league=${encodeURIComponent(slug)}&p=${index + 1}${replaySuffix}`;
  }

  const lmIcon = (name, size = 16) =>
    `<span class="material-symbols-outlined" style="font-size:${size}px" aria-hidden="true">${name}</span>`;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function injectStyles() {
    if (typeof document === 'undefined' || !document.head) return;
    if (document.getElementById('fa-league-mode-styles')) return;
    const style = document.createElement('style');
    style.id = 'fa-league-mode-styles';
    style.textContent =
      '#fa-league-mode-bar,.fa-lm-hub-label,.fa-lm-hub-count,.fa-lm-hub-cta,.fa-lm-card-count,.fa-lm-completed-badge,.fa-lm-err-title,.fa-lm-err-btn{' +
      'font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);}' +
      '#fa-league-mode-bar{' +
      'width:100%;max-width:48rem;margin:0 auto 1rem;padding:.625rem .875rem;' +
      'border-radius:1rem;border:1px solid var(--fa-input-border-resting);' +
      'background:var(--fa-strip-bg);' +
      'backdrop-filter:blur(12px);display:flex;flex-wrap:wrap;align-items:center;' +
      'justify-content:space-between;gap:.5rem .75rem;box-shadow:var(--fa-strip-shadow);' +
      'box-sizing:border-box;overflow-wrap:anywhere;}' +
      '#fa-league-mode-bar .fa-lm-left,#fa-league-mode-bar .fa-lm-actions{' +
      'display:flex;flex-wrap:wrap;align-items:center;gap:.45rem;}' +
      '#fa-league-mode-bar .fa-lm-badge{' +
      'display:inline-flex;align-items:center;gap:.35rem;font-size:.75rem;font-weight:700;' +
      'letter-spacing:.06em;text-transform:uppercase;color:rgb(var(--fa-accent-rgb,57,255,20));}' +
      '#fa-league-mode-bar .fa-lm-counter{' +
      'display:inline-flex;align-items:center;padding:.18rem .55rem;border-radius:9999px;' +
      'background:var(--fa-surface-subtle-bg);border:1px solid var(--fa-input-border-resting);' +
      'color:var(--fa-text-primary);font-size:.72rem;font-weight:700;letter-spacing:.04em;}' +
      '#fa-league-mode-bar .fa-lm-replay-badge{' +
      'display:inline-flex;align-items:center;padding:.18rem .5rem;border-radius:9999px;' +
      'background:rgba(var(--fa-accent-rgb,57,255,20),.12);border:1px solid rgb(var(--fa-accent-rgb,57,255,20));' +
      'color:rgb(var(--fa-accent-rgb,57,255,20));font-size:.68rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase;}' +
      '#fa-league-mode-bar .fa-lm-btn,.fa-lm-hub-icon,.fa-lm-hub-cta,.fa-lm-err-btn{' +
      'display:inline-flex;align-items:center;justify-content:center;}' +
      '#fa-league-mode-bar .fa-lm-btn{' +
      'gap:.2rem;min-height:36px;padding:.35rem .65rem;border-radius:.625rem;' +
      'border:1px solid var(--fa-input-border-resting);background:var(--fa-surface-subtle-bg);' +
      'color:var(--fa-text-primary);font-size:.72rem;font-weight:600;text-decoration:none;' +
      'letter-spacing:.04em;text-transform:uppercase;transition:background .15s,border-color .15s;white-space:nowrap;}' +
      '#fa-league-mode-bar .fa-lm-btn:hover:not(.fa-lm-disabled){background:var(--fa-surface-subtle-hover-bg);border-color:var(--fa-text-secondary);}' +
      '#fa-league-mode-bar .fa-lm-btn.fa-lm-daily{border-color:rgb(var(--fa-accent-rgb,57,255,20));color:rgb(var(--fa-accent-rgb,57,255,20));background:rgba(var(--fa-accent-rgb,57,255,20),.08);}' +
      '#fa-league-mode-bar .fa-lm-btn.fa-lm-disabled{opacity:.35;pointer-events:none;cursor:default;}' +
      '#fa-league-hub-progress{background:var(--fa-strip-bg);' +
      'backdrop-filter:blur(12px);border:1px solid var(--fa-input-border-resting);border-radius:.875rem;' +
      'padding:.875rem 1.25rem;display:flex;flex-wrap:wrap;align-items:center;' +
      'justify-content:space-between;gap:.875rem 1.25rem;box-shadow:var(--fa-strip-shadow);}' +
      '#fa-league-hub-progress.hidden{display:none!important;}' +
      '.fa-lm-hub-left{display:flex;flex-wrap:wrap;align-items:center;gap:.65rem 1rem;min-width:0;}' +
      '.fa-lm-hub-title-row{display:flex;align-items:center;gap:.6rem;}' +
      '.fa-lm-hub-icon{width:28px;height:28px;border-radius:.375rem;border:1px solid var(--fa-correct-hex);background:rgba(var(--fa-correct-rgb,57,255,20),.12);color:var(--fa-correct-hex);flex-shrink:0;}' +
      '.fa-lm-hub-label{font-size:.75rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--fa-text-strong);}' +
      '.fa-lm-hub-bar-wrap{display:flex;align-items:center;gap:.75rem;}' +
      '.fa-lm-hub-track{width:9rem;height:6px;box-sizing:content-box;border-radius:9999px;background:var(--fa-stats-bar-bg);border:1px solid var(--fa-input-border-resting);overflow:hidden;flex-shrink:0;}' +
      '.fa-lm-hub-fill{height:100%;border-radius:9999px;background:var(--fa-correct-hex);transition:width .3s ease;}' +
      '.fa-lm-hub-count{font-size:.75rem;font-weight:500;color:var(--fa-text-muted);white-space:nowrap;}' +
      '.fa-lm-hub-cta{gap:.45rem;min-height:36px;border-radius:9999px;background:var(--fa-cta-start);color:var(--fa-cta-text);padding:.45rem 1rem;' +
      'font-size:.75rem;font-weight:800;letter-spacing:.04em;text-transform:uppercase;text-decoration:none;' +
      'box-shadow:var(--fa-cta-shadow);transition:filter .15s ease;flex-shrink:0;}' +
      '.fa-lm-hub-cta:hover{filter:brightness(1.1);}' +
      '.fa-lm-card-progress{display:flex;align-items:center;gap:.75rem;margin-bottom:.75rem;}' +
      '.fa-lm-card-track{flex:1 1 auto;height:4px;box-sizing:content-box;border-radius:9999px;background:var(--fa-stats-bar-bg);border:1px solid var(--fa-input-border-resting);overflow:hidden;}' +
      '.fa-lm-card-fill{height:100%;border-radius:9999px;background:var(--fa-lm-fill,var(--fa-correct-hex));transition:width .3s ease;}' +
      '.fa-lm-card-count{font-size:.6875rem;font-weight:600;white-space:nowrap;}' +
      '.fa-lm-card-count:not([class*="fa-accent-"]){color:var(--fa-text-muted);}' +
      '.fa-lm-badge-group{display:inline-flex;align-items:center;gap:.45rem;flex-wrap:wrap;justify-content:flex-end;}' +
      '.fa-lm-completed-badge{padding:.125rem .625rem;border-radius:9999px;border:1px solid currentColor;font-size:.625rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase;}' +
      '.fa-lm-completed-badge[class*="fa-accent-badge-"]{border-color:currentColor;}' +
      '#fa-league-error-banner{width:100%;max-width:48rem;margin:0 auto 1.25rem;padding:1rem 1.25rem;border-radius:1rem;' +
      'border:1px solid var(--fa-error-banner-border);background:var(--fa-error-banner-bg);' +
      'box-shadow:var(--fa-strip-shadow);color:var(--fa-error-banner-text);box-sizing:border-box;}' +
      '.fa-lm-err-head{display:flex;align-items:flex-start;gap:.65rem;margin-bottom:.75rem;}' +
      '.fa-lm-err-icon{color:var(--fa-error-text);flex-shrink:0;margin-top:2px;}' +
      '.fa-lm-err-title{margin:0 0 .2rem;font-size:.82rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--fa-error-text);}' +
      '.fa-lm-err-desc{margin:0;font-size:.84rem;line-height:1.45;color:var(--fa-text-secondary);}' +
      '.fa-lm-err-actions{display:flex;flex-wrap:wrap;gap:.5rem;}' +
      '.fa-lm-err-btn{gap:.35rem;min-height:38px;padding:.45rem .85rem;border-radius:.625rem;border:1px solid var(--fa-input-border-resting);' +
      'background:var(--fa-surface-subtle-bg);color:var(--fa-text-primary);font-size:.72rem;font-weight:700;letter-spacing:.04em;text-transform:uppercase;text-decoration:none;cursor:pointer;}' +
      '.fa-lm-err-btn:hover{background:var(--fa-surface-subtle-hover-bg);}' +
      '.fa-lm-err-btn.is-primary{background:var(--fa-cta-start);color:var(--fa-cta-text);border-color:var(--fa-cta-start);}' +
      '.fa-lm-err-btn.is-primary:hover{filter:brightness(1.08);}' +
      '@media(max-width:639px){' +
      '#fa-league-mode-bar{flex-wrap:nowrap;align-items:center;justify-content:space-between;padding:.35rem .5rem;gap:.35rem;margin-bottom:.5rem;}' +
      '#fa-league-mode-bar .fa-lm-left{min-width:0;flex:1 1 auto;flex-wrap:nowrap;gap:.3rem;overflow:hidden;}' +
      '#fa-league-mode-bar .fa-lm-badge{min-width:0;overflow:hidden;font-size:.68rem;gap:.25rem;}' +
      '#fa-league-mode-bar .fa-lm-badge>span:not(.material-symbols-outlined){overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}' +
      '#fa-league-mode-bar .fa-lm-counter{flex-shrink:0;padding:.1rem .4rem;font-size:.65rem;}' +
      '#fa-league-mode-bar .fa-lm-actions{width:auto;flex:0 0 auto;flex-wrap:nowrap;justify-content:flex-end;gap:.25rem;}' +
      '#fa-league-mode-bar .fa-lm-btn{font-size:.65rem;}' +
      '#fa-league-mode-bar #fa-lm-prev,#fa-league-mode-bar #fa-lm-next{flex:0 0 44px;width:44px;min-width:44px;min-height:44px;padding:0;gap:0;position:relative;}' +
      '#fa-league-mode-bar #fa-lm-prev>span:not(.material-symbols-outlined),#fa-league-mode-bar #fa-lm-next>span:not(.material-symbols-outlined),#fa-league-mode-bar #fa-lm-hub>span:not(.material-symbols-outlined),#fa-league-mode-bar #fa-lm-daily>span:not(.material-symbols-outlined){position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0;}' +
      '#fa-league-mode-bar #fa-lm-hub,#fa-league-mode-bar #fa-lm-daily{flex:0 0 44px;width:44px;min-width:44px;min-height:44px;padding:0;gap:0;position:relative;}' +
      '#fa-league-mode-bar #fa-lm-daily>svg{display:block;}' +
      '#fa-league-hub-progress{padding:.85rem 1rem;}' +
      '.fa-lm-hub-cta,.fa-lm-hub-bar-wrap{width:100%;}' +
      '.fa-lm-hub-track{flex:1 1 auto;width:auto;}' +
      '.fa-lm-err-btn{flex:1 1 auto;}}';
    document.head.appendChild(style);
  }

  function renderContextBar(state, puzzles) {
    if (typeof document === 'undefined') return;
    const mount = () => {
      if (activeState !== state) return;
      injectStyles();
      const es = typeof FootyI18n !== 'undefined' && FootyI18n.isSpanish();
      const prevHref =
        state.index > 0
          ? buildPuzzleHref(state.gameId, state.slug, state.index - 1, puzzles, state.isReplay)
          : null;
      const nextHref =
        state.index < state.total - 1
          ? buildPuzzleHref(state.gameId, state.slug, state.index + 1, puzzles, state.isReplay)
          : null;

      const prevLabel = es ? 'Anterior' : 'Previous';
      const nextLabel = es ? 'Siguiente' : 'Next';
      const hubLabel = es ? 'Hub Liga' : 'League Hub';
      const dailyLabel = es ? 'Reto Diario' : 'Daily Puzzle';
      const navAria = es ? `Modo Liga: ${state.leagueName}` : `League Mode: ${state.leagueName}`;
      const iconName = state.slug === 'world-cup' ? 'public' : 'emoji_events';

      const prevHtml = prevHref
        ? `<a id="fa-lm-prev" class="fa-lm-btn" href="${escapeHtml(prevHref)}" aria-label="${es ? 'Anterior puzzle de la liga' : 'Previous league puzzle'}">${lmIcon('chevron_left')}<span>${prevLabel}</span></a>`
        : `<span id="fa-lm-prev" class="fa-lm-btn fa-lm-disabled" aria-disabled="true">${lmIcon('chevron_left')}<span>${prevLabel}</span></span>`;

      const nextHtml = nextHref
        ? `<a id="fa-lm-next" class="fa-lm-btn" href="${escapeHtml(nextHref)}" aria-label="${es ? 'Siguiente puzzle de la liga' : 'Next league puzzle'}"><span>${nextLabel}</span>${lmIcon('chevron_right')}</a>`
        : `<span id="fa-lm-next" class="fa-lm-btn fa-lm-disabled" aria-disabled="true"><span>${nextLabel}</span>${lmIcon('chevron_right')}</span>`;

      const existing = document.getElementById('fa-league-mode-bar');
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

      const bar = document.createElement('nav');
      bar.id = 'fa-league-mode-bar';
      bar.setAttribute('aria-label', navAria);
      bar.setAttribute('data-league', state.slug);
      const replayBadgeHtml = state.isReplay
        ? `<span id="fa-lm-replay-badge" class="fa-lm-replay-badge">${es ? 'REPETICION' : 'REPLAY'}</span>`
        : '';

      bar.innerHTML =
        `<div class="fa-lm-left">` +
        `<span class="fa-lm-badge">${lmIcon(iconName)}<span>${escapeHtml(state.leagueName)}</span></span>` +
        `<span id="fa-lm-counter" class="fa-lm-counter">${state.index + 1} / ${state.total}</span>` +
        replayBadgeHtml +
        `</div>` +
        `<div class="fa-lm-actions">` +
        prevHtml +
        nextHtml +
        `<a id="fa-lm-hub" class="fa-lm-btn" href="${escapeHtml(state.hubUrl)}" title="${escapeHtml(hubLabel)}">${lmIcon('arrow_back', 15)}<span>${hubLabel}</span></a>` +
        `<a id="fa-lm-daily" class="fa-lm-btn fa-lm-daily" href="${escapeHtml(state.dailyUrl)}" title="${escapeHtml(dailyLabel)}"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg><span>${dailyLabel}</span></a>` +
        `</div>`;

      if (typeof bar.addEventListener === 'function') {
        const BAR_ACTIONS = {
          'fa-lm-prev': 'prev',
          'fa-lm-next': 'next',
          'fa-lm-hub': 'hub',
          'fa-lm-daily': 'daily',
        };
        bar.addEventListener('click', (event) => {
          const rawTarget = event && event.target;
          if (!rawTarget) return;
          let control =
            typeof rawTarget.closest === 'function'
              ? rawTarget.closest('#fa-lm-prev, #fa-lm-next, #fa-lm-hub, #fa-lm-daily')
              : null;
          if (!control) {
            let node = rawTarget;
            let depth = 0;
            while (node && depth < 6) {
              if (node.id && Object.prototype.hasOwnProperty.call(BAR_ACTIONS, node.id)) {
                control = node;
                break;
              }
              node = node.parentNode || node.parentElement;
              depth += 1;
            }
          }
          if (!control) return;
          const tag = String(control.tagName || '').toUpperCase();
          if (
            tag !== 'A' ||
            control.getAttribute?.('aria-disabled') === 'true' ||
            control.classList?.contains?.('fa-lm-disabled')
          ) {
            return;
          }
          const action = BAR_ACTIONS[control.id];
          if (!action) return;
          const track =
            typeof window !== 'undefined' && window.FootyUI && window.FootyUI.trackEvent;
          if (typeof track !== 'function') return;
          const payload = {
            league_id: state.slug,
            method: action,
            useBeacon: true,
            extraDetails: `surface: league_bar | action: ${action}`,
          };
          if (action === 'hub') payload.to_game = 'leagues';
          else if (action === 'daily') payload.to_game = state.gameId;
          track('league_nav_click', payload);
        });
      }

      const main = (document.querySelector && document.querySelector('main')) || document.body;
      if (main) {
        if (main.firstChild && typeof main.insertBefore === 'function') {
          main.insertBefore(bar, main.firstChild);
        } else if (typeof main.appendChild === 'function') {
          main.appendChild(bar);
        }
      }

      const hideDuplicateBadge = () => {
        const badge = document.getElementById('puzzle-badge');
        if (badge) {
          badge.classList?.add?.('hidden');
          badge.setAttribute?.('data-fa-lm-hidden', '1');
        }
      };
      hideDuplicateBadge();
      if (typeof setTimeout === 'function') setTimeout(hideDuplicateBadge, 50);
    };

    if (document.readyState !== 'loading') {
      mount();
    } else {
      document.addEventListener('DOMContentLoaded', mount, { once: true });
    }
  }

  function removeContextBar() {
    if (typeof document === 'undefined') return;
    const remove = () => {
      const existing = document.getElementById('fa-league-mode-bar');
      if (
        existing &&
        existing.parentNode &&
        typeof existing.parentNode.removeChild === 'function'
      ) {
        existing.parentNode.removeChild(existing);
      }
      const badge = document.getElementById('puzzle-badge');
      if (badge && badge.getAttribute?.('data-fa-lm-hidden') === '1') {
        badge.classList?.remove?.('hidden');
        badge.removeAttribute?.('data-fa-lm-hidden');
      }
    };
    remove();
    if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', remove, { once: true });
    }
  }

  function tagStageError(err, stage, code) {
    if (err && typeof err === 'object') {
      if (!err._faStage && stage) err._faStage = stage;
      if (!err._faCode && code) err._faCode = code;
      return err;
    }
    const wrapped = new Error(code || 'load_failed');
    if (stage) wrapped._faStage = stage;
    if (code) wrapped._faCode = code;
    return wrapped;
  }

  function sanitizePackLoadErrorReason(errorCtx) {
    const err =
      errorCtx && typeof errorCtx === 'object' && 'error' in errorCtx ? errorCtx.error : errorCtx;
    const rawStage =
      (err && typeof err === 'object' && err._faStage) ||
      (errorCtx && typeof errorCtx === 'object' && errorCtx.stage) ||
      'pack';
    const stage =
      rawStage === 'manifest' || rawStage === 'chunk' || rawStage === 'pool' ? rawStage : 'pack';
    const rawCode =
      err && typeof err === 'object' && typeof err._faCode === 'string' ? err._faCode : '';
    if (/^(?:http_\d{3}|http_error|invalid_json)$/.test(rawCode)) {
      return `${stage}_${rawCode}`;
    }
    const firstLine = String(err && typeof err === 'object' ? err.message || '' : err || '')
      .split(/[\r\n]/)[0]
      .trim()
      .toLowerCase();
    let code = 'load_failed';
    if (firstLine.includes('empty league pack')) code = 'empty_pack';
    else if (firstLine.includes('missing puzzle entry')) code = 'missing_entry';
    else if (firstLine.includes('invalid valid_players_pool')) code = 'invalid_pool_ref';
    else if (firstLine.includes('invalid player_chain pool')) code = 'invalid_pool_payload';
    else if (firstLine.includes('fetch unavailable')) code = 'fetch_unavailable';
    else if (/^http_\d{3}$/.test(firstLine)) code = firstLine;
    else if (firstLine.includes('http error') || firstLine === 'http_error') code = 'http_error';
    else if (/abort|timeout|timed out/.test(firstLine)) code = 'timeout';
    else if (/json|unexpected token/.test(firstLine) || (err && err.name === 'SyntaxError')) {
      code = 'invalid_json';
    } else if (
      /network|failed to fetch|load failed|offline/.test(firstLine) ||
      (err && err.name === 'TypeError')
    ) {
      code = 'network_error';
    }
    return `${stage}_${code}`;
  }

  function renderErrorBanner(parsed, opts, startFn, origBoot, errorCtx) {
    if (typeof document === 'undefined') return;
    const mount = () => {
      removeContextBar();
      injectStyles();
      const es = typeof FootyI18n !== 'undefined' && FootyI18n.isSpanish();
      const hubUrl = resolveLeagueHubUrl(parsed.league, es);
      const gameId =
        (opts && opts.gameId) ||
        parsed.gameId ||
        (typeof window !== 'undefined' && window.GAME_ID) ||
        '';
      const reason = sanitizePackLoadErrorReason(errorCtx);
      const titleText = es
        ? 'No se pudo cargar el pack de liga'
        : 'Could not load League Mode pack';
      const descText = es
        ? 'Hubo un problema de conexión al cargar este puzzle de liga. Puedes reintentar, volver al hub de la liga o jugar el reto diario.'
        : 'There was a network error loading this league puzzle pack. You can retry, return to the league hub, or play today’s Daily Puzzle instead.';
      const retryLabel = es ? 'Reintentar' : 'Retry';
      const hubLabel = es ? 'Volver al Hub de la Liga' : 'Back to League Hub';
      const dailyLabel = es ? 'Jugar Reto Diario' : 'Play Daily Puzzle Instead';

      const track = typeof window !== 'undefined' && window.FootyUI && window.FootyUI.trackEvent;
      if (typeof track === 'function') {
        track('league_pack_load_error', {
          league_id: parsed.league,
          game_id: gameId,
          gameId,
          reason,
          extraDetails: `surface: league_error_banner | reason: ${reason}`,
        });
      }

      const trackErrorRecovery = (method, toGame) => {
        const trackFn =
          typeof window !== 'undefined' && window.FootyUI && window.FootyUI.trackEvent;
        if (typeof trackFn !== 'function') return;
        const payload = {
          league_id: parsed.league,
          game_id: gameId,
          gameId,
          method,
          useBeacon: true,
          extraDetails: `surface: league_error_banner | action: ${method}`,
        };
        if (toGame) payload.to_game = toGame;
        trackFn('league_nav_click', payload);
      };

      const existing = document.getElementById('fa-league-error-banner');
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

      const banner = document.createElement('section');
      banner.id = 'fa-league-error-banner';
      banner.setAttribute('role', 'alert');
      banner.setAttribute('data-league', parsed.league);
      banner.innerHTML =
        `<div class="fa-lm-err-head">` +
        `<span class="material-symbols-outlined fa-lm-err-icon" aria-hidden="true">warning</span>` +
        `<div><h2 class="fa-lm-err-title">${escapeHtml(titleText)}</h2>` +
        `<p class="fa-lm-err-desc">${escapeHtml(descText)}</p></div></div>` +
        `<div class="fa-lm-err-actions">` +
        `<button id="fa-lm-retry-btn" type="button" class="fa-lm-err-btn is-primary">${lmIcon('rotate_right', 15)}<span>${escapeHtml(retryLabel)}</span></button>` +
        `<a id="fa-lm-error-hub" class="fa-lm-err-btn" href="${escapeHtml(hubUrl)}">${lmIcon('arrow_back', 15)}<span>${escapeHtml(hubLabel)}</span></a>` +
        `<button id="fa-lm-error-daily" type="button" class="fa-lm-err-btn">${lmIcon('sports_soccer', 15)}<span>${escapeHtml(dailyLabel)}</span></button>` +
        `</div>`;

      const main = (document.querySelector && document.querySelector('main')) || document.body;
      if (main) {
        if (main.firstChild && typeof main.insertBefore === 'function') {
          main.insertBefore(banner, main.firstChild);
        } else if (typeof main.appendChild === 'function') {
          main.appendChild(banner);
        }
      }

      const retryBtn =
        (banner.querySelector && banner.querySelector('#fa-lm-retry-btn')) ||
        document.getElementById('fa-lm-retry-btn');
      if (retryBtn && typeof retryBtn.addEventListener === 'function') {
        retryBtn.addEventListener('click', () => {
          trackErrorRecovery('error_retry');
          if (banner.parentNode) banner.parentNode.removeChild(banner);
          if (window.FootyUI && typeof window.FootyUI.bootGamePermalink === 'function') {
            window.FootyUI.bootGamePermalink(opts, startFn);
          }
        });
      }

      const hubLink =
        (banner.querySelector && banner.querySelector('#fa-lm-error-hub')) ||
        document.getElementById('fa-lm-error-hub');
      if (hubLink && typeof hubLink.addEventListener === 'function') {
        hubLink.addEventListener('click', () => {
          trackErrorRecovery('error_hub', 'leagues');
        });
      }

      const dailyBtn =
        (banner.querySelector && banner.querySelector('#fa-lm-error-daily')) ||
        document.getElementById('fa-lm-error-daily');
      if (dailyBtn && typeof dailyBtn.addEventListener === 'function') {
        dailyBtn.addEventListener('click', () => {
          trackErrorRecovery('error_daily_fallback', gameId);
          if (banner.parentNode) banner.parentNode.removeChild(banner);
          if (parsed && parsed.isStatic) {
            if (gameId && typeof window !== 'undefined' && window.location) {
              const target = es ? `/es/games/${gameId}.html` : `/games/${gameId}.html`;
              if (typeof window.location.assign === 'function') {
                window.location.assign(target);
              } else {
                window.location.href = target;
              }
              return;
            }
          }
          fallbackToDaily(opts, startFn, origBoot);
        });
      }
    };

    if (document.readyState !== 'loading') {
      mount();
    } else {
      document.addEventListener('DOMContentLoaded', mount, { once: true });
    }
  }

  function stripCardQueryParams(href) {
    const str = String(href || '');
    const qIdx = str.indexOf('?');
    if (qIdx === -1) return str;
    const pathPart = str.slice(0, qIdx);
    const hashIdx = str.indexOf('#', qIdx);
    const queryPart = hashIdx === -1 ? str.slice(qIdx + 1) : str.slice(qIdx + 1, hashIdx);
    const hashPart = hashIdx === -1 ? '' : str.slice(hashIdx);
    try {
      const params = new URLSearchParams(queryPart);
      params.delete('p');
      params.delete('replay');
      const qs = params.toString();
      return `${pathPart}${qs ? `?${qs}` : ''}${hashPart}`;
    } catch (_) {
      return str.replace(/[?&](?:p=\d+|replay=[^&#]*)/gi, '');
    }
  }

  const ACCENT_HEX_TO_HUE = {
    '#00f0ff': 'cyan',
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

  const ACCENT_HUE_RE =
    /\bfa-accent-(?:(?:badge|border|hover)-)?(cyan|green|amber|lime|fuchsia|sky|orange|emerald|purple|pink|teal|rose)\b/;

  function resolveCardAccentHue(card) {
    if (card) {
      const selfClass = typeof card.className === 'string' ? card.className : '';
      const selfMatch = ACCENT_HUE_RE.exec(selfClass);
      if (selfMatch) return selfMatch[1];

      if (typeof card.querySelector === 'function') {
        const accented = card.querySelector('[class*="fa-accent-"]');
        const childClass =
          accented && typeof accented.className === 'string' ? accented.className : '';
        const childMatch = ACCENT_HUE_RE.exec(childClass);
        if (childMatch) return childMatch[1];
      }

      const rawHex = String(
        (typeof card.getAttribute === 'function' && card.getAttribute('data-accent-color')) || ''
      )
        .trim()
        .toLowerCase();
      if (rawHex && Object.prototype.hasOwnProperty.call(ACCENT_HEX_TO_HUE, rawHex)) {
        return ACCENT_HEX_TO_HUE[rawHex];
      }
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
    let totalSolved = 0;
    let totalPuzzles = 0;
    let leagueSlug = '';
    let firstResume = null;
    let firstUnfinished = null;
    let firstCardInfo = null;

    cards.forEach((card) => {
      const slug = card.getAttribute('data-league-slug') || '';
      const gameId = card.getAttribute('data-game-id') || '';
      const packTotal = Math.max(0, parseInt(card.getAttribute('data-pack-total') || '0', 10) || 0);
      const hue = resolveCardAccentHue(card);
      if (!slug || !gameId || packTotal <= 0) return;
      if (!leagueSlug) leagueSlug = slug;

      const data = readLeagueStorage(gameId, slug);
      const solvedSet = getSolvedPuzzleNums(data);
      const solved = Math.min(packTotal, solvedSet.size);
      const isCompleted = solved >= packTotal;
      const pct = Math.round((solved / packTotal) * 100);

      let nextNum = 1;
      if (!isCompleted) {
        for (let i = 1; i <= packTotal; i++) {
          if (!solvedSet.has(i)) {
            nextNum = i;
            break;
          }
        }
      }

      totalSolved += solved;
      totalPuzzles += packTotal;

      const rawHref = card.getAttribute('data-base-href') || card.getAttribute('href') || '';
      const baseHref = stripCardQueryParams(rawHref);
      card.setAttribute('data-base-href', baseHref);
      const sep = baseHref.includes('?') ? '&' : '?';
      const targetHref = isCompleted
        ? `${baseHref}${sep}p=1&replay=1`
        : solved > 0
          ? `${baseHref}${sep}p=${nextNum}`
          : baseHref;
      card.setAttribute('href', targetHref);
      card.setAttribute('data-solved-count', String(solved));

      const titleEl = card.querySelector && card.querySelector('h3');
      const modeTitle = (titleEl && titleEl.textContent ? titleEl.textContent : gameId)
        .trim()
        .toUpperCase();

      const info = { gameId, modeTitle, solved, packTotal, nextNum, targetHref, isCompleted };
      if (!firstCardInfo) firstCardInfo = info;
      if (!isCompleted && solved > 0 && !firstResume) firstResume = info;
      if (!isCompleted && !firstUnfinished) firstUnfinished = info;

      // Update CTA label
      const ctaSpan = (card.querySelector && card.querySelector('[data-lm-cta-label]')) || null;
      if (ctaSpan) {
        if (isCompleted) {
          ctaSpan.textContent = es ? 'REPETIR PACK' : 'REPLAY PACK';
        } else if (solved > 0) {
          ctaSpan.textContent = es ? `CONTINUAR #${nextNum}` : `CONTINUE #${nextNum}`;
        } else {
          ctaSpan.textContent = es ? 'EMPEZAR PACK' : 'START PACK';
        }
      }

      // Inject or update slim card progress bar above bottom CTA divider
      let progRow = card.querySelector && card.querySelector('.fa-lm-card-progress');
      const solvedText = es
        ? `${solved} / ${packTotal} RESUELTOS`
        : `${solved} / ${packTotal} SOLVED`;
      const fillWidth = solved > 0 ? Math.max(4, pct) : 0;
      const countClass = solved > 0 ? `fa-lm-card-count fa-accent-${hue}` : 'fa-lm-card-count';
      const progHtml =
        `<div class="fa-lm-card-track"><div class="fa-lm-card-fill" style="width:${fillWidth}%;--fa-lm-fill:var(--fa-accent-${hue})"></div></div>` +
        `<span class="${countClass}">${escapeHtml(solvedText)}</span>`;

      if (!progRow) {
        progRow = document.createElement('div');
        progRow.className = 'fa-lm-card-progress';
        const ctaRow = ctaSpan && ctaSpan.parentNode ? ctaSpan.parentNode : null;
        if (ctaRow && ctaRow.parentNode === card && typeof card.insertBefore === 'function') {
          card.insertBefore(progRow, ctaRow);
        } else if (typeof card.appendChild === 'function') {
          card.appendChild(progRow);
        }
      }
      progRow.innerHTML = progHtml;

      // Add COMPLETED badge when pack is 100% solved
      const existingDone = card.querySelector && card.querySelector('.fa-lm-completed-badge');
      if (isCompleted && !existingDone) {
        const topRow =
          card.children && card.children[0] && card.children[0].children
            ? card.children[0].children[0]
            : null;
        const tagSpan = topRow && topRow.children ? topRow.children[1] : null;
        if (topRow && tagSpan) {
          const wrap = document.createElement('div');
          wrap.className = 'fa-lm-badge-group';
          const badge = document.createElement('span');
          badge.className = `fa-lm-completed-badge fa-accent-badge-${hue}`;
          badge.textContent = es ? 'COMPLETADO' : 'COMPLETED';
          if (typeof topRow.insertBefore === 'function') {
            topRow.insertBefore(wrap, tagSpan);
            wrap.appendChild(badge);
            wrap.appendChild(tagSpan);
          }
        }
      }
    });

    const stripEl = document.getElementById('fa-league-hub-progress');
    if (stripEl && totalPuzzles > 0) {
      const leagueName =
        stripEl.getAttribute('data-league-name') || leagueSlug.replace(/-/g, ' ').toUpperCase();
      const iconName = leagueSlug === 'world-cup' ? 'public' : 'emoji_events';
      const totalPct = Math.round((totalSolved / totalPuzzles) * 100);
      const fillPct = totalSolved > 0 ? Math.max(4, totalPct) : 0;
      const stripLabel = es
        ? `PROGRESO ${leagueName.toUpperCase()}`
        : `${leagueName.toUpperCase()} PROGRESS`;
      const stripCount = es
        ? `${totalSolved} / ${totalPuzzles} PUZZLES RESUELTOS`
        : `${totalSolved} / ${totalPuzzles} PUZZLES SOLVED`;

      const ctaTarget = firstResume || firstUnfinished || firstCardInfo;
      let ctaText = '';
      let ctaHref = '#';
      if (ctaTarget) {
        ctaHref = ctaTarget.targetHref;
        if (firstResume) {
          ctaText = es
            ? `CONTINUAR: ${ctaTarget.modeTitle} #${ctaTarget.nextNum}`
            : `CONTINUE: ${ctaTarget.modeTitle} #${ctaTarget.nextNum}`;
        } else if (firstUnfinished) {
          ctaText = es
            ? `EMPEZAR: ${ctaTarget.modeTitle} #${ctaTarget.nextNum}`
            : `START: ${ctaTarget.modeTitle} #${ctaTarget.nextNum}`;
        } else {
          ctaText = es ? `REPETIR: ${ctaTarget.modeTitle}` : `REPLAY: ${ctaTarget.modeTitle}`;
        }
      }

      stripEl.innerHTML =
        `<div class="fa-lm-hub-left">` +
        `<div class="fa-lm-hub-title-row">` +
        `<span class="fa-lm-hub-icon"><span class="material-symbols-outlined" style="font-size:17px" aria-hidden="true">${iconName}</span></span>` +
        `<span class="fa-lm-hub-label">${escapeHtml(stripLabel)}</span>` +
        `</div>` +
        `<div class="fa-lm-hub-bar-wrap">` +
        `<div class="fa-lm-hub-track"><div class="fa-lm-hub-fill" role="progressbar" aria-label="${escapeHtml(stripLabel)}" aria-valuemin="0" aria-valuemax="${totalPuzzles}" aria-valuenow="${totalSolved}" style="width:${fillPct}%"></div></div>` +
        `<span class="fa-lm-hub-count">${escapeHtml(stripCount)}</span>` +
        `</div></div>` +
        (ctaTarget
          ? `<a id="fa-lm-hub-continue-cta" class="fa-lm-hub-cta" href="${escapeHtml(ctaHref)}"><span>${escapeHtml(ctaText)}</span><span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">arrow_forward</span></a>`
          : '');
      if (stripEl.classList) stripEl.classList.remove('hidden');
    }

    return { leagueSlug, totalSolved, totalPuzzles, resumeTarget: firstResume || firstUnfinished };
  }

  function injectModalReplayCta() {
    const st = activeState;
    if (!st || typeof document === 'undefined') return;
    const ctaWrap = document.getElementById('fa-modal-next-game-wrap');
    if (!ctaWrap) return;
    const hasHubCta = Boolean(
      (typeof ctaWrap.querySelector === 'function' &&
        ctaWrap.querySelector('#fa-modal-league-hub-cta')) ||
      String(ctaWrap.innerHTML || '').includes('fa-modal-league-hub-cta')
    );
    if (!hasHubCta) return;

    const existing =
      (typeof ctaWrap.querySelector === 'function' &&
        ctaWrap.querySelector('#fa-modal-league-replay-link')) ||
      (Array.isArray(ctaWrap.children)
        ? ctaWrap.children.find((ch) => ch && ch.id === 'fa-modal-league-replay-link')
        : null);
    if (existing && existing.parentNode && typeof existing.parentNode.removeChild === 'function') {
      existing.parentNode.removeChild(existing);
    }

    const es = typeof FootyI18n !== 'undefined' && FootyI18n.isSpanish();
    const replayHref = buildPuzzleHref(
      st.gameId,
      st.slug,
      0,
      st.manifest || st.puzzles || null,
      true
    );
    const replayLabel = es ? 'REPETIR PACK' : 'REPLAY PACK';
    const replayLink = document.createElement('a');
    replayLink.id = 'fa-modal-league-replay-link';
    replayLink.className = 'fa-modal-league-hub-link';
    replayLink.setAttribute('href', replayHref);
    replayLink.setAttribute('data-league', st.slug);
    replayLink.innerHTML = `${lmIcon('rotate_right', 14)}<span>${escapeHtml(replayLabel)}</span>`;
    if (typeof replayLink.addEventListener === 'function') {
      replayLink.addEventListener('click', () => {
        const track = typeof window !== 'undefined' && window.FootyUI && window.FootyUI.trackEvent;
        if (typeof track !== 'function') return;
        track('league_nav_click', {
          league_id: st.slug,
          method: 'replay_pack',
          to_game: st.gameId,
          useBeacon: true,
          extraDetails: 'surface: end_modal | action: replay_pack',
        });
      });
    }

    const dailyLink =
      (typeof ctaWrap.querySelector === 'function' &&
        ctaWrap.querySelector('#fa-modal-league-daily-link')) ||
      null;
    if (
      dailyLink &&
      dailyLink.parentNode === ctaWrap &&
      typeof ctaWrap.insertBefore === 'function'
    ) {
      ctaWrap.insertBefore(replayLink, dailyLink);
    } else if (typeof ctaWrap.appendChild === 'function') {
      ctaWrap.appendChild(replayLink);
    }
  }

  function installRuntimeWrappers() {
    if (typeof window === 'undefined') return;
    window.FootyUI = window.FootyUI || {};

    const origBoot = window.FootyUI.bootGamePermalink;
    const origStorage = window.FootyUI.FootyStorage;
    const origModal = window.FootyUI.FootyModal;
    const origInitDayNav = window.FootyUI.initDayNavigation;
    const origBuildBit = window.FootyUI.buildBackInTimeLinks;

    const hasScopeResolver =
      typeof origStorage === 'function' && typeof origStorage.setScopeResolver === 'function';
    if (hasScopeResolver) {
      origStorage.setScopeResolver((gameId) => {
        if (!activeState || !gameId || String(gameId).indexOf('_league_') !== -1) return gameId;
        const supported = LEAGUE_MODES[activeState.slug];
        if (Array.isArray(supported) && supported.indexOf(gameId) !== -1) {
          return `${gameId}_league_${activeState.slug}`;
        }
        return gameId;
      });
    }
    if (typeof origStorage === 'function' && !origStorage.__faLeagueWrapped) {
      function ScopedFootyStorage(gameId, opts) {
        if (opts && opts.dailyOnly) {
          return new origStorage(gameId, opts);
        }
        let base;
        if (hasScopeResolver) {
          base = new origStorage(gameId, opts);
        } else {
          const isLeagueActive = Boolean(activeState && activeState.gameId === gameId);
          const scopedId = isLeagueActive ? activeState.storageGameId : gameId;
          const nextOpts = isLeagueActive ? Object.assign({ persistentPack: true }, opts) : opts;
          base = new origStorage(scopedId, nextOpts);
        }
        if (!base || typeof base !== 'object') return base;

        const isReplayForGame = () =>
          Boolean(activeState && activeState.isReplay && activeState.gameId === gameId);

        const origGetPuzzleResult =
          typeof base.getPuzzleResult === 'function' ? base.getPuzzleResult.bind(base) : null;
        const origHasPlayedPuzzle =
          typeof base.hasPlayedPuzzle === 'function' ? base.hasPlayedPuzzle.bind(base) : null;
        const origRecordResult =
          typeof base.recordResult === 'function' ? base.recordResult.bind(base) : null;
        const origSaveInProgress =
          typeof base.saveInProgress === 'function' ? base.saveInProgress.bind(base) : null;
        const origGetInProgress =
          typeof base.getInProgress === 'function' ? base.getInProgress.bind(base) : null;
        const origClearInProgress =
          typeof base.clearInProgress === 'function' ? base.clearInProgress.bind(base) : null;
        const origResetPuzzle =
          typeof base.resetPuzzle === 'function' ? base.resetPuzzle.bind(base) : null;

        if (origGetPuzzleResult) {
          base.getPuzzleResult = (puzzleNum, isBackInTime = false) => {
            if (isReplayForGame()) {
              const sess = getReplaySession(activeState);
              return (sess && sess.results[String(puzzleNum)]) || null;
            }
            return origGetPuzzleResult(puzzleNum, isBackInTime);
          };
        }
        if (origHasPlayedPuzzle) {
          base.hasPlayedPuzzle = (puzzleNum, isBackInTime = false) => {
            if (isReplayForGame()) {
              const sess = getReplaySession(activeState);
              return Boolean(sess && sess.results[String(puzzleNum)]);
            }
            return origHasPlayedPuzzle(puzzleNum, isBackInTime);
          };
        }
        if (origRecordResult) {
          base.recordResult = (
            puzzleNum,
            won,
            score,
            maxScore,
            isBackInTime = false,
            outcome = null,
            extra = null
          ) => {
            if (isReplayForGame()) {
              const sess = getReplaySession(activeState);
              const key = String(puzzleNum);
              if (sess) {
                delete sess.inProgress[key];
                const resolvedOutcome = outcome || (won ? 'win' : 'loss');
                const today = new Date().toISOString().slice(0, 10);
                const baseRes = {
                  won: Boolean(won),
                  outcome: resolvedOutcome,
                  score,
                  maxScore,
                  date: today,
                };
                sess.results[key] =
                  extra && typeof extra === 'object' && !Array.isArray(extra)
                    ? Object.assign({}, extra, baseRes)
                    : baseRes;
              }
              return typeof base.getStats === 'function'
                ? base.getStats()
                : { played: 1, won: won ? 1 : 0, streak: 0, bestStreak: 0, history: {} };
            }
            return origRecordResult(puzzleNum, won, score, maxScore, isBackInTime, outcome, extra);
          };
        }
        if (origSaveInProgress) {
          base.saveInProgress = (puzzleNum, state, isBackInTime = false) => {
            if (isReplayForGame()) {
              const sess = getReplaySession(activeState);
              const key = String(puzzleNum);
              if (sess && !sess.results[key]) {
                sess.inProgress[key] = state;
              }
              return;
            }
            return origSaveInProgress(puzzleNum, state, isBackInTime);
          };
        }
        if (origGetInProgress) {
          base.getInProgress = (puzzleNum, isBackInTime = false) => {
            if (isReplayForGame()) {
              const sess = getReplaySession(activeState);
              const key = String(puzzleNum);
              if (!sess || sess.results[key]) return null;
              return Object.prototype.hasOwnProperty.call(sess.inProgress, key)
                ? sess.inProgress[key]
                : null;
            }
            return origGetInProgress(puzzleNum, isBackInTime);
          };
        }
        if (origClearInProgress) {
          base.clearInProgress = (puzzleNum, isBackInTime = false) => {
            if (isReplayForGame()) {
              const sess = getReplaySession(activeState);
              if (sess) {
                if (puzzleNum != null) {
                  delete sess.inProgress[String(puzzleNum)];
                } else {
                  sess.inProgress = Object.create(null);
                }
              }
              return;
            }
            return origClearInProgress(puzzleNum, isBackInTime);
          };
        }
        if (origResetPuzzle) {
          base.resetPuzzle = (puzzleNum, isBackInTime = false) => {
            if (isReplayForGame()) {
              const sess = getReplaySession(activeState);
              if (sess) {
                const key = String(puzzleNum);
                delete sess.results[key];
                delete sess.inProgress[key];
              }
              return typeof base.getStats === 'function' ? base.getStats() : { history: {} };
            }
            return origResetPuzzle(puzzleNum, isBackInTime);
          };
        }
        return base;
      }
      if (hasScopeResolver) {
        ScopedFootyStorage.setScopeResolver = origStorage.setScopeResolver;
      }
      ScopedFootyStorage.__faLeagueWrapped = true;
      window.FootyUI.FootyStorage = ScopedFootyStorage;
    }

    if (typeof origModal === 'function' && !origModal.__faLeagueWrapped) {
      function WrappedFootyModal(cfg) {
        const instance = new origModal(cfg);
        if (instance && typeof instance.show === 'function') {
          const origShow = instance.show.bind(instance);
          instance.show = function (opts) {
            const res = origShow(opts);
            if (res && typeof res.then === 'function') {
              return res.then((val) => {
                injectModalReplayCta();
                return val;
              });
            }
            injectModalReplayCta();
            return res;
          };
        }
        return instance;
      }
      WrappedFootyModal.__faLeagueWrapped = true;
      window.FootyUI.FootyModal = WrappedFootyModal;
    }

    if (typeof origInitDayNav === 'function' && !origInitDayNav.__faLeagueWrapped) {
      function wrappedInitDayNav(opts) {
        const gid =
          (opts && opts.gameId) || (typeof window !== 'undefined' ? window.GAME_ID : '') || '';
        if (activeState && (!gid || activeState.gameId === gid)) {
          if (typeof document !== 'undefined') {
            ['nav-back-btn', 'nav-front-btn', 'prev-puzzle-btn', 'next-puzzle-btn'].forEach(
              (id) => {
                const el = document.getElementById(id);
                if (!el) return;
                if (el.classList) el.classList.add('hidden');
                if (typeof el.removeAttribute === 'function') el.removeAttribute('href');
                if (typeof el.setAttribute === 'function') {
                  el.setAttribute('aria-disabled', 'true');
                  el.setAttribute('tabindex', '-1');
                }
              }
            );
          }
          return { backHref: null, frontHref: null, mode: 'league' };
        }
        return origInitDayNav(opts);
      }
      wrappedInitDayNav.__faLeagueWrapped = true;
      window.FootyUI.initDayNavigation = wrappedInitDayNav;
    }

    if (typeof origBuildBit === 'function' && !origBuildBit.__faLeagueWrapped) {
      function wrappedBuildBit(gameId, maxBackDays, storage, puzzleNum) {
        if (activeState && activeState.gameId === gameId) {
          return [];
        }
        return origBuildBit(gameId, maxBackDays, storage, puzzleNum);
      }
      wrappedBuildBit.__faLeagueWrapped = true;
      window.FootyUI.buildBackInTimeLinks = wrappedBuildBit;
    }

    if (typeof origBoot === 'function' && !origBoot.__faLeagueWrapped) {
      function wrappedBootGamePermalink(opts, startFn) {
        const gameId = opts && opts.gameId ? opts.gameId : '';
        const parsed = parseLeagueParams(opts && opts.search, opts && opts.pathname, gameId);
        if (!parsed) {
          activeState = null;
          pendingLoad = false;
          return origBoot(opts, startFn);
        }

        const hasCustomFetch = Boolean(opts && typeof opts.fetchFn === 'function');
        const fetchFn = hasCustomFetch ? opts.fetchFn : typeof fetch === 'function' ? fetch : null;

        const manifestUrl = resolveLeaguePackUrl(parsed.league, gameId);
        let consumedPrefetch = null;
        if (!hasCustomFetch && typeof window !== 'undefined' && window.__faRoutePrefetch) {
          const prefetch = window.__faRoutePrefetch;
          if (
            prefetch.type === 'league' &&
            prefetch.manifestPromise &&
            normalizePrefetchUrl(prefetch.manifestUrl) === normalizePrefetchUrl(manifestUrl)
          ) {
            window.__faRoutePrefetch = null;
            consumedPrefetch = prefetch;
          }
        }

        if (!fetchFn && !consumedPrefetch) {
          return fallbackToDaily(opts, startFn, origBoot);
        }

        pendingLoad = true;
        let loadStage = 'manifest';

        const fetchJson = (url, stage) => {
          if (!fetchFn) {
            return Promise.reject(tagStageError(new Error('Fetch unavailable'), stage));
          }
          let req;
          try {
            req = fetchFn(url);
          } catch (syncErr) {
            return Promise.reject(tagStageError(syncErr, stage));
          }
          return Promise.resolve(req)
            .then((resp) => {
              if (!resp || !resp.ok) {
                const status =
                  resp && Number.isFinite(Number(resp.status)) && Number(resp.status) > 0
                    ? Number(resp.status)
                    : 0;
                const code = status ? `http_${status}` : 'http_error';
                throw tagStageError(new Error('League pack HTTP error'), stage, code);
              }
              return resp.json().catch((jsonErr) => {
                throw tagStageError(jsonErr, stage, 'invalid_json');
              });
            })
            .catch((err) => {
              throw tagStageError(err, stage);
            });
        };

        const getSharedPackEntry = (leagueSlug, gid) => {
          let cache;
          if (typeof window !== 'undefined' && window) {
            if (!window.__faLeaguePackCache || typeof window.__faLeaguePackCache !== 'object') {
              window.__faLeaguePackCache = Object.create(null);
            }
            cache = window.__faLeaguePackCache;
          } else {
            cache = Object.create(null);
          }
          const cacheKey = `${leagueSlug}:${gid}`;
          let entry = cache[cacheKey];
          if (!entry || typeof entry !== 'object') {
            entry = {
              manifest: null,
              manifestPromise: null,
              chunks: Object.create(null),
              chunkPromises: Object.create(null),
            };
            cache[cacheKey] = entry;
          } else {
            if (!entry.chunks || typeof entry.chunks !== 'object') {
              entry.chunks = Object.create(null);
            }
            if (!entry.chunkPromises || typeof entry.chunkPromises !== 'object') {
              entry.chunkPromises = Object.create(null);
            }
          }
          return entry;
        };

        const sharedEntry = getSharedPackEntry(parsed.league, gameId);
        const rawManifestPromise = consumedPrefetch
          ? Promise.resolve(consumedPrefetch.manifestPromise).catch((err) => {
              throw tagStageError(err, 'manifest');
            })
          : fetchJson(manifestUrl, 'manifest');

        const manifestPromise = rawManifestPromise.then(
          (manifest) => {
            sharedEntry.manifest = manifest;
            if (sharedEntry.manifestPromise === manifestPromise) {
              sharedEntry.manifestPromise = null;
            }
            return manifest;
          },
          (err) => {
            if (sharedEntry.manifestPromise === manifestPromise) {
              sharedEntry.manifestPromise = null;
            }
            throw err;
          }
        );
        sharedEntry.manifestPromise = manifestPromise;

        return manifestPromise
          .then((manifest) => {
            const total =
              manifest && Number.isFinite(Number(manifest.count)) ? Number(manifest.count) : 0;
            const chunkSize =
              manifest &&
              Number.isFinite(Number(manifest.chunk_size)) &&
              Number(manifest.chunk_size) > 0
                ? Number(manifest.chunk_size)
                : 10;
            const idx = selectPuzzleIndex(manifest, parsed);
            if (total <= 0 || idx < 0) {
              throw tagStageError(new Error('Empty league pack'), 'manifest');
            }
            const chunkIdx = Math.floor(idx / chunkSize);
            const offsetInChunk = idx % chunkSize;
            const chunkHash =
              (Array.isArray(manifest.chunks) && manifest.chunks[chunkIdx]) ||
              manifest.version ||
              '';
            const chunkUrl = resolveLeagueChunkUrl(parsed.league, gameId, chunkIdx, chunkHash);

            const prefetchedPoolId =
              Array.isArray(manifest.puzzle_pools) && manifest.puzzle_pools[idx]
                ? String(manifest.puzzle_pools[idx])
                : '';
            const prefetchedPoolHash =
              prefetchedPoolId && manifest.pools && manifest.pools[prefetchedPoolId]
                ? String(manifest.pools[prefetchedPoolId])
                : '';
            const prefetchedPoolUrl = prefetchedPoolId
              ? resolveLeaguePoolUrl(prefetchedPoolId, prefetchedPoolHash)
              : '';

            loadStage = 'chunk';
            const rawChunkPromise =
              consumedPrefetch &&
              consumedPrefetch.chunkPromise &&
              normalizePrefetchUrl(consumedPrefetch.chunkUrl) === normalizePrefetchUrl(chunkUrl)
                ? Promise.resolve(consumedPrefetch.chunkPromise).catch((err) => {
                    throw tagStageError(err, 'chunk');
                  })
                : fetchJson(chunkUrl, 'chunk');
            const chunkPromise = rawChunkPromise.then(
              (chunk) => {
                sharedEntry.chunks[chunkIdx] = chunk;
                if (sharedEntry.chunkPromises[chunkIdx] === chunkPromise) {
                  delete sharedEntry.chunkPromises[chunkIdx];
                }
                return chunk;
              },
              (err) => {
                if (sharedEntry.chunkPromises[chunkIdx] === chunkPromise) {
                  delete sharedEntry.chunkPromises[chunkIdx];
                }
                throw err;
              }
            );
            sharedEntry.chunkPromises[chunkIdx] = chunkPromise;
            const poolPromise = prefetchedPoolId
              ? consumedPrefetch &&
                consumedPrefetch.poolPromise &&
                normalizePrefetchUrl(consumedPrefetch.poolUrl) ===
                  normalizePrefetchUrl(prefetchedPoolUrl)
                ? Promise.resolve(consumedPrefetch.poolPromise).catch((err) => {
                    throw tagStageError(err, 'pool');
                  })
                : fetchJson(prefetchedPoolUrl, 'pool')
              : Promise.resolve(null);

            return Promise.all([chunkPromise, poolPromise]).then(([chunk, prefetchedPool]) => {
              const chunkPuzzles = chunk && Array.isArray(chunk.puzzles) ? chunk.puzzles : [];
              const entry = chunkPuzzles[offsetInChunk];
              if (!entry || !entry.data) {
                throw tagStageError(new Error('Missing puzzle entry in league chunk'), 'chunk');
              }

              const step0 =
                entry.data && Array.isArray(entry.data.steps) ? entry.data.steps[0] : null;
              const poolRef = step0 && step0.valid_players_pool ? step0.valid_players_pool : null;
              if (!poolRef) {
                return { manifest, idx, total, entry };
              }

              loadStage = 'pool';
              const poolId = typeof poolRef === 'string' ? poolRef : poolRef.id;
              const poolHash =
                typeof poolRef === 'object' && poolRef ? poolRef.v || poolRef.hash || '' : '';
              if (!poolId) {
                throw tagStageError(new Error('Invalid valid_players_pool reference'), 'pool');
              }

              const loadPool =
                prefetchedPool !== null && prefetchedPoolId === String(poolId)
                  ? Promise.resolve(prefetchedPool)
                  : fetchJson(resolveLeaguePoolUrl(poolId, poolHash), 'pool');

              return loadPool.then((poolData) => {
                const isCompactPool =
                  poolData &&
                  typeof poolData === 'object' &&
                  !Array.isArray(poolData) &&
                  (Array.isArray(poolData.valid_id_deltas) ||
                    Array.isArray(poolData.valid_custom_ids) ||
                    Array.isArray(poolData.valid_names_no_id));
                if (isCompactPool) {
                  if (Array.isArray(poolData.valid_id_deltas)) {
                    step0.valid_id_deltas = poolData.valid_id_deltas;
                  }
                  if (Array.isArray(poolData.valid_custom_ids)) {
                    step0.valid_custom_ids = poolData.valid_custom_ids;
                  }
                  if (Array.isArray(poolData.valid_names_no_id)) {
                    step0.valid_names_no_id = poolData.valid_names_no_id;
                  }
                  if (typeof poolData.valid_players_count === 'number') {
                    step0.valid_players_count = poolData.valid_players_count;
                  }
                  if (poolData.valid_names_pool) {
                    step0.valid_names_pool = poolData.valid_names_pool;
                  }
                  if (typeof poolData.rarity_weights === 'string') {
                    step0.rarity_weights = poolData.rarity_weights;
                  }
                  if (
                    poolData.rarity_benchmarks &&
                    typeof poolData.rarity_benchmarks === 'object'
                  ) {
                    step0.rarity_benchmarks = poolData.rarity_benchmarks;
                  }
                  delete step0.valid_players_pool;
                  return { manifest, idx, total, entry };
                }

                const validPlayers = Array.isArray(poolData)
                  ? poolData
                  : poolData && Array.isArray(poolData.valid_players)
                    ? poolData.valid_players
                    : null;
                if (!Array.isArray(validPlayers)) {
                  throw tagStageError(new Error('Invalid player_chain pool payload'), 'pool');
                }
                step0.valid_players = validPlayers;
                if (!Array.isArray(poolData) && Array.isArray(poolData.valid_player_ids)) {
                  step0.valid_player_ids = poolData.valid_player_ids;
                }
                delete step0.valid_players_pool;
                return { manifest, idx, total, entry };
              });
            });
          })
          .catch((err) => {
            activeState = null;
            pendingLoad = false;
            if (typeof window !== 'undefined' && window.FootyLeagueMode) {
              window.FootyLeagueMode.active = null;
            }
            removeContextBar();
            renderErrorBanner(parsed, opts, startFn, origBoot, {
              error: err,
              stage: (err && typeof err === 'object' && err._faStage) || loadStage,
            });
            return null;
          })
          .then((payload) => {
            if (!payload) return null;
            const { manifest, idx, total, entry } = payload;
            const es = typeof FootyI18n !== 'undefined' && FootyI18n.isSpanish();
            const leagueName = (es ? manifest.name_es : manifest.name_en) || parsed.league;
            const hubUrl = (es ? manifest.hub_es : manifest.hub_en) || (es ? '/es/' : '/');
            const dailyUrl = parsed.isStatic
              ? es
                ? `/es/games/${gameId}.html`
                : `/games/${gameId}.html`
              : `${gameId}.html`;
            const puzzleNum =
              typeof entry.puzzle_num === 'number' && entry.puzzle_num > 0
                ? entry.puzzle_num
                : idx + 1;

            const prevHref =
              idx > 0
                ? buildPuzzleHref(gameId, parsed.league, idx - 1, manifest, parsed.replay)
                : null;
            const nextIndex = idx + 1 < total ? idx + 1 : null;
            const nextHref =
              nextIndex !== null
                ? buildPuzzleHref(gameId, parsed.league, nextIndex, manifest, parsed.replay)
                : null;

            const rawPuzzleId = entry.id || puzzleNum;
            activeState = {
              slug: parsed.league,
              gameId,
              leagueName,
              hubUrl,
              dailyUrl,
              index: idx,
              total,
              prevHref,
              nextIndex,
              nextHref,
              isReplay: Boolean(parsed.replay),
              puzzleNum,
              puzzleId: `league:${parsed.league}:${rawPuzzleId}`,
              matchId: entry.match_id || '',
              storageGameId: `${gameId}_league_${parsed.league}`,
              manifest,
              getPackProgress: () => getPackProgress(gameId),
            };

            if (typeof window !== 'undefined') {
              window.PUZZLE_NUMBER = puzzleNum;
              window.PUZZLE_ID = activeState.puzzleId;
              window.IS_BACK_IN_TIME = false;
              window.DAY_OFFSET = 0;
              pendingLoad = false;
              window.FootyLeagueMode.active = activeState;
              if (typeof window.FootyUI?.trackEvent === 'function') {
                window.FootyUI.trackEvent('page_view', {
                  puzzleNum,
                  puzzleId: activeState.puzzleId,
                  league_id: activeState.slug,
                  ...(activeState.isReplay ? { is_replay: true } : {}),
                });
              }
              autoInitLeagueUi();
            } else {
              pendingLoad = false;
            }

            renderContextBar(activeState, manifest);
            if (
              typeof window !== 'undefined' &&
              typeof window.FootyUI?.initGameSuggestions === 'function'
            ) {
              window.FootyUI.initGameSuggestions();
            }

            const cleanupEngineBootError = (err) => {
              activeState = null;
              pendingLoad = false;
              if (typeof window !== 'undefined' && window.FootyLeagueMode) {
                window.FootyLeagueMode.active = null;
              }
              removeContextBar();
              throw err;
            };

            let startResult;
            try {
              startResult = startFn({
                gameData: entry.data,
                puzzleNum,
                puzzleId: activeState.puzzleId,
                isBackInTime: false,
                dayOffset: 0,
                leagueMode: activeState,
              });
            } catch (err) {
              cleanupEngineBootError(err);
            }

            if (startResult && typeof startResult.then === 'function') {
              return startResult.catch(cleanupEngineBootError);
            }
            return startResult;
          });
      }
      wrappedBootGamePermalink.__faLeagueWrapped = true;
      window.FootyUI.bootGamePermalink = wrappedBootGamePermalink;
    }
  }

  const api = {
    LEAGUE_MODES,
    parseLeagueParams,
    resolveLeaguePackUrl,
    resolveLeagueChunkUrl,
    resolveLeaguePoolUrl,
    selectPuzzleIndex,
    buildPuzzleHref,
    getPackProgress,
    hydrateLeagueHub,
    get active() {
      return activeState;
    },
    set active(val) {
      activeState = val;
    },
    get pendingLoad() {
      return pendingLoad;
    },
    set pendingLoad(val) {
      pendingLoad = Boolean(val);
    },
    getStorageScope(gameId) {
      if (activeState && (!gameId || activeState.gameId === gameId)) {
        return `_league_${activeState.slug}`;
      }
      return '';
    },
    isReplayMode(gameId) {
      return Boolean(
        activeState && activeState.isReplay && (!gameId || activeState.gameId === gameId)
      );
    },
  };

  if (typeof window !== 'undefined') {
    window.FootyLeagueMode = api;
    installRuntimeWrappers();
    if (typeof document !== 'undefined') {
      if (document.readyState !== 'loading') {
        hydrateLeagueHub();
      } else if (typeof document.addEventListener === 'function') {
        document.addEventListener('DOMContentLoaded', hydrateLeagueHub, { once: true });
      }
    }
  }
})();
