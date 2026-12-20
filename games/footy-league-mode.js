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
    'world-cup': [
      'top_transfers',
      'passport_fc',
      'transfer_destination',
      'this_and_that',
      'teammates',
      'player_chain',
      'played_with',
      'anyone_but',
    ],
  };

  let activeState = null;

  function isSpanish() {
    if (
      typeof window !== 'undefined' &&
      window.FootyI18n &&
      typeof window.FootyI18n.getLang === 'function'
    ) {
      return window.FootyI18n.getLang() === 'es';
    }
    if (typeof document !== 'undefined' && document.documentElement) {
      if (document.documentElement.lang === 'es') return true;
    }
    if (typeof window !== 'undefined' && window.location && window.location.pathname) {
      return window.location.pathname.includes('/es/');
    }
    return false;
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
    if (!rawSearch || rawSearch.indexOf('league=') === -1) return null;

    let params;
    try {
      params = new URLSearchParams(rawSearch);
    } catch (_) {
      return null;
    }
    const slug = (params.get('league') || '').trim().toLowerCase();
    if (!slug || !Object.prototype.hasOwnProperty.call(LEAGUE_MODES, slug)) return null;
    if (gameId && LEAGUE_MODES[slug].indexOf(gameId) === -1) return null;

    const match = (params.get('match') || '').trim();
    const rawPage = params.get('p') || params.get('idx') || '1';
    const parsedPage = parseInt(rawPage, 10);
    const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

    return { league: slug, match, page };
  }

  function resolveLeaguePacksBase() {
    let base = '../games/league-packs';
    try {
      const pathname =
        typeof window !== 'undefined' && window.location && window.location.pathname
          ? window.location.pathname
          : '';
      if (pathname.includes('/es/games/')) {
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

  function buildPuzzleHref(gameId, slug, index, manifestOrPuzzles) {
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
        return `${gameId}.html?league=${encodeURIComponent(slug)}&match=${encodeURIComponent(mid)}`;
      }
    }
    return `${gameId}.html?league=${encodeURIComponent(slug)}&p=${index + 1}`;
  }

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
      '#fa-league-mode-bar{' +
      'width:100%;max-width:48rem;margin:0 auto 1rem auto;padding:.625rem .875rem;' +
      'border-radius:1rem;border:1px solid rgba(255,255,255,.12);' +
      'background:linear-gradient(135deg,rgba(20,22,26,.94),rgba(14,14,16,.96));' +
      'backdrop-filter:blur(12px);display:flex;flex-wrap:wrap;align-items:center;' +
      'justify-content:space-between;gap:.5rem .75rem;box-shadow:0 8px 24px rgba(0,0,0,.35);' +
      'font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);' +
      'box-sizing:border-box;overflow-wrap:anywhere;' +
      '}' +
      '#fa-league-mode-bar .fa-lm-left,#fa-league-mode-bar .fa-lm-actions{' +
      'display:flex;flex-wrap:wrap;align-items:center;gap:.45rem;' +
      '}' +
      '#fa-league-mode-bar .fa-lm-badge{' +
      'display:inline-flex;align-items:center;gap:.35rem;font-size:.75rem;font-weight:700;' +
      'letter-spacing:.06em;text-transform:uppercase;color:var(--fa-accent,#39ff14);' +
      '}' +
      '#fa-league-mode-bar .fa-lm-counter{' +
      'display:inline-flex;align-items:center;padding:.18rem .55rem;border-radius:9999px;' +
      'background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);' +
      'color:#f3f4f6;font-size:.72rem;font-weight:700;letter-spacing:.04em;' +
      '}' +
      '#fa-league-mode-bar .fa-lm-btn{' +
      'display:inline-flex;align-items:center;justify-content:center;gap:.2rem;' +
      'min-height:36px;padding:.35rem .65rem;border-radius:.625rem;' +
      'border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);' +
      'color:#f3f4f6;font-size:.72rem;font-weight:600;text-decoration:none;' +
      'letter-spacing:.04em;text-transform:uppercase;transition:background .15s,border-color .15s;' +
      'white-space:nowrap;' +
      '}' +
      '#fa-league-mode-bar .fa-lm-btn:hover:not(.fa-lm-disabled){' +
      'background:rgba(255,255,255,.14);border-color:rgba(255,255,255,.3);' +
      '}' +
      '#fa-league-mode-bar .fa-lm-btn.fa-lm-daily{' +
      'border-color:rgba(var(--fa-accent-rgb,57,255,20),.4);' +
      'color:var(--fa-accent,#39ff14);background:rgba(var(--fa-accent-rgb,57,255,20),.08);' +
      '}' +
      '#fa-league-mode-bar .fa-lm-btn.fa-lm-disabled{' +
      'opacity:.35;pointer-events:none;cursor:default;' +
      '}' +
      '@media(max-width:640px){' +
      '#fa-league-mode-bar{padding:.6rem .7rem;gap:.5rem;}' +
      '#fa-league-mode-bar .fa-lm-actions{width:100%;justify-content:space-between;}' +
      '#fa-league-mode-bar .fa-lm-btn{flex:1 1 auto;padding:.35rem .45rem;font-size:.68rem;}' +
      '}';
    document.head.appendChild(style);
  }

  function renderContextBar(state, puzzles) {
    if (typeof document === 'undefined') return;
    const mount = () => {
      injectStyles();
      const es = isSpanish();
      const prevHref =
        state.index > 0
          ? buildPuzzleHref(state.gameId, state.slug, state.index - 1, puzzles)
          : null;
      const nextHref =
        state.index < state.total - 1
          ? buildPuzzleHref(state.gameId, state.slug, state.index + 1, puzzles)
          : null;

      const prevLabel = es ? 'Ant.' : 'Prev';
      const nextLabel = es ? 'Sig.' : 'Next';
      const hubLabel = es ? 'Hub Liga' : 'League Hub';
      const dailyLabel = es ? 'Reto Diario' : 'Daily Puzzle';
      const navAria = es ? `Modo Liga: ${state.leagueName}` : `League Mode: ${state.leagueName}`;
      const iconName = state.slug === 'world-cup' ? 'public' : 'emoji_events';

      const prevHtml = prevHref
        ? `<a id="fa-lm-prev" class="fa-lm-btn" href="${escapeHtml(prevHref)}" aria-label="${es ? 'Puzzle anterior de la liga' : 'Previous league puzzle'}"><span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">chevron_left</span><span>${prevLabel}</span></a>`
        : `<span id="fa-lm-prev" class="fa-lm-btn fa-lm-disabled" aria-disabled="true"><span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">chevron_left</span><span>${prevLabel}</span></span>`;

      const nextHtml = nextHref
        ? `<a id="fa-lm-next" class="fa-lm-btn" href="${escapeHtml(nextHref)}" aria-label="${es ? 'Siguiente puzzle de la liga' : 'Next league puzzle'}"><span>${nextLabel}</span><span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">chevron_right</span></a>`
        : `<span id="fa-lm-next" class="fa-lm-btn fa-lm-disabled" aria-disabled="true"><span>${nextLabel}</span><span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">chevron_right</span></span>`;

      const existing = document.getElementById('fa-league-mode-bar');
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

      const bar = document.createElement('nav');
      bar.id = 'fa-league-mode-bar';
      bar.setAttribute('aria-label', navAria);
      bar.setAttribute('data-league', state.slug);
      bar.innerHTML =
        `<div class="fa-lm-left">` +
        `<span class="fa-lm-badge"><span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">${iconName}</span><span>${escapeHtml(state.leagueName)}</span></span>` +
        `<span id="fa-lm-counter" class="fa-lm-counter">${state.index + 1} / ${state.total}</span>` +
        `</div>` +
        `<div class="fa-lm-actions">` +
        prevHtml +
        nextHtml +
        `<a id="fa-lm-hub" class="fa-lm-btn" href="${escapeHtml(state.hubUrl)}"><span class="material-symbols-outlined" style="font-size:15px" aria-hidden="true">arrow_back</span><span>${hubLabel}</span></a>` +
        `<a id="fa-lm-daily" class="fa-lm-btn fa-lm-daily" href="${escapeHtml(state.dailyUrl)}">${dailyLabel}</a>` +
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

      const updateBadge = () => {
        const badge = document.getElementById('puzzle-badge');
        if (badge) {
          badge.textContent = `${state.leagueName.toUpperCase()} • ${state.index + 1} / ${state.total}`;
        }
      };
      updateBadge();
      if (typeof setTimeout === 'function') setTimeout(updateBadge, 50);
    };

    if (document.readyState !== 'loading') {
      mount();
    } else {
      document.addEventListener('DOMContentLoaded', mount, { once: true });
    }
  }

  function installRuntimeWrappers() {
    if (typeof window === 'undefined') return;
    window.FootyUI = window.FootyUI || {};

    const origBoot = window.FootyUI.bootGamePermalink;
    const origStorage = window.FootyUI.FootyStorage;
    const origInitDayNav = window.FootyUI.initDayNavigation;
    const origBuildBit = window.FootyUI.buildBackInTimeLinks;

    if (typeof origStorage === 'function' && typeof origStorage.setScopeResolver === 'function') {
      origStorage.setScopeResolver((gameId) => {
        if (!activeState || !gameId || String(gameId).indexOf('_league_') !== -1) return gameId;
        const supported = LEAGUE_MODES[activeState.slug];
        if (Array.isArray(supported) && supported.indexOf(gameId) !== -1) {
          return `${gameId}_league_${activeState.slug}`;
        }
        return gameId;
      });
    } else if (typeof origStorage === 'function' && !origStorage.__faLeagueWrapped) {
      function ScopedFootyStorage(gameId) {
        const scopedId =
          activeState && activeState.gameId === gameId ? activeState.storageGameId : gameId;
        return new origStorage(scopedId);
      }
      ScopedFootyStorage.__faLeagueWrapped = true;
      window.FootyUI.FootyStorage = ScopedFootyStorage;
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
                if (el && el.classList) el.classList.add('hidden');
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
          return origBoot(opts, startFn);
        }

        const fetchFn =
          opts && typeof opts.fetchFn === 'function'
            ? opts.fetchFn
            : typeof fetch === 'function'
              ? fetch
              : null;
        if (!fetchFn) {
          activeState = null;
          const fallbackRes = origBoot(opts, startFn);
          if (typeof window !== 'undefined' && typeof window.FootyUI?.trackEvent === 'function') {
            window.FootyUI.trackEvent('page_view', { league_id: '' });
          }
          return fallbackRes;
        }

        const fetchJson = (url) =>
          fetchFn(url).then((resp) => {
            if (!resp || !resp.ok) throw new Error('League pack HTTP error');
            return resp.json();
          });

        const manifestUrl = resolveLeaguePackUrl(parsed.league, gameId);
        return fetchJson(manifestUrl)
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
              throw new Error('Empty league pack');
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

            const chunkPromise = fetchJson(chunkUrl);
            const poolPromise = prefetchedPoolId
              ? fetchJson(resolveLeaguePoolUrl(prefetchedPoolId, prefetchedPoolHash))
              : Promise.resolve(null);

            return Promise.all([chunkPromise, poolPromise]).then(([chunk, prefetchedPool]) => {
              const chunkPuzzles = chunk && Array.isArray(chunk.puzzles) ? chunk.puzzles : [];
              const entry = chunkPuzzles[offsetInChunk];
              if (!entry || !entry.data) {
                throw new Error('Missing puzzle entry in league chunk');
              }

              const step0 =
                entry.data && Array.isArray(entry.data.steps) ? entry.data.steps[0] : null;
              const poolRef = step0 && step0.valid_players_pool ? step0.valid_players_pool : null;
              if (!poolRef) {
                return { manifest, idx, total, entry };
              }

              const poolId = typeof poolRef === 'string' ? poolRef : poolRef.id;
              const poolHash =
                typeof poolRef === 'object' && poolRef ? poolRef.v || poolRef.hash || '' : '';
              if (!poolId) {
                throw new Error('Invalid valid_players_pool reference');
              }

              const loadPool =
                prefetchedPool !== null && prefetchedPoolId === String(poolId)
                  ? Promise.resolve(prefetchedPool)
                  : fetchJson(resolveLeaguePoolUrl(poolId, poolHash));

              return loadPool.then((poolData) => {
                const validPlayers = Array.isArray(poolData)
                  ? poolData
                  : poolData && Array.isArray(poolData.valid_players)
                    ? poolData.valid_players
                    : null;
                if (!Array.isArray(validPlayers)) {
                  throw new Error('Invalid player_chain pool payload');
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
          .then(({ manifest, idx, total, entry }) => {
            const es = isSpanish();
            const leagueName = (es ? manifest.name_es : manifest.name_en) || parsed.league;
            const hubUrl = (es ? manifest.hub_es : manifest.hub_en) || (es ? '/es/' : '/');
            const dailyUrl = `${gameId}.html`;
            const puzzleNum =
              typeof entry.puzzle_num === 'number' && entry.puzzle_num > 0
                ? entry.puzzle_num
                : idx + 1;

            activeState = {
              slug: parsed.league,
              gameId,
              leagueName,
              hubUrl,
              dailyUrl,
              index: idx,
              total,
              puzzleNum,
              puzzleId: entry.id || puzzleNum,
              matchId: entry.match_id || '',
              storageGameId: `${gameId}_league_${parsed.league}`,
            };

            if (typeof window !== 'undefined') {
              window.PUZZLE_NUMBER = puzzleNum;
              window.PUZZLE_ID = activeState.puzzleId;
              window.IS_BACK_IN_TIME = false;
              window.DAY_OFFSET = 0;
              window.FootyLeagueMode.active = activeState;
              if (typeof window.FootyUI?.trackEvent === 'function') {
                window.FootyUI.trackEvent('page_view', {
                  puzzleNum,
                  puzzleId: activeState.puzzleId,
                  league_id: activeState.slug,
                });
              }
              if (window.FootyUI && typeof window.FootyUI.syncChallengePuzzleNum === 'function') {
                window.FootyUI.syncChallengePuzzleNum(puzzleNum, gameId);
              }
            }

            renderContextBar(activeState, manifest);
            if (
              typeof window !== 'undefined' &&
              typeof window.FootyUI?.initGameSuggestions === 'function'
            ) {
              window.FootyUI.initGameSuggestions();
            }

            return startFn({
              gameData: entry.data,
              puzzleNum,
              puzzleId: activeState.puzzleId,
              isBackInTime: false,
              dayOffset: 0,
              leagueMode: activeState,
            });
          })
          .catch(() => {
            activeState = null;
            if (typeof window !== 'undefined' && window.FootyLeagueMode) {
              window.FootyLeagueMode.active = null;
            }
            const fallbackRes = origBoot(opts, startFn);
            if (typeof window !== 'undefined' && typeof window.FootyUI?.trackEvent === 'function') {
              window.FootyUI.trackEvent('page_view', { league_id: '' });
            }
            return fallbackRes;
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
    get active() {
      return activeState;
    },
    set active(val) {
      activeState = val;
    },
    getStorageScope(gameId) {
      if (activeState && (!gameId || activeState.gameId === gameId)) {
        return `_league_${activeState.slug}`;
      }
      return '';
    },
  };

  if (typeof window !== 'undefined') {
    window.FootyLeagueMode = api;
    installRuntimeWrappers();
  }
})();
