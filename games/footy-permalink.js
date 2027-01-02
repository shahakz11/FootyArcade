/*
 * Playmaker / FootyArcade — Shared Permalink Bootstrap Helper
 * Loaded on game pages after footy-ui.min.js to hydrate _p{N}.html routes
 * from compact published JSON archives (games/puzzles/{gameId}/p{N}.json).
 */
(function () {
  'use strict';

  const DOMESTIC_LEAGUE_MODES =
    'top_scorers,top_transfers,linem_up,transfer_destination,teammates,more_or_less,passport_fc,this_and_that,club_connect,player_chain,played_with,anyone_but'.split(
      ','
    );
  const DOMESTIC_LEAGUES =
    'premier-league,la-liga,champions-league,europa-league,serie-a,bundesliga,ligue-1'.split(',');
  const LATAM_LEAGUES = ['brasileirao', 'copa-libertadores'];
  const LATAM_LEAGUE_MODES =
    'top_transfers,transfer_destination,teammates,more_or_less,club_connect,player_chain,anyone_but'.split(
      ','
    );
  // Club Connect is structurally club-only and excluded from the international World Cup hub
  const WORLD_CUP_EXCLUDED = ['club_connect'];

  let leagueScriptPromise = null;
  let leagueLoadFailed = false;
  let cachedLeagueScriptUrl = '';
  const getLoc = () => (typeof window !== 'undefined' ? window.location : null);

  function hasPendingLeagueParam(search, pathname, gameId) {
    const loc = getLoc();
    const path = typeof pathname === 'string' ? pathname : loc?.pathname || '';
    if (/_(?:p|d)\d+\.html$/i.test(path)) return false;

    const currentSearch = loc?.search || '';
    const rawSearch = typeof search === 'string' ? search : currentSearch;
    if (
      !rawSearch ||
      !rawSearch.includes('league=') ||
      (leagueLoadFailed && rawSearch === currentSearch)
    ) {
      return false;
    }

    let slug;
    try {
      slug = (new URLSearchParams(rawSearch).get('league') || '').trim().toLowerCase();
    } catch (_) {
      return false;
    }
    if (slug === 'mundial' || slug === 'copa-do-mundo') slug = 'world-cup';
    const isWc = slug === 'world-cup';
    const isLatam = LATAM_LEAGUES.includes(slug);
    if (!isWc && !isLatam && !DOMESTIC_LEAGUES.includes(slug)) return false;

    const m = path.match(/\/(?:[a-z]{2}\/)?games\/([a-zA-Z0-9_-]+)\.html$/i);
    const gid = gameId || (m ? m[1] : '');
    return !(
      gid &&
      (!DOMESTIC_LEAGUE_MODES.includes(gid) ||
        (isWc && WORLD_CUP_EXCLUDED.includes(gid)) ||
        (isLatam && !LATAM_LEAGUE_MODES.includes(gid)))
    );
  }

  function resolveLeagueModeScriptUrl() {
    if (cachedLeagueScriptUrl) return cachedLeagueScriptUrl;
    let src = '';
    if (typeof document !== 'undefined') {
      src =
        document.currentScript?.getAttribute?.('src') ||
        document.querySelector?.('script[src*="footy-permalink"]')?.getAttribute?.('src') ||
        '';
      if (!src && document.scripts) {
        for (const s of document.scripts) {
          const c = s?.getAttribute?.('src') || s?.src || '';
          if (c.includes('footy-permalink')) {
            src = c;
            break;
          }
        }
      }
    }
    const path = getLoc()?.pathname || '';
    cachedLeagueScriptUrl = src
      ? src.replace(/footy-permalink(?:\.min)?\.js/, 'footy-league-mode.min.js')
      : `${/\/[a-z]{2}\/games\//i.test(path) ? '../../games/' : '../games/'}footy-league-mode.min.js`;
    return cachedLeagueScriptUrl;
  }

  function stripLeagueParamsFromUrl() {
    const loc = getLoc();
    if (!loc?.search) return;
    try {
      const params = new URLSearchParams(loc.search);
      let changed = false;
      for (const k of 'league,p,idx,match,replay'.split(',')) {
        if (params.has(k)) {
          params.delete(k);
          changed = true;
        }
      }
      if (!changed) return;
      const qs = params.toString();
      window.history?.replaceState?.(
        window.history.state || null,
        '',
        `${loc.pathname || ''}${qs ? `?${qs}` : ''}${loc.hash || ''}`
      );
    } catch (_) {}
  }

  function loadLeagueModeScript() {
    if (typeof window !== 'undefined' && window.FootyLeagueMode) {
      return Promise.resolve(window.FootyLeagueMode);
    }
    if (leagueScriptPromise) return leagueScriptPromise;
    const target =
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function' &&
      (document.head || document.body || document.documentElement);
    if (!target?.appendChild) return Promise.reject();
    const url = resolveLeagueModeScriptUrl();
    leagueScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url;
      script.onload = () =>
        typeof window !== 'undefined' && window.FootyLeagueMode
          ? resolve(window.FootyLeagueMode)
          : reject();
      script.onerror = reject;
      target.appendChild(script);
    });
    return leagueScriptPromise;
  }

  function parsePermalinkRoute(pathname) {
    const path =
      typeof pathname === 'string'
        ? pathname
        : typeof window !== 'undefined' && window.location && window.location.pathname
          ? window.location.pathname
          : '';
    const match = path.match(/\/(?:[a-z]{2}\/)?games\/([a-zA-Z0-9_-]+)_(p|d)(\d+)\.html$/i);
    if (!match) return null;
    const kind = match[2].toLowerCase();
    const num = parseInt(match[3], 10);
    if (!Number.isFinite(num)) return null;
    if (kind === 'd') {
      return { gameId: match[1], dayOffset: num };
    }
    return { gameId: match[1], puzzleNum: num };
  }

  function resolveAssetVersion() {
    if (typeof document === 'undefined') return '';
    try {
      let assetUrl = '';
      const currentSrc = document.currentScript?.getAttribute?.('src') || '';
      if (currentSrc.includes('footy-permalink')) {
        assetUrl = currentSrc;
      }
      if (!assetUrl) {
        assetUrl =
          document.querySelector?.('script[src*="footy-permalink"]')?.getAttribute?.('src') || '';
      }
      if (!assetUrl && document.scripts) {
        for (const s of document.scripts) {
          const c = s?.getAttribute?.('src') || s?.src || '';
          if (c.includes('footy-permalink')) {
            assetUrl = c;
            break;
          }
        }
      }
      if (!assetUrl || !/[?&]v=([^&#]+)/.test(assetUrl)) {
        const cssHref =
          document.querySelector?.('link[href*="footy-ui.min.css"]')?.getAttribute?.('href') || '';
        if (cssHref) assetUrl = cssHref;
      }
      const vMatch = assetUrl.match(/[?&]v=([^&#]+)/);
      return vMatch ? vMatch[1] : '';
    } catch (_) {
      return '';
    }
  }

  function resolvePuzzleJsonUrl(gameId, puzzleNum) {
    let base = '../games/puzzles';
    try {
      const cat = typeof window !== 'undefined' && window.FootyUI && window.FootyUI.FootyCatalog;
      const catBase = cat && typeof cat.getConfig === 'function' ? cat.getConfig().baseUrl : '';
      if (typeof catBase === 'string' && /\/catalog\/?$/.test(catBase)) {
        base = catBase.replace(/\/catalog\/?$/, '/puzzles');
      } else if (typeof window !== 'undefined' && window.location && window.location.pathname) {
        base = /\/[a-z]{2}\/games\//i.test(window.location.pathname)
          ? '../../games/puzzles'
          : '../games/puzzles';
      }
    } catch (_) {}
    const version = resolveAssetVersion();
    const vQuery = version ? `?v=${version}` : '';
    return `${base}/${gameId}/p${puzzleNum}.json${vQuery}`;
  }

  function setPermalinkHead(puzzleNum) {
    if (typeof document === 'undefined') return;
    try {
      if (document.head) {
        let meta = document.querySelector && document.querySelector('meta[name="robots"]');
        if (!meta && typeof document.createElement === 'function') {
          meta = document.createElement('meta');
          meta.setAttribute('name', 'robots');
          document.head.appendChild(meta);
        }
        if (meta && typeof meta.setAttribute === 'function') {
          meta.setAttribute('content', 'noindex, follow');
        }
      }
      if (typeof document.title === 'string' && document.title && puzzleNum >= 1) {
        const s = `Puzzle #${puzzleNum}`;
        if (!document.title.includes(s)) {
          document.title = /Puzzle\s*#\d+/i.test(document.title)
            ? document.title.replace(/Puzzle\s*#\d+/i, s)
            : document.title.includes('|')
              ? document.title.replace(/\s*\|/, ` — ${s} |`)
              : `${document.title} — ${s}`;
        }
      }
    } catch (_) {}
  }

  function isOfflinePermalinkError(err) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    if (err === 503) return true;
    if (err && typeof err === 'object') {
      if (err.status === 503 || err.code === 'offline' || err.name === 'TypeError') return true;
    }
    return false;
  }

  const DEFAULT_ARCHIVE_RETENTION_DAYS = 90;

  function _getMinArchivePuzzleNum(todayNum) {
    if (
      typeof window !== 'undefined' &&
      window.FootyUI &&
      typeof window.FootyUI.getMinArchivePuzzleNum === 'function'
    ) {
      return window.FootyUI.getMinArchivePuzzleNum(todayNum);
    }
    const n = typeof todayNum === 'number' && Number.isFinite(todayNum) ? Math.floor(todayNum) : 0;
    return n < 1 ? 1 : Math.max(1, n - DEFAULT_ARCHIVE_RETENTION_DAYS);
  }

  function renderPermalinkRecovery(opts = {}) {
    const gameId = opts.gameId || '';
    const puzzleNum = opts.puzzleNum;
    const isFuture = opts.reason === 'future';
    const isOffline = opts.reason === 'offline';
    const isArchived = opts.reason === 'archived';
    const todayPuzzleNum =
      typeof opts.todayPuzzleNum === 'number' && opts.todayPuzzleNum > 0 ? opts.todayPuzzleNum : 0;
    const minArchiveNum =
      typeof opts.minArchiveNum === 'number' && opts.minArchiveNum >= 1
        ? Math.floor(opts.minArchiveNum)
        : _getMinArchivePuzzleNum(todayPuzzleNum);
    const showOldestCta = isArchived && minArchiveNum >= 1 && todayPuzzleNum > minArchiveNum;
    const lang = _getNavLocale();
    const pick = (en, esStr, ptStr) => (lang === 'es' ? esStr : lang === 'pt' ? ptStr : en);
    const hasValidNum =
      typeof puzzleNum === 'number' && Number.isFinite(puzzleNum) && puzzleNum >= 1;
    const title = isOffline
      ? hasValidNum
        ? pick(
            `Puzzle #${puzzleNum} isn't available offline`,
            `El Puzzle #${puzzleNum} no está disponible sin conexión`,
            `O Desafio #${puzzleNum} não está disponível offline`
          )
        : pick(
            "This archive puzzle isn't available offline",
            'Este puzzle de archivo no está disponible sin conexión',
            'Este desafio de arquivo não está disponível offline'
          )
      : isFuture
        ? pick(
            `Puzzle #${puzzleNum} isn't available yet`,
            `El Puzzle #${puzzleNum} aún no está disponible`,
            `O Desafio #${puzzleNum} ainda não está disponível`
          )
        : isArchived
          ? pick(
              `Puzzle #${puzzleNum} is no longer in the archive`,
              `El Puzzle #${puzzleNum} ya no está en el archivo`,
              `O Desafio #${puzzleNum} não está mais no arquivo`
            )
          : hasValidNum
            ? pick(
                `Puzzle #${puzzleNum} could not be found`,
                `No se encontró el Puzzle #${puzzleNum}`,
                `O Desafio #${puzzleNum} não foi encontrado`
              )
            : pick(
                'This archive puzzle could not be found',
                'No se encontró este puzzle de archivo',
                'Este desafio de arquivo não foi encontrado'
              );
    const body = isOffline
      ? pick(
          `Archive puzzle #${puzzleNum} hasn\u2019t been saved for offline play yet. Reconnect and try again, or jump into today\u2019s cached puzzle.`,
          `El puzzle de archivo #${puzzleNum} aún no está guardado para jugar sin internet. Vuelve a conectarte e inténtalo de nuevo, o juega el reto de hoy.`,
          `O desafio de arquivo #${puzzleNum} ainda não foi salvo para jogar offline. Reconecte-se e tente novamente, ou jogue o desafio de hoje.`
        )
      : isFuture
        ? pick(
            'This challenge has not been published yet. Come back later or play today\u2019s live puzzle.',
            'Este reto todavía no se ha publicado. Vuelve más adelante o juega el reto de hoy.',
            'Este desafio ainda não foi publicado. Volte mais tarde ou jogue o desafio de hoje.'
          )
        : isArchived
          ? showOldestCta
            ? pick(
                `Daily puzzles stay playable in the archive for the last ${DEFAULT_ARCHIVE_RETENTION_DAYS} days. Jump into today\u2019s puzzle or play the oldest available puzzle (#${minArchiveNum}).`,
                `Los puzzles diarios permanecen disponibles en el archivo durante los últimos ${DEFAULT_ARCHIVE_RETENTION_DAYS} días. Juega el reto de hoy o empieza desde el puzzle más antiguo disponible (#${minArchiveNum}).`,
                `Os desafios diários ficam disponíveis no arquivo pelos últimos ${DEFAULT_ARCHIVE_RETENTION_DAYS} dias. Jogue o desafio de hoje ou comece pelo desafio mais antigo disponível (#${minArchiveNum}).`
              )
            : pick(
                `Daily puzzles stay playable in the archive for the last ${DEFAULT_ARCHIVE_RETENTION_DAYS} days. Jump straight into today\u2019s puzzle.`,
                `Los puzzles diarios permanecen disponibles en el archivo durante los últimos ${DEFAULT_ARCHIVE_RETENTION_DAYS} días. Juega el reto de hoy.`,
                `Os desafios diários ficam disponíveis no arquivo pelos últimos ${DEFAULT_ARCHIVE_RETENTION_DAYS} dias. Jogue o desafio de hoje.`
              )
          : pick(
              'This link may be invalid or unavailable right now. Jump straight into today\u2019s puzzle.',
              'Este puzzle no está disponible o el enlace no es válido. Juega el reto de hoy.',
              'Este desafio não está disponível ou o link é inválido. Jogue o desafio de hoje.'
            );
    const cta = pick("Play Today's Puzzle", 'Jugar el puzzle de hoy', 'Jogar o desafio de hoje');
    const oldestCta = pick(
      `Play Oldest Available (#${minArchiveNum})`,
      `Jugar el más antiguo (#${minArchiveNum})`,
      `Jogar o mais antigo (#${minArchiveNum})`
    );
    const retryCta = pick('Try Again', 'Reintentar', 'Tentar novamente');
    const hubCta = pick('Back to Hub', 'Volver al inicio', 'Voltar ao início');
    const hubHref =
      typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLocalePrefix === 'function'
        ? `${FootyI18n.getLocalePrefix()}/`
        : lang === 'en'
          ? '/'
          : `/${lang}/`;
    const badgePrefix = hasValidNum
      ? pick(`PUZZLE #${puzzleNum}`, `PUZZLE #${puzzleNum}`, `DESAFIO #${puzzleNum}`)
      : pick('ARCHIVE', 'ARCHIVO', 'ARQUIVO');
    const badgeTxt = isOffline
      ? pick(
          `${badgePrefix} — OFFLINE`,
          `${badgePrefix} — SIN CONEXIÓN`,
          `${badgePrefix} — OFFLINE`
        )
      : isArchived
        ? pick(
            `${badgePrefix} — ARCHIVED`,
            `${badgePrefix} — ARCHIVADO`,
            `${badgePrefix} — ARQUIVADO`
          )
        : pick(
            `${badgePrefix} — UNAVAILABLE`,
            `${badgePrefix} — NO DISPONIBLE`,
            `${badgePrefix} — INDISPONÍVEL`
          );

    const iconMarkup = isOffline
      ? `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 12.55a10.94 10.94 0 0 1 5.17-2.39M10.71 5.05A16 16 0 0 1 22.58 9M1.42 9a15.91 15.91 0 0 1 4.7-2.88M16.72 11.06A10.94 10.94 0 0 1 19 12.55M12 20h.01"/></svg>`
      : `<span class="material-symbols-outlined text-2xl" aria-hidden="true">history</span>`;

    const actionsMarkup = isOffline
      ? `<div class="flex flex-col gap-3">` +
        `<button type="button" id="fa-permalink-retry" style="min-height:44px" class="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-accent text-black font-bold text-sm hover:opacity-90 transition-opacity cursor-pointer">` +
        `<span class="material-symbols-outlined text-base" aria-hidden="true">sync</span><span>${retryCta}</span></button>` +
        `<a href="${gameId}.html" id="fa-permalink-today" style="min-height:44px" class="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-surface-container text-on-background border border-white/10 font-bold text-sm hover:bg-surface-container-high transition-colors">` +
        `<span>${cta}</span><span class="material-symbols-outlined text-base" aria-hidden="true">arrow_forward</span></a>` +
        `<a href="${hubHref}" id="fa-permalink-hub" style="min-height:44px" class="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-surface-container text-on-background border border-white/10 font-bold text-sm hover:bg-surface-container-high transition-colors">` +
        `<span class="material-symbols-outlined text-base" aria-hidden="true">grid_view</span><span>${hubCta}</span></a>` +
        `</div>`
      : showOldestCta
        ? `<div class="flex flex-col gap-3">` +
          `<a href="${gameId}.html" id="fa-permalink-today" style="min-height:44px" class="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-accent text-black font-bold text-sm hover:opacity-90 transition-opacity">` +
          `<span>${cta}</span><span class="material-symbols-outlined text-base" aria-hidden="true">arrow_forward</span></a>` +
          `<a href="${gameId}_p${minArchiveNum}.html" id="fa-permalink-oldest" style="min-height:44px" class="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-surface-container text-on-background border border-white/10 font-bold text-sm hover:bg-surface-container-high transition-colors">` +
          `<span class="material-symbols-outlined text-base" aria-hidden="true">history</span><span>${oldestCta}</span></a>` +
          `</div>`
        : `<a href="${gameId}.html" id="fa-permalink-today" style="min-height:44px" class="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-accent text-black font-bold text-sm hover:opacity-90 transition-opacity">` +
          `<span>${cta}</span><span class="material-symbols-outlined text-base" aria-hidden="true">arrow_forward</span></a>`;

    const mount = () => {
      const badge =
        typeof document !== 'undefined' ? document.getElementById('puzzle-badge') : null;
      if (badge) badge.textContent = badgeTxt;
      const panel =
        typeof document !== 'undefined' ? document.getElementById('fa-guess-panel') : null;
      if (panel && panel.style) panel.style.display = 'none';

      if (
        typeof window !== 'undefined' &&
        window.FootyUI &&
        typeof window.FootyUI.initDayNavigation === 'function'
      ) {
        window.FootyUI.initDayNavigation({
          gameId,
          puzzleNum: typeof opts.todayPuzzleNum === 'number' ? opts.todayPuzzleNum : 1,
          todayPuzzleNum: opts.todayPuzzleNum,
          maxBackDays: opts.maxBackDays,
        });
      }

      const main =
        (typeof document !== 'undefined' &&
          document.querySelector &&
          document.querySelector('main')) ||
        (typeof document !== 'undefined' ? document.body : null);
      if (!main) return;

      const card = document.createElement('section');
      card.id = 'fa-permalink-recovery';
      card.className =
        'w-full max-w-lg mx-auto my-8 p-6 rounded-2xl border border-white/10 bg-surface/90 text-center shadow-xl';
      card.setAttribute('role', 'alert');
      card.innerHTML =
        `<div style="width:3rem;height:3rem" class="inline-flex items-center justify-center h-12 rounded-full bg-accent/15 text-accent mb-4">` +
        `${iconMarkup}</div>` +
        `<h2 class="text-xl font-bold text-white mb-2">${title}</h2>` +
        `<p class="text-sm text-on-surface-variant mb-6 leading-relaxed">${body}</p>` +
        actionsMarkup;

      if (isOffline) {
        let navigated = false;
        const reloadPage = () => {
          if (
            typeof window !== 'undefined' &&
            window.location &&
            typeof window.location.reload === 'function'
          ) {
            window.location.reload();
          }
        };
        const findEl = (id) =>
          (typeof card.querySelector === 'function' && card.querySelector(`#${id}`)) ||
          (typeof document !== 'undefined' &&
            typeof document.getElementById === 'function' &&
            document.getElementById(id)) ||
          null;
        const retryBtn = findEl('fa-permalink-retry');
        retryBtn?.addEventListener?.('click', reloadPage);
        const todayLink = findEl('fa-permalink-today');
        todayLink?.addEventListener?.('click', () => {
          navigated = true;
        });
        const hubLink = findEl('fa-permalink-hub');
        hubLink?.addEventListener?.('click', () => {
          navigated = true;
        });
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener(
            'online',
            () => {
              if (!navigated) reloadPage();
            },
            { once: true }
          );
        }
      }

      const headerSelectors =
        '#puzzle-badge, #nav-back-btn, #prev-puzzle-btn, #nav-front-btn, #next-puzzle-btn';
      let preservedHeader = null;
      if (main.children && main.children.length) {
        for (let i = 0; i < main.children.length; i++) {
          const child = main.children[i];
          if (
            child &&
            ((typeof child.matches === 'function' && child.matches(headerSelectors)) ||
              (typeof child.querySelector === 'function' && child.querySelector(headerSelectors)))
          ) {
            preservedHeader = child;
            break;
          }
        }
      }

      if (preservedHeader) {
        const toRemove = [];
        for (let i = 0; i < main.children.length; i++) {
          if (main.children[i] !== preservedHeader) {
            toRemove.push(main.children[i]);
          }
        }
        for (let i = 0; i < toRemove.length; i++) {
          const node = toRemove[i];
          if (typeof node.remove === 'function') {
            node.remove();
          } else if (typeof main.removeChild === 'function') {
            main.removeChild(node);
          }
        }
        if (typeof main.appendChild === 'function') {
          main.appendChild(card);
        }
      } else if (typeof main.innerHTML === 'string') {
        main.innerHTML = '';
        main.appendChild(card);
      } else if (typeof main.appendChild === 'function') {
        main.appendChild(card);
      }
    };

    if (typeof document === 'undefined' || document.readyState !== 'loading') {
      mount();
    } else {
      document.addEventListener('DOMContentLoaded', mount, { once: true });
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

  function derivePuzzleMaxScore(gameId, data) {
    if (gameId === 'anyone_but' && Array.isArray(data?.tables)) {
      let total = 0;
      for (let i = 0; i < data.tables.length; i++) {
        if (Array.isArray(data.tables[i]?.answers)) total += data.tables[i].answers.length;
      }
      if (total > 0) return total;
    }
    if (gameId === 'linem_up') {
      const m = Number(data?.total_missing);
      return Number.isInteger(m) && m >= 1 ? m : 6;
    }
    const ui = typeof window !== 'undefined' ? window.FootyUI : null;
    if (typeof ui?.getGameMaxScore === 'function') {
      const regMax = ui.getGameMaxScore(gameId, 0);
      if (Number.isInteger(regMax) && regMax >= 1) return regMax;
    } else if (Array.isArray(ui?.GAMES_REGISTRY)) {
      const entry = ui.GAMES_REGISTRY.find((g) => g && g.id === gameId);
      if (Number.isInteger(entry?.maxScore) && entry.maxScore >= 1) return entry.maxScore;
    }
    if (gameId === 'club_connect') return 5;
    if (gameId === 'played_with') return 5;
    if (gameId === 'passport_fc') return 6;
    if (gameId === 'player_chain') return 8;
    if (gameId === 'this_and_that') return 12;
    if (gameId === 'footy_grid') return 9;
    if (gameId === 'career_flight') return 5;
    return 10;
  }

  function syncWindowPuzzleMaxScore(gameId, data) {
    if (typeof window === 'undefined' || !gameId) return;
    const maxScore = derivePuzzleMaxScore(gameId, data);
    if (Number.isInteger(maxScore) && maxScore >= 1) {
      window.PUZZLE_MAX_SCORE = maxScore;
    }
  }

  const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function shiftUtcDate(isoDate, deltaDays) {
    if (typeof isoDate !== 'string' || !ISO_DATE_RE.test(isoDate) || !Number.isFinite(deltaDays)) {
      return '';
    }
    const [y, m, d] = isoDate.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + Math.trunc(deltaDays))).toISOString().slice(0, 10);
  }

  function extractValidIsoDate(obj) {
    const raw =
      (typeof obj?.puzzleDate === 'string' && obj.puzzleDate) ||
      (typeof obj?.date === 'string' && obj.date) ||
      '';
    return ISO_DATE_RE.test(raw) ? raw : '';
  }

  function renderCustomPuzzleRecovery(opts = {}) {
    const gameId = opts.gameId || '';
    const lang = _getNavLocale();
    const pick = (en, esStr, ptStr) => (lang === 'es' ? esStr : lang === 'pt' ? ptStr : en);
    const studioHref = lang === 'es' ? '/es/jugar/crear/' : '/play/create/';
    const title = pick(
      'Custom puzzle link is invalid',
      'El enlace del puzzle personalizado no es válido',
      'O link do desafio personalizado é inválido'
    );
    const body = pick(
      'This custom puzzle link appears to be corrupted, truncated, or meant for a different game mode. Jump into today\u2019s daily puzzle or build your own in the Custom Puzzle Studio.',
      'Este enlace de puzzle personalizado parece estar dañado, incompleto o corresponde a otro modo de juego. Juega el reto diario de hoy o crea el tuyo en el Estudio de Puzzles.',
      'Este link de desafio personalizado parece estar corrompido, incompleto ou é de outro modo de jogo. Jogue o desafio diário de hoje ou crie o seu no Estúdio de Desafios.'
    );
    const dailyCta = pick(
      "Play Today's Puzzle",
      'Jugar el puzzle de hoy',
      'Jogar o desafio de hoje'
    );
    const studioCta = pick(
      'Open Custom Puzzle Studio',
      'Abrir Estudio de Puzzles',
      'Abrir Estúdio de Desafios'
    );
    const badgeTxt = pick(
      'CUSTOM PUZZLE — INVALID LINK',
      'PUZZLE PERSONALIZADO — ENLACE INVÁLIDO',
      'DESAFIO PERSONALIZADO — LINK INVÁLIDO'
    );

    const mount = () => {
      const badge =
        typeof document !== 'undefined' ? document.getElementById('puzzle-badge') : null;
      if (badge) badge.textContent = badgeTxt;
      const panel =
        typeof document !== 'undefined' ? document.getElementById('fa-guess-panel') : null;
      if (panel && panel.style) panel.style.display = 'none';
      const navBack =
        typeof document !== 'undefined' ? document.getElementById('nav-back-btn') : null;
      const navFront =
        typeof document !== 'undefined' ? document.getElementById('nav-front-btn') : null;
      if (navBack) navBack.classList?.add('hidden');
      if (navFront) navFront.classList?.add('hidden');

      const main =
        (typeof document !== 'undefined' &&
          document.querySelector &&
          document.querySelector('main')) ||
        (typeof document !== 'undefined' ? document.body : null);
      if (!main) return;

      const card = document.createElement('section');
      card.id = 'fa-permalink-recovery';
      card.setAttribute('data-recovery-reason', 'invalid_custom');
      card.className =
        'w-full max-w-lg mx-auto my-8 p-6 rounded-2xl border border-on-background/10 bg-surface text-center shadow-xl';
      card.setAttribute('role', 'alert');
      card.innerHTML =
        `<div style="width:3rem;height:3rem" class="inline-flex items-center justify-center h-12 rounded-full bg-error/15 text-error mb-4">` +
        `<span class="material-symbols-outlined text-2xl" aria-hidden="true">link_off</span></div>` +
        `<h2 class="text-xl font-bold text-on-background mb-2">${title}</h2>` +
        `<p class="text-sm text-on-surface-variant mb-6 leading-relaxed">${body}</p>` +
        `<div class="flex flex-col sm:flex-row gap-3 justify-center">` +
        `<a href="${gameId}.html" id="fa-permalink-today" style="min-height:44px" class="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-accent text-white font-bold text-sm hover:opacity-90 transition-opacity">` +
        `<span>${dailyCta}</span><span class="material-symbols-outlined text-base" aria-hidden="true">arrow_forward</span></a>` +
        `<a href="${studioHref}" id="fa-permalink-create" style="min-height:44px" class="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-surface-container text-on-background border border-on-background/15 font-bold text-sm hover:bg-surface-container-high transition-colors">` +
        `<span class="material-symbols-outlined text-base" aria-hidden="true">edit</span><span>${studioCta}</span></a>` +
        `</div>`;

      const headerSelectors =
        '#puzzle-badge, #nav-back-btn, #prev-puzzle-btn, #nav-front-btn, #next-puzzle-btn';
      let preservedHeader = null;
      if (main.children && main.children.length) {
        for (let i = 0; i < main.children.length; i++) {
          const child = main.children[i];
          if (
            child &&
            ((typeof child.matches === 'function' && child.matches(headerSelectors)) ||
              (typeof child.querySelector === 'function' && child.querySelector(headerSelectors)))
          ) {
            preservedHeader = child;
            break;
          }
        }
      }
      if (preservedHeader) {
        const toRemove = [];
        for (let i = 0; i < main.children.length; i++) {
          if (main.children[i] !== preservedHeader) toRemove.push(main.children[i]);
        }
        for (let i = 0; i < toRemove.length; i++) {
          const node = toRemove[i];
          if (typeof node.remove === 'function') node.remove();
          else if (typeof main.removeChild === 'function') main.removeChild(node);
        }
        main.appendChild?.(card);
      } else {
        main.innerHTML = '';
        main.appendChild?.(card);
      }
    };

    if (typeof document === 'undefined' || document.readyState !== 'loading') mount();
    else document.addEventListener('DOMContentLoaded', mount, { once: true });
  }

  function renderCustomPuzzleBanner(meta = {}) {
    if (typeof document === 'undefined') return;
    const lang = _getNavLocale();
    const pick = (en, esStr, ptStr) => (lang === 'es' ? esStr : lang === 'pt' ? ptStr : en);
    const studioHref = lang === 'es' ? '/es/jugar/crear/' : '/play/create/';
    const badgeLabel = pick('CUSTOM PUZZLE', 'PUZZLE PERSONALIZADO', 'DESAFIO PERSONALIZADO');
    const byPrefix = pick('Created by', 'Creado por', 'Criado por');
    const anonLabel = pick(
      'Custom friend challenge',
      'Reto personalizado de un amigo',
      'Desafio personalizado de um amigo'
    );
    const createCta = pick('Create Your Own', 'Crea el Tuyo', 'Crie o Seu');
    const isolatedHint = pick(
      'Does not affect your daily streak',
      'No afecta tu racha diaria',
      'Não afeta sua sequência diária'
    );

    const mount = () => {
      const badge = document.getElementById('puzzle-badge');
      if (badge) badge.textContent = badgeLabel;
      const navBack = document.getElementById('nav-back-btn');
      const navFront = document.getElementById('nav-front-btn');
      if (navBack) navBack.classList?.add('hidden');
      if (navFront) navFront.classList?.add('hidden');
      const pnpBtn = document.getElementById('pnp-trigger-btn');
      const ocBtn = document.getElementById('fa-oc-lobby-btn');
      if (pnpBtn) pnpBtn.classList?.add('hidden');
      if (ocBtn) ocBtn.classList?.add('hidden');

      const main = document.querySelector?.('main');
      if (!main || document.getElementById('fa-custom-puzzle-banner')) return;

      const banner = document.createElement('section');
      banner.id = 'fa-custom-puzzle-banner';
      banner.setAttribute('role', 'region');
      banner.setAttribute('aria-label', badgeLabel);
      banner.className =
        'w-full max-w-2xl mx-auto mb-2.5 sm:mb-3 px-3 sm:px-4 py-2 sm:py-3 rounded-2xl border border-accent/35 bg-surface shadow-sm flex flex-col min-[380px]:flex-row min-[380px]:items-center justify-between gap-1.5 sm:gap-2.5 text-left';

      const left = document.createElement('div');
      left.className = 'min-w-0 space-y-0.5';

      const pillRow = document.createElement('div');
      pillRow.className = 'flex items-center gap-1.5 sm:gap-2 flex-wrap';
      const pill = document.createElement('span');
      pill.className =
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent/15 text-accent font-mono text-[10px] font-bold uppercase tracking-widest';
      pill.textContent = badgeLabel;
      pillRow.appendChild(pill);

      const isolatedSpan = document.createElement('span');
      isolatedSpan.className = 'hidden sm:inline text-[11px] font-mono text-on-surface-variant';
      isolatedSpan.textContent = isolatedHint;
      pillRow.appendChild(isolatedSpan);
      left.appendChild(pillRow);

      const creatorLine = document.createElement('p');
      creatorLine.id = 'fa-custom-puzzle-creator';
      creatorLine.className = 'text-sm font-bold text-on-background truncate leading-tight';
      creatorLine.textContent = meta.creatorName ? `${byPrefix} ${meta.creatorName}` : anonLabel;
      left.appendChild(creatorLine);

      if (meta.note) {
        const noteLine = document.createElement('p');
        noteLine.id = 'fa-custom-puzzle-note';
        noteLine.className = 'text-xs text-on-surface-variant leading-tight';
        noteLine.textContent = meta.note;
        left.appendChild(noteLine);
      }

      const ctaLink = document.createElement('a');
      ctaLink.href = studioHref;
      ctaLink.id = 'fa-custom-banner-create-link';
      ctaLink.className =
        'inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 font-mono text-xs font-bold uppercase tracking-wider transition-colors shrink-0';
      ctaLink.textContent = createCta;

      banner.appendChild(left);
      banner.appendChild(ctaLink);

      if (main.firstElementChild && main.firstElementChild.nextSibling) {
        main.insertBefore(banner, main.firstElementChild.nextSibling);
      } else {
        main.appendChild(banner);
      }
    };

    if (document.readyState !== 'loading') mount();
    else document.addEventListener('DOMContentLoaded', mount, { once: true });
  }

  function setCustomPuzzleHead(creatorName) {
    if (typeof document === 'undefined') return;
    try {
      if (document.head) {
        let meta = document.querySelector?.('meta[name="robots"]');
        if (!meta && typeof document.createElement === 'function') {
          meta = document.createElement('meta');
          meta.setAttribute('name', 'robots');
          document.head.appendChild(meta);
        }
        meta?.setAttribute?.('content', 'noindex, follow');
      }
      if (typeof document.title === 'string' && document.title) {
        const lang = _getNavLocale();
        const tag =
          lang === 'es'
            ? creatorName
              ? `Puzzle de ${creatorName}`
              : 'Puzzle Personalizado'
            : creatorName
              ? `Custom Puzzle by ${creatorName}`
              : 'Custom Puzzle';
        if (!document.title.includes(tag)) {
          document.title = document.title.includes('|')
            ? document.title.replace(/\s*\|/, ` — ${tag} |`)
            : `${document.title} — ${tag}`;
        }
      }
    } catch (_) {}
  }

  function readCustomPuzzleParam(rawHashOverride) {
    const ui = typeof window !== 'undefined' ? window.FootyUI : null;
    if (typeof ui?.readCustomPuzzleHash === 'function') {
      return ui.readCustomPuzzleHash(
        typeof rawHashOverride === 'string' ? rawHashOverride : getLoc()
      );
    }
    const raw = typeof rawHashOverride === 'string' ? rawHashOverride : getLoc()?.hash || '';
    const clean = raw.replace(/^#/, '');
    if (!clean) return null;
    if (clean === 'cp' || clean.startsWith('cp=')) {
      const ampIdx = clean.indexOf('&');
      const part = ampIdx >= 0 ? clean.slice(0, ampIdx) : clean;
      const eqIdx = part.indexOf('=');
      return eqIdx >= 0 ? part.slice(eqIdx + 1) : '';
    }
    try {
      const params = new URLSearchParams(clean);
      return params.has('cp') ? params.get('cp') || '' : null;
    } catch (_) {
      return null;
    }
  }

  function tryBootCustomPuzzle(opts, startFn) {
    const rawCp = readCustomPuzzleParam(opts?.hash);
    if (rawCp === null) return { handled: false };

    const gameId = opts?.gameId || '';
    const ui = typeof window !== 'undefined' ? window.FootyUI : null;

    const finish = (codec) => {
      const decoded =
        typeof codec?.decodeCustomPuzzlePayload === 'function'
          ? codec.decodeCustomPuzzlePayload(rawCp)
          : null;
      const hydrated =
        decoded && decoded.gameId === gameId && typeof codec?.hydrateCustomPuzzleData === 'function'
          ? codec.hydrateCustomPuzzleData(decoded)
          : null;

      if (!decoded || !hydrated) {
        setCustomPuzzleHead('');
        renderCustomPuzzleRecovery({ gameId });
        return null;
      }

      const customPuzzleMeta = {
        active: true,
        gameId,
        creatorName: decoded.creatorName || '',
        note: decoded.note || '',
        encoded: rawCp,
      };

      if (typeof window !== 'undefined') {
        window.__FA_CUSTOM_PUZZLE__ = customPuzzleMeta;
        window.IS_BACK_IN_TIME = false;
        window.DAY_OFFSET = 0;
        ui?.setBootIsBackInTime?.(false);
      }

      syncWindowPuzzleMaxScore(gameId, hydrated);
      setCustomPuzzleHead(customPuzzleMeta.creatorName);
      renderCustomPuzzleBanner(customPuzzleMeta);

      ui?.trackEvent?.('custom_puzzle_opened', {
        gameId,
        custom_mode: gameId,
        has_creator_name: Boolean(customPuzzleMeta.creatorName),
        payload_len: rawCp.length,
      });

      const maxBackDays =
        typeof opts?.maxBackDays === 'number'
          ? opts.maxBackDays
          : typeof MAX_BACK_DAYS !== 'undefined'
            ? MAX_BACK_DAYS
            : 7;

      return startFn({
        gameData: hydrated,
        puzzleNum: 0,
        puzzleId: 'custom',
        puzzleDate: null,
        isBackInTime: false,
        dayOffset: 0,
        maxBackDays,
        isCustomPuzzle: true,
        customPuzzleMeta,
      });
    };

    if (
      typeof ui?.decodeCustomPuzzlePayload === 'function' &&
      typeof ui?.hydrateCustomPuzzleData === 'function'
    ) {
      return { handled: true, result: finish(ui) };
    }

    const codecLoader =
      typeof ui?._loadCustomPuzzleCodec === 'function'
        ? () => ui._loadCustomPuzzleCodec()
        : () => {
            let gamesBase = '../games';
            try {
              const cat =
                typeof window !== 'undefined' && window.FootyUI && window.FootyUI.FootyCatalog;
              const catBase =
                cat && typeof cat.getConfig === 'function' ? cat.getConfig().baseUrl : '';
              if (typeof catBase === 'string' && /\/catalog\/?$/.test(catBase)) {
                gamesBase = catBase.replace(/\/catalog\/?$/, '');
              } else if (
                typeof window !== 'undefined' &&
                window.location &&
                window.location.pathname
              ) {
                gamesBase = /\/[a-z]{2}\/games\//i.test(window.location.pathname)
                  ? '../../games'
                  : '../games';
              }
            } catch (_) {}
            const version = resolveAssetVersion();
            const vQuery = version ? `?v=${version}` : '';
            const codecRel = `${gamesBase}/footy-custom-codec.min.js${vQuery}`;
            const codecUrl = new URL(codecRel, getLoc()?.href || 'https://playmaker.best/').href;
            return import(codecUrl);
          };

    const result = Promise.resolve()
      .then(codecLoader)
      .then((codec) => finish(codec))
      .catch(() => {
        setCustomPuzzleHead('');
        renderCustomPuzzleRecovery({ gameId });
        return null;
      });
    return { handled: true, result };
  }

  function bootGamePermalinkCore(opts, startFn) {
    const customBoot = tryBootCustomPuzzle(opts, startFn);
    if (customBoot.handled) return customBoot.result;
    const gameId = opts.gameId;
    const embeddedData = opts.embeddedData;
    const embeddedPuzzleNum =
      typeof opts.embeddedPuzzleNum === 'number'
        ? opts.embeddedPuzzleNum
        : typeof PUZZLE_NUMBER !== 'undefined'
          ? PUZZLE_NUMBER
          : 1;
    const embeddedPuzzleId =
      opts.embeddedPuzzleId !== undefined
        ? opts.embeddedPuzzleId
        : typeof PUZZLE_ID !== 'undefined'
          ? PUZZLE_ID
          : embeddedPuzzleNum;
    const embeddedIsBackInTime =
      opts.embeddedIsBackInTime !== undefined
        ? Boolean(opts.embeddedIsBackInTime)
        : typeof IS_BACK_IN_TIME !== 'undefined'
          ? Boolean(IS_BACK_IN_TIME)
          : false;
    const embeddedDayOffset =
      typeof opts.embeddedDayOffset === 'number'
        ? opts.embeddedDayOffset
        : typeof DAY_OFFSET !== 'undefined'
          ? DAY_OFFSET
          : 0;
    const embeddedPuzzleDate =
      (typeof opts.embeddedPuzzleDate === 'string' &&
        ISO_DATE_RE.test(opts.embeddedPuzzleDate) &&
        opts.embeddedPuzzleDate) ||
      (typeof window !== 'undefined' &&
        typeof window.PUZZLE_DATE === 'string' &&
        ISO_DATE_RE.test(window.PUZZLE_DATE) &&
        window.PUZZLE_DATE) ||
      '';
    const maxBackDays =
      typeof opts.maxBackDays === 'number'
        ? opts.maxBackDays
        : typeof MAX_BACK_DAYS !== 'undefined'
          ? MAX_BACK_DAYS
          : 7;

    const route = parsePermalinkRoute(opts.pathname);
    if (
      !route ||
      (gameId && route.gameId !== gameId) ||
      (typeof route.dayOffset === 'number' &&
        route.dayOffset >= 1 &&
        embeddedDayOffset === route.dayOffset &&
        embeddedData)
    ) {
      syncWindowPuzzleMaxScore(gameId, embeddedData);
      return startFn({
        gameData: embeddedData,
        puzzleNum: embeddedPuzzleNum,
        puzzleId: embeddedPuzzleId,
        isBackInTime: embeddedIsBackInTime,
        dayOffset: embeddedDayOffset,
        maxBackDays,
      });
    }

    const isOffsetRoute = typeof route.dayOffset === 'number';
    const requestedOffset = isOffsetRoute ? route.dayOffset : 0;
    const getPuzzleNum =
      typeof window !== 'undefined' &&
      window.FootyUI &&
      typeof window.FootyUI.getGamePuzzleNum === 'function'
        ? window.FootyUI.getGamePuzzleNum
        : null;
    const liveTodayNum =
      typeof opts.todayPuzzleNum === 'number' && opts.todayPuzzleNum > 0
        ? opts.todayPuzzleNum
        : (getPuzzleNum ? getPuzzleNum(gameId) : 0) ||
          (embeddedDayOffset === 0
            ? embeddedPuzzleNum
            : embeddedPuzzleNum > 0 && embeddedDayOffset > 0
              ? embeddedPuzzleNum + embeddedDayOffset
              : 0);
    const requestedNum = isOffsetRoute
      ? liveTodayNum > 0
        ? liveTodayNum - requestedOffset
        : 0
      : route.puzzleNum;

    const minArchiveNum = _getMinArchivePuzzleNum(liveTodayNum);

    const fail = (reason) => {
      setPermalinkHead(requestedNum);
      renderPermalinkRecovery({
        gameId,
        puzzleNum: requestedNum,
        dayOffset: isOffsetRoute ? requestedOffset : undefined,
        todayPuzzleNum: liveTodayNum,
        minArchiveNum,
        maxBackDays,
        reason,
      });
      return null;
    };

    if (isOffsetRoute && (requestedOffset < 1 || requestedOffset > maxBackDays)) {
      return fail('invalid');
    }
    if (requestedNum < 1 || (liveTodayNum > 0 && requestedNum > liveTodayNum)) {
      return fail(liveTodayNum > 0 && requestedNum > liveTodayNum ? 'future' : 'invalid');
    }
    if (liveTodayNum > 0 && requestedNum < minArchiveNum) {
      return fail('archived');
    }

    const resolvePermalinkPuzzleDate = (payloadDate, dayOffset) => {
      if (typeof payloadDate === 'string' && ISO_DATE_RE.test(payloadDate)) return payloadDate;
      if (
        typeof window !== 'undefined' &&
        typeof window.FootyUI?.getGamePuzzleDate === 'function'
      ) {
        const prevDate = window.PUZZLE_DATE;
        let derived;
        try {
          window.PUZZLE_DATE = '';
          derived = window.FootyUI.getGamePuzzleDate(gameId, requestedNum);
        } finally {
          window.PUZZLE_DATE = prevDate;
        }
        if (typeof derived === 'string' && ISO_DATE_RE.test(derived)) return derived;
      }
      if (embeddedPuzzleDate) {
        return shiftUtcDate(embeddedPuzzleDate, embeddedDayOffset - dayOffset);
      }
      return '';
    };

    const launch = (data, puzzleId, isSameDay, dayOffset, payloadDate) => {
      setPermalinkHead(requestedNum);
      syncWindowPuzzleMaxScore(gameId, data);
      const resolvedDate = resolvePermalinkPuzzleDate(payloadDate, dayOffset);
      if (typeof window !== 'undefined') {
        window.PUZZLE_NUMBER = requestedNum;
        window.PUZZLE_ID = puzzleId;
        if (resolvedDate) window.PUZZLE_DATE = resolvedDate;
        window.IS_BACK_IN_TIME = !isSameDay;
        window.DAY_OFFSET = dayOffset;
        window.FootyUI?.setBootIsBackInTime?.(!isSameDay);
      }
      return startFn({
        gameData: data,
        puzzleNum: requestedNum,
        puzzleId,
        puzzleDate: resolvedDate || null,
        isBackInTime: !isSameDay,
        dayOffset,
        maxBackDays,
      });
    };

    if (requestedNum === embeddedPuzzleNum && embeddedData) {
      const isSameDay = isOffsetRoute
        ? false
        : liveTodayNum > 0
          ? requestedNum === liveTodayNum
          : !embeddedIsBackInTime;
      const offset = isOffsetRoute
        ? requestedOffset
        : liveTodayNum > 0
          ? Math.max(0, liveTodayNum - requestedNum)
          : 0;
      return launch(
        embeddedData,
        embeddedPuzzleId,
        isSameDay,
        offset,
        extractValidIsoDate(embeddedData)
      );
    }

    const hasCustomFetch = typeof opts.fetchFn === 'function';
    const targetUrl = resolvePuzzleJsonUrl(gameId, requestedNum);

    let payloadPromise = null;
    if (!hasCustomFetch && typeof window !== 'undefined' && window.__faRoutePrefetch) {
      const prefetch = window.__faRoutePrefetch;
      if (
        prefetch.type === 'permalink' &&
        prefetch.jsonPromise &&
        normalizePrefetchUrl(prefetch.url) === normalizePrefetchUrl(targetUrl)
      ) {
        window.__faRoutePrefetch = null;
        payloadPromise = prefetch.jsonPromise;
      }
    }

    if (!payloadPromise) {
      const fetchFn = hasCustomFetch ? opts.fetchFn : typeof fetch === 'function' ? fetch : null;
      if (!fetchFn) return fail('unavailable');
      payloadPromise = fetchFn(targetUrl).then((resp) => {
        if (!resp || !resp.ok) {
          const err = new Error('HTTP error');
          err.status = resp ? resp.status : 0;
          throw err;
        }
        return resp.json();
      });
    }

    return payloadPromise
      .then((payload) => {
        const data = payload && payload.data !== undefined ? payload.data : payload;
        if (!data || typeof data !== 'object') throw new Error('Invalid payload');
        const pid = payload && payload.puzzleId !== undefined ? payload.puzzleId : requestedNum;
        const payloadDate = extractValidIsoDate(payload) || extractValidIsoDate(data);
        const isSameDay = isOffsetRoute ? false : liveTodayNum > 0 && requestedNum === liveTodayNum;
        const offset = isOffsetRoute
          ? requestedOffset
          : liveTodayNum > 0
            ? Math.max(0, liveTodayNum - requestedNum)
            : 1;
        return launch(data, pid, isSameDay, offset, payloadDate);
      })
      .catch((err) => fail(isOfflinePermalinkError(err) ? 'offline' : 'unavailable'));
  }

  function fallbackDailyAfterLeagueLoadError(opts, startFn) {
    leagueLoadFailed = true;
    leagueScriptPromise = null;
    stripLeagueParamsFromUrl();
    const res = bootGamePermalinkCore(opts, startFn);
    const ui = typeof window !== 'undefined' ? window.FootyUI : null;
    ui?.trackEvent?.('page_view', { league_id: '' });
    ui?.initChallenge?.();
    ui?.initHowToPlay?.();
    ui?.initGameSuggestions?.();
    return res;
  }

  function bootGamePermalink(opts, startFn) {
    const customBoot = tryBootCustomPuzzle(opts, startFn);
    if (customBoot.handled) return customBoot.result;
    const gameId = opts?.gameId || '';
    if (
      typeof window !== 'undefined' &&
      !window.FootyLeagueMode &&
      hasPendingLeagueParam(opts?.search, opts?.pathname, gameId)
    ) {
      return loadLeagueModeScript()
        .then(() => {
          const wrapped = window.FootyUI?.bootGamePermalink;
          if (
            window.FootyLeagueMode &&
            typeof wrapped === 'function' &&
            wrapped !== bootGamePermalink
          ) {
            return wrapped(opts, startFn);
          }
          return fallbackDailyAfterLeagueLoadError(opts, startFn);
        })
        .catch(() => fallbackDailyAfterLeagueLoadError(opts, startFn));
    }
    return bootGamePermalinkCore(opts, startFn);
  }

  const NAV_STATUS_LABELS = {
    en: {
      won: 'Solved',
      partial: 'Partial',
      loss: 'Missed',
      in_progress: 'In progress',
      unplayed: 'Unplayed',
    },
    es: {
      won: 'Resuelto',
      partial: 'Parcial',
      loss: 'Fallado',
      in_progress: 'En curso',
      unplayed: 'Sin jugar',
    },
    pt: {
      won: 'Resolvido',
      partial: 'Parcial',
      loss: 'Errado',
      in_progress: 'Em andamento',
      unplayed: 'Não jogado',
    },
  };

  function _getNavLocale(pathname) {
    if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function') {
      const l = FootyI18n.getLang();
      if (l === 'es' || l === 'pt') return l;
    }
    if (typeof document !== 'undefined') {
      const docLang = String(document.documentElement?.lang || '').toLowerCase();
      if (docLang.startsWith('es')) return 'es';
      if (docLang.startsWith('pt')) return 'pt';
    }
    const p =
      typeof pathname === 'string' && pathname
        ? pathname
        : (typeof window !== 'undefined' && window.location && window.location.pathname) || '';
    const m = p.match(/^\/(es|pt)(?:\/|$)/i);
    return m ? m[1].toLowerCase() : 'en';
  }

  function _readNavTargetStatus(gameId, target, storageOpt) {
    if (!gameId || !target) return null;
    try {
      let storage = storageOpt || null;
      if (!storage) {
        if (typeof window !== 'undefined' && window.localStorage) {
          // Probe storage access so private-browsing SecurityError degrades cleanly to null
          window.localStorage.getItem('__fa_nav_probe__');
        }
        const StorageCtor =
          typeof window !== 'undefined' && window.FootyUI && window.FootyUI.FootyStorage;
        if (typeof StorageCtor !== 'function') return null;
        storage = new StorageCtor(gameId);
      }
      if (target.isToday) {
        const s = storage.getTodayStatus?.()?.status;
        if (s) return s;
      }
      if (target.puzzleNum > 0) {
        const gp = (a) => storage.getPuzzleResult?.(target.puzzleNum, a);
        const r = gp(Boolean(target.isArchive)) || (target.isArchive && gp(false));
        if (r) {
          return r.won || r.outcome === 'win'
            ? 'won'
            : r.outcome === 'partial'
              ? 'partial'
              : 'loss';
        }
        if (storage.getInProgress?.(target.puzzleNum, Boolean(target.isArchive))) {
          return 'in_progress';
        }
      }
      return 'unplayed';
    } catch (_) {
      return null;
    }
  }

  function _findNavStatusDot(btn) {
    if (!btn) return null;
    const queried = btn.querySelector?.('.fa-nav-status-dot');
    if (queried) return queried;
    if (Array.isArray(btn.children)) {
      return btn.children.find((c) => c?.classList?.contains?.('fa-nav-status-dot')) || null;
    }
    return null;
  }

  function _removeNavStatusDot(btn) {
    const dot = _findNavStatusDot(btn);
    if (!dot) return;
    if (typeof dot.remove === 'function') {
      dot.remove();
    } else if (Array.isArray(btn.children)) {
      const idx = btn.children.indexOf(dot);
      if (idx >= 0) btn.children.splice(idx, 1);
    }
  }

  function _getNavVisibleLabel(btn, direction, lang) {
    const isFront = direction === 'front';
    const fallback = isFront
      ? lang === 'pt'
        ? 'Próx.'
        : lang === 'es'
          ? 'Sig.'
          : 'Next'
      : lang === 'pt' || lang === 'es'
        ? 'Ant.'
        : 'Prev';
    if (!btn) return fallback;
    const isLabelNode = (el) => {
      if (!el) return false;
      const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
      if (tag && tag !== 'SPAN') return false;
      if (el.getAttribute?.('aria-hidden') === 'true') return false;
      if (el.classList?.contains?.('fa-nav-status-dot')) return false;
      return true;
    };
    const spans =
      typeof btn.querySelectorAll === 'function' ? Array.from(btn.querySelectorAll('span')) : [];
    const candidates = spans.length > 0 ? spans : Array.isArray(btn.children) ? btn.children : [];
    for (const el of candidates) {
      if (!isLabelNode(el)) continue;
      const text = String(el.textContent || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) return text;
    }
    return fallback;
  }

  function _setNavButtonState(btn, href, statusInfo) {
    if (!btn) return;
    const isBtn = typeof btn.tagName === 'string' && btn.tagName.toUpperCase() === 'BUTTON';
    const setAttr = (k, v) => btn.setAttribute && btn.setAttribute(k, v);
    const rmAttr = (k) => btn.removeAttribute && btn.removeAttribute(k);
    if (href) {
      if (isBtn) {
        btn.disabled = false;
        btn.onclick = () => {
          if (typeof window !== 'undefined' && window.location) window.location.href = href;
        };
        setAttr('data-href', href);
      } else if (btn.setAttribute) {
        btn.setAttribute('href', href);
      } else {
        btn.href = href;
      }
      if (btn.classList) btn.classList.remove('hidden', 'opacity-30', 'pointer-events-none');
      rmAttr('aria-disabled');
      rmAttr('tabindex');

      const status = statusInfo?.status || null;
      const validStatus = status && Object.hasOwn(NAV_STATUS_LABELS.en, status) ? status : null;
      if (validStatus) {
        setAttr('data-nav-status', validStatus);
        let dot = _findNavStatusDot(btn);
        if (
          !dot &&
          typeof document !== 'undefined' &&
          typeof document.createElement === 'function'
        ) {
          dot = document.createElement('span');
          dot.setAttribute?.('aria-hidden', 'true');
          btn.appendChild?.(dot);
        }
        if (dot) {
          dot.className = `fa-nav-status-dot fa-nav-status-dot--${validStatus}`;
          dot.classList?.add?.('fa-nav-status-dot', `fa-nav-status-dot--${validStatus}`);
          dot.setAttribute?.('aria-hidden', 'true');
        }
        const lang = statusInfo?.lang || (statusInfo?.isEs ? 'es' : 'en');
        const pickDir = (en, esStr, ptStr) => (lang === 'es' ? esStr : lang === 'pt' ? ptStr : en);
        const visibleLabel = _getNavVisibleLabel(btn, statusInfo?.direction, lang);
        const targetLabel = statusInfo?.isToday
          ? pickDir("Today's puzzle", 'Puzzle de hoy', 'Desafio de hoje')
          : `${pickDir('puzzle', 'puzzle', 'desafio')}${
              statusInfo?.puzzleNum > 0 ? ` #${statusInfo.puzzleNum}` : ''
            }`;
        const statusText = (NAV_STATUS_LABELS[lang] || NAV_STATUS_LABELS.en)[validStatus];
        const fullLabel = `${visibleLabel}: ${targetLabel} (${statusText})`;
        setAttr('aria-label', fullLabel);
        setAttr('title', fullLabel);
      } else {
        rmAttr('data-nav-status');
        _removeNavStatusDot(btn);
      }
    } else {
      if (isBtn) {
        btn.disabled = true;
        btn.onclick = null;
        rmAttr('data-href');
      } else if (btn.removeAttribute) {
        btn.removeAttribute('href');
      } else {
        delete btn.href;
      }
      setAttr('aria-disabled', 'true');
      if (!isBtn) setAttr('tabindex', '-1');
      rmAttr('data-nav-status');
      _removeNavStatusDot(btn);
      if (btn.classList) {
        btn.classList.remove('hidden');
        btn.classList.add('opacity-30', 'pointer-events-none');
      }
    }
    if (btn.style) btn.style.display = '';
  }

  function initDayNavigation(opts = {}) {
    const gameId = opts.gameId || (typeof window !== 'undefined' ? window.GAME_ID : '') || '';
    const maxBackDays = Number.isFinite(opts.maxBackDays) ? opts.maxBackDays : 7;
    const pathname =
      typeof opts.pathname === 'string'
        ? opts.pathname
        : (typeof window !== 'undefined' && window.location && window.location.pathname) || '';
    const byId = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

    const backBtn =
      opts.backBtn ||
      byId(opts.backBtnId || 'nav-back-btn') ||
      (!opts.backBtnId ? byId('prev-puzzle-btn') : null);
    const frontBtn =
      opts.frontBtn ||
      byId(opts.frontBtnId || 'nav-front-btn') ||
      (!opts.frontBtnId ? byId('next-puzzle-btn') : null);

    const pMatch = pathname.match(/_p(\d+)(?:\.html)?$/i);
    const dMatch = pathname.match(/_d(\d+)(?:\.html)?$/i);
    const getPuzzleNum =
      typeof window !== 'undefined' &&
      window.FootyUI &&
      typeof window.FootyUI.getGamePuzzleNum === 'function'
        ? window.FootyUI.getGamePuzzleNum
        : null;
    let backHref = null;
    let frontHref = null;
    let backTarget = null;
    let frontTarget = null;
    let mode;

    if (pMatch) {
      mode = 'permalink';
      const cur = opts.puzzleNum > 0 ? opts.puzzleNum : parseInt(pMatch[1], 10);
      const today =
        opts.todayPuzzleNum > 0
          ? opts.todayPuzzleNum
          : (getPuzzleNum ? getPuzzleNum(gameId) : 0) || cur;
      const minArchiveNum = _getMinArchivePuzzleNum(today);
      if (cur > minArchiveNum) {
        backHref = `${gameId}_p${cur - 1}.html`;
        backTarget = { puzzleNum: cur - 1, isArchive: true, isToday: false };
      }
      if (today > 0 && cur < today - 1) {
        frontHref = `${gameId}_p${cur + 1}.html`;
        frontTarget = { puzzleNum: cur + 1, isArchive: true, isToday: false };
      } else if (today > 0 && cur === today - 1) {
        frontHref = `${gameId}.html`;
        frontTarget = { puzzleNum: today, isArchive: false, isToday: true };
      }
    } else {
      const off =
        Number.isFinite(opts.dayOffset) && opts.dayOffset >= 0
          ? opts.dayOffset
          : dMatch
            ? parseInt(dMatch[1], 10)
            : opts.isBackInTime
              ? 1
              : 0;
      mode = off > 0 ? 'offset' : 'daily';
      const pNum = opts.puzzleNum > 0 ? opts.puzzleNum : 0;
      const today =
        opts.todayPuzzleNum > 0
          ? opts.todayPuzzleNum
          : pNum > 0
            ? pNum + off
            : getPuzzleNum
              ? getPuzzleNum(gameId)
              : 0;
      const curNum = pNum > 0 ? pNum : today > off ? today - off : 0;
      const minArchiveNum = _getMinArchivePuzzleNum(today);
      if (off + 1 <= maxBackDays && (curNum === 0 || curNum > minArchiveNum)) {
        backHref = `${gameId}_d${off + 1}.html`;
      } else if (off >= maxBackDays && curNum > minArchiveNum) {
        backHref = `${gameId}_p${curNum - 1}.html`;
      }
      if (backHref && curNum > minArchiveNum) {
        backTarget = { puzzleNum: curNum - 1, isArchive: true, isToday: false };
      }
      if (off > 1) {
        frontHref = `${gameId}_d${off - 1}.html`;
        if (curNum > 0) {
          frontTarget = { puzzleNum: curNum + 1, isArchive: true, isToday: false };
        }
      } else if (off === 1) {
        frontHref = `${gameId}.html`;
        frontTarget = { puzzleNum: today > 0 ? today : 0, isArchive: false, isToday: true };
      }
    }

    const lang = _getNavLocale(pathname);
    const backStatus = backHref ? _readNavTargetStatus(gameId, backTarget, opts.storage) : null;
    const frontStatus = frontHref ? _readNavTargetStatus(gameId, frontTarget, opts.storage) : null;

    _setNavButtonState(backBtn, backHref, {
      direction: 'back',
      status: backStatus,
      puzzleNum: backTarget?.puzzleNum || 0,
      isToday: false,
      lang,
    });
    _setNavButtonState(frontBtn, frontHref, {
      direction: 'front',
      status: frontStatus,
      puzzleNum: frontTarget?.puzzleNum || 0,
      isToday: Boolean(frontTarget?.isToday),
      lang,
    });

    const puzzleBadge = byId('puzzle-badge');
    if (puzzleBadge && gameId) {
      const badgeTitle =
        lang === 'es'
          ? 'Abrir archivo de 90 días'
          : lang === 'pt'
            ? 'Abrir arquivo de 90 dias'
            : 'Open 90-day archive browser';
      const visibleText = (puzzleBadge.textContent || '').trim();
      puzzleBadge.setAttribute?.('aria-haspopup', 'dialog');
      puzzleBadge.setAttribute?.('title', badgeTitle);
      puzzleBadge.setAttribute?.(
        'aria-label',
        visibleText ? `${visibleText} — ${badgeTitle}` : badgeTitle
      );
      if (!puzzleBadge._faArchiveBound && typeof puzzleBadge.addEventListener === 'function') {
        puzzleBadge._faArchiveBound = true;
        puzzleBadge.addEventListener('click', (ev) => {
          ev?.preventDefault?.();
          openArchiveBrowser(gameId, { source: 'header_badge', triggerEl: puzzleBadge });
        });
      }
    }

    return { backHref, frontHref, mode, backStatus, frontStatus };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // 90-Day Archive Browser Modal (trilingual EN / ES / PT, WCAG 2.2 dialog)
  // ──────────────────────────────────────────────────────────────────────────
  const ARCHIVE_COPY = {
    en: {
      title: (name) => `${name} Archive`,
      played: (c, t) => `${c} / ${t} PLAYED`,
      modeLabel: 'Game mode',
      all: 'All',
      unplayed: 'Unplayed',
      solved: 'Solved',
      calendar: 'Calendar',
      list: 'List',
      prevMonth: 'Previous month',
      nextMonth: 'Next month',
      close: 'Close archive browser',
      retentionNote: (minN, maxN) =>
        minN > 1
          ? `90-day archive window: #${minN}–#${maxN}. Older puzzles are pruned.`
          : `Available puzzles: #${minN}–#${maxN}.`,
      jumpLabel: 'Jump to #',
      jumpBtn: 'Go',
      jumpError: (minN, maxN) => `Enter a puzzle number between #${minN} and #${maxN}.`,
      randomBtn: 'Random Unplayed',
      randomAllPlayed: 'Random Replay',
      randomAria: 'Play a random unplayed archive puzzle',
      today: 'Today',
      empty: 'No puzzles match this filter.',
      showAll: 'Show all',
      weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      months: [
        'January',
        'February',
        'March',
        'April',
        'May',
        'June',
        'July',
        'August',
        'September',
        'October',
        'November',
        'December',
      ],
      shortMonths: [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ],
    },
    es: {
      title: (name) => `Archivo de ${name}`,
      played: (c, t) => `${c} / ${t} JUGADOS`,
      modeLabel: 'Modo de juego',
      all: 'Todos',
      unplayed: 'Sin jugar',
      solved: 'Resueltos',
      calendar: 'Calendario',
      list: 'Lista',
      prevMonth: 'Mes anterior',
      nextMonth: 'Mes siguiente',
      close: 'Cerrar archivo',
      retentionNote: (minN, maxN) =>
        minN > 1
          ? `Archivo de 90 días: #${minN}–#${maxN}. Los puzzles anteriores ya no están disponibles.`
          : `Puzzles disponibles: #${minN}–#${maxN}.`,
      jumpLabel: 'Ir al #',
      jumpBtn: 'Ir',
      jumpError: (minN, maxN) => `Introduce un número entre #${minN} y #${maxN}.`,
      randomBtn: 'Aleatorio sin jugar',
      randomAllPlayed: 'Repetir al azar',
      randomAria: 'Jugar un puzzle del archivo sin jugar al azar',
      today: 'Hoy',
      empty: 'No hay puzzles para este filtro.',
      showAll: 'Mostrar todos',
      weekdays: ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'],
      months: [
        'Enero',
        'Febrero',
        'Marzo',
        'Abril',
        'Mayo',
        'Junio',
        'Julio',
        'Agosto',
        'Septiembre',
        'Octubre',
        'Noviembre',
        'Diciembre',
      ],
      shortMonths: [
        'Ene',
        'Feb',
        'Mar',
        'Abr',
        'May',
        'Jun',
        'Jul',
        'Ago',
        'Sep',
        'Oct',
        'Nov',
        'Dic',
      ],
    },
    pt: {
      title: (name) => `Arquivo de ${name}`,
      played: (c, t) => `${c} / ${t} JOGADOS`,
      modeLabel: 'Modo de jogo',
      all: 'Todos',
      unplayed: 'Não jogados',
      solved: 'Resolvidos',
      calendar: 'Calendário',
      list: 'Lista',
      prevMonth: 'Mês anterior',
      nextMonth: 'Próximo mês',
      close: 'Fechar arquivo',
      retentionNote: (minN, maxN) =>
        minN > 1
          ? `Arquivo de 90 dias: #${minN}–#${maxN}. Desafios mais antigos foram arquivados.`
          : `Desafios disponíveis: #${minN}–#${maxN}.`,
      jumpLabel: 'Ir para #',
      jumpBtn: 'Ir',
      jumpError: (minN, maxN) => `Digite um número entre #${minN} e #${maxN}.`,
      randomBtn: 'Aleatório não jogado',
      randomAllPlayed: 'Repetir aleatório',
      randomAria: 'Jogar um desafio do arquivo ainda não jogado',
      today: 'Hoje',
      empty: 'Nenhum desafio corresponde a este filtro.',
      showAll: 'Mostrar todos',
      weekdays: ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'],
      months: [
        'Janeiro',
        'Fevereiro',
        'Março',
        'Abril',
        'Maio',
        'Junho',
        'Julho',
        'Agosto',
        'Setembro',
        'Outubro',
        'Novembro',
        'Dezembro',
      ],
      shortMonths: [
        'Jan',
        'Fev',
        'Mar',
        'Abr',
        'Mai',
        'Jun',
        'Jul',
        'Ago',
        'Set',
        'Out',
        'Nov',
        'Dez',
      ],
    },
  };

  const ARCHIVE_MODE_NAMES = {
    top_transfers: { en: 'Top Transfers', es: 'Top Fichajes', pt: 'Top Transferências' },
    transfer_destination: {
      en: 'Transfer Destination',
      es: 'Destino de Fichaje',
      pt: 'Destino da Transferência',
    },
    top_scorers: { en: 'Top Scorers', es: 'Máximos Goleadores', pt: 'Artilheiros' },
    club_connect: { en: 'Club Connect', es: 'Conexión de Clubes', pt: 'Conexão de Clubes' },
    player_chain: { en: 'Player Chain', es: 'Cadena de Jugadores', pt: 'Corrente de Jogadores' },
    played_with: { en: 'Played With', es: 'Jugó Con', pt: 'Jogou Com' },
    passport_fc: { en: 'Passport FC', es: 'Pasaporte FC', pt: 'Passaporte FC' },
    this_and_that: { en: 'This & That', es: 'Esto y Aquello', pt: 'Isto e Aquilo' },
    anyone_but: { en: 'Anyone But', es: 'Cualquiera Menos', pt: 'Qualquer Um Menos' },
    linem_up: { en: "Lin'em Up", es: 'Alineación', pt: 'Escalação' },
    teammates: { en: 'Teammates', es: 'Compañeros', pt: 'Companheiros' },
    more_or_less: { en: 'More or Less', es: 'Más o Menos', pt: 'Mais ou Menos' },
    footy_grid: { en: 'Footy Grid', es: 'Cuadrícula Fútbol', pt: 'Grade Futebol' },
    career_flight: { en: 'Career Flight', es: 'Vuelo de Carrera', pt: 'Voo de Carreira' },
  };

  const ARCHIVE_STYLES = `
#fa-archive-backdrop{position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.62);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:12px;box-sizing:border-box;font-family:'Plus Jakarta Sans',system-ui,-apple-system,sans-serif}
#fa-archive-backdrop.hidden{display:none}
.fa-ab-dialog{background:#FFFFFF;color:#0F172A;border:1px solid #E2E8F0;border-radius:20px;width:100%;max-width:560px;max-height:90vh;max-height:90dvh;display:flex;flex-direction:column;box-shadow:0 24px 60px rgba(15,23,42,.28);overflow:hidden}
html[data-theme="dark"] .fa-ab-dialog{background:#111827;color:#F8FAFC;border-color:rgba(255,255,255,.12)}
.fa-ab-hdr{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;border-bottom:1px solid #E2E8F0;flex-shrink:0;background:#FFFFFF}
html[data-theme="dark"] .fa-ab-hdr{background:#111827;border-color:rgba(255,255,255,.1)}
.fa-ab-hdr-main{min-width:0;flex:1 1 auto}
.fa-ab-title{margin:0;font-family:'Barlow Condensed','Barlow Condensed Fallback',system-ui,sans-serif;font-size:24px;font-weight:800;line-height:1.08;text-transform:uppercase;letter-spacing:.02em;color:inherit;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fa-ab-sub{display:flex;align-items:center;gap:8px;margin-top:3px;font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--fa-positive-text,#065f46);letter-spacing:.04em}
.fa-ab-close{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;width:44px;height:44px;border-radius:12px;border:1.5px solid rgb(var(--fa-accent-rgb,4,120,87));background:#FFFFFF;color:#0F172A;cursor:pointer;flex-shrink:0;padding:0;box-sizing:border-box}
.fa-ab-close:hover{background:#F1F5F9}
.fa-ab-close:focus-visible,.fa-ab-select:focus-visible,.fa-ab-pill:focus-visible,.fa-ab-mbtn:focus-visible,.fa-ab-cell:focus-visible,.fa-ab-row:focus-visible,.fa-ab-jinput:focus-visible,.fa-ab-jbtn:focus-visible,.fa-ab-rbtn:focus-visible,.fa-ab-reset-btn:focus-visible{outline:2px solid rgb(var(--fa-accent-rgb,4,120,87));outline-offset:2px;box-shadow:0 0 0 2px var(--fa-focus-ring-inner,#ffffff)}
html[data-theme="dark"] .fa-ab-close{background:rgba(255,255,255,.06);border-color:rgba(255,255,255,.18);color:#F8FAFC}
html[data-theme="dark"] .fa-ab-close:hover{background:rgba(255,255,255,.12)}
.fa-ab-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column}
.fa-ab-controls{display:flex;flex-direction:column;gap:8px;padding:12px 18px 8px;background:transparent;flex-shrink:0}
.fa-ab-select{width:100%;min-height:44px;padding:8px 12px;border-radius:12px;border:1px solid #CBD5E1;background:#FFFFFF;color:#0F172A;font-size:14px;font-weight:600;cursor:pointer;box-sizing:border-box}
html[data-theme="dark"] .fa-ab-select{background:#1E293B;color:#F8FAFC;border-color:rgba(255,255,255,.18)}
.fa-ab-strip{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:nowrap;overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none;padding:2px 0}
.fa-ab-strip::-webkit-scrollbar{display:none}
.fa-ab-pills,.fa-ab-views{display:inline-flex;align-items:center;gap:2px;background:#F1F5F9;padding:2px;border-radius:12px;flex-shrink:0}
html[data-theme="dark"] .fa-ab-pills,html[data-theme="dark"] .fa-ab-views{background:rgba(255,255,255,.08)}
.fa-ab-pill{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;padding:0 10px;border:0;border-radius:10px;background:transparent;color:#475569;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;box-sizing:border-box}
.fa-ab-pill[aria-pressed="true"]{background:#FFFFFF;color:#0F172A;box-shadow:0 1px 2px rgba(15,23,42,.1)}
html[data-theme="dark"] .fa-ab-pill{color:#CBD5E1}
html[data-theme="dark"] .fa-ab-pill[aria-pressed="true"]{background:var(--fa-cta-start,#10b981);color:var(--fa-cta-text,#020617)}
.fa-ab-body{padding:8px 18px 14px;flex:1 0 auto;min-height:0}
.fa-ab-mnav{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;gap:8px}
.fa-ab-mlabel{font-size:15px;font-weight:700;color:inherit;text-align:center}
.fa-ab-mbtn{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;width:44px;height:44px;border-radius:12px;border:1px solid #E2E8F0;background:#F8FAFC;color:#0F172A;cursor:pointer;flex-shrink:0;padding:0;box-sizing:border-box}
.fa-ab-mbtn:hover:not(:disabled){background:#F1F5F9}
.fa-ab-mbtn:disabled{opacity:.35;cursor:not-allowed}
html[data-theme="dark"] .fa-ab-mbtn{background:#1E293B;border-color:rgba(255,255,255,.15);color:#F8FAFC}
.fa-ab-cal-scroll{width:100%}
.fa-ab-wk{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;margin-bottom:4px;text-align:center;font-size:11px;font-weight:700;color:#475569;text-transform:uppercase}
html[data-theme="dark"] .fa-ab-wk{color:#94A3B8}
.fa-ab-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
.fa-ab-cell{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-width:44px;min-height:48px;padding:4px 2px;border-radius:12px;border:1px solid #E2E8F0;background:#FFFFFF;color:#0F172A;text-decoration:none;cursor:pointer;position:relative;font-variant-numeric:tabular-nums;box-sizing:border-box}
.fa-ab-cell:hover{border-color:rgb(var(--fa-accent-rgb,4,120,87));background:rgba(var(--fa-accent-rgb,4,120,87),.08)}
.fa-ab-cell--dim{opacity:.32;pointer-events:none}
.fa-ab-cell--disabled{border-style:dashed;border-color:#E2E8F0;background:#F8FAFC;color:#94A3B8;cursor:not-allowed}
.fa-ab-cell--empty{border:0;background:transparent;pointer-events:none}
.fa-ab-cell--today{border-color:rgb(var(--fa-accent-rgb,4,120,87));box-shadow:inset 0 0 0 1px rgb(var(--fa-accent-rgb,4,120,87))}
.fa-ab-cell--selected{border-color:rgb(var(--fa-accent-rgb,4,120,87));box-shadow:0 0 0 2px rgb(var(--fa-accent-rgb,4,120,87))}
.fa-ab-cell--won{background:#ECFDF5;border-color:#10B981;color:#064E3B}
.fa-ab-cell--partial{background:#FFFBEB;border-color:#F59E0B;color:#78350F}
.fa-ab-cell--loss{background:#FEF2F2;border-color:#EF4444;color:#7F1D1D}
.fa-ab-cell--in_progress{background:#FFF7ED;border-color:#F97316;color:#7C2D12}
html[data-theme="dark"] .fa-ab-cell{background:#1E293B;border-color:rgba(255,255,255,.1);color:#F8FAFC}
html[data-theme="dark"] .fa-ab-cell:hover{border-color:rgb(var(--fa-accent-rgb,52,211,153));background:rgba(var(--fa-accent-rgb,52,211,153),.14)}
html[data-theme="dark"] .fa-ab-cell--disabled{background:#0F172A;color:#475569;border-color:rgba(255,255,255,.06)}
html[data-theme="dark"] .fa-ab-cell--empty{border:0;background:transparent}
html[data-theme="dark"] .fa-ab-cell--selected{border-color:rgb(var(--fa-accent-rgb,52,211,153));box-shadow:0 0 0 2px rgb(var(--fa-accent-rgb,52,211,153))}
html[data-theme="dark"] .fa-ab-cell--won{background:rgba(16,185,129,.18);border-color:#10B981;color:#A7F3D0}
html[data-theme="dark"] .fa-ab-cell--partial{background:rgba(245,158,11,.18);border-color:#F59E0B;color:#FDE68A}
html[data-theme="dark"] .fa-ab-cell--loss{background:rgba(239,68,68,.18);border-color:#EF4444;color:#FECACA}
html[data-theme="dark"] .fa-ab-cell--in_progress{background:rgba(249,115,22,.18);border-color:#F97316;color:#FED7AA}
.fa-ab-day{font-size:13px;font-weight:700;line-height:1}
.fa-ab-pnum{font-size:10px;font-weight:600;opacity:.8;line-height:1}
.fa-ab-dot{width:6px;height:6px;border-radius:9999px;display:inline-block}
.fa-ab-dot--won{background:#059669}
.fa-ab-dot--partial{background:#D97706}
.fa-ab-dot--loss{background:#DC2626}
.fa-ab-dot--in_progress{background:#EA580C}
.fa-ab-dot--unplayed{background:#CBD5E1}
.fa-ab-list{display:flex;flex-direction:column;gap:6px}
.fa-ab-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:44px;padding:8px 12px;border-radius:12px;border:1px solid #E2E8F0;background:#FFFFFF;color:#0F172A;text-decoration:none;font-variant-numeric:tabular-nums;box-sizing:border-box}
.fa-ab-row:hover{border-color:rgb(var(--fa-accent-rgb,4,120,87));background:rgba(var(--fa-accent-rgb,4,120,87),.08)}
html[data-theme="dark"] .fa-ab-row{background:#1E293B;border-color:rgba(255,255,255,.1);color:#F8FAFC}
html[data-theme="dark"] .fa-ab-row:hover{border-color:rgb(var(--fa-accent-rgb,52,211,153));background:rgba(var(--fa-accent-rgb,52,211,153),.14)}
.fa-ab-row-left{display:flex;align-items:center;gap:10px;min-width:0}
.fa-ab-row-num{font-weight:800;font-size:13px}
.fa-ab-row-date{font-size:12px;color:#475569}
html[data-theme="dark"] .fa-ab-row-date{color:#94A3B8}
.fa-ab-badge{font-size:11px;font-weight:700;padding:3px 8px;border-radius:9999px;text-transform:uppercase;letter-spacing:.03em;white-space:nowrap}
.fa-ab-badge--won{background:#ECFDF5;color:#065F46;border:1px solid #A7F3D0}
.fa-ab-badge--partial{background:#FFFBEB;color:#92400E;border:1px solid #FDE68A}
.fa-ab-badge--loss{background:#FEF2F2;color:#991B1B;border:1px solid #FECACA}
.fa-ab-badge--in_progress{background:#FFF7ED;color:#9A3412;border:1px solid #FED7AA}
.fa-ab-badge--unplayed{background:#F1F5F9;color:#475569;border:1px solid #CBD5E1}
html[data-contrast="high"] .fa-ab-cell--won{background:var(--fa-badge-solved-bg,#fff7ed);border-color:var(--fa-positive-text,#8c2d0b);color:var(--fa-positive-text,#8c2d0b)}
html[data-contrast="high"] .fa-ab-cell--partial{background:rgba(var(--fa-partial-rgb,7,89,133),.14);border-color:var(--fa-partial-text,#075985);color:var(--fa-partial-text,#075985)}
html[data-contrast="high"] .fa-ab-cell--loss{background:rgba(var(--fa-negative-rgb,3,105,161),.14);border-color:var(--fa-negative-text,#075985);color:var(--fa-negative-text,#075985)}
html[data-contrast="high"] .fa-ab-cell--in_progress{background:rgba(var(--fa-in-progress-rgb,7,89,133),.14);border-color:var(--fa-in-progress-text,#075985);color:var(--fa-in-progress-text,#075985)}
html[data-contrast="high"] .fa-ab-cell--selected{border-width:2px;border-color:var(--fa-correct-hex,#fb923c);box-shadow:0 0 0 2px var(--fa-correct-hex,#fb923c)}
html[data-contrast="high"] .fa-ab-dot--won{background:var(--fa-positive-text,#8c2d0b)}
html[data-contrast="high"] .fa-ab-dot--partial{background:var(--fa-partial-text,#075985)}
html[data-contrast="high"] .fa-ab-dot--loss{background:var(--fa-negative-text,#075985)}
html[data-contrast="high"] .fa-ab-dot--in_progress{background:var(--fa-in-progress-text,#075985)}
html[data-contrast="high"] .fa-ab-badge--won{background:var(--fa-badge-solved-bg,#fff7ed);color:var(--fa-badge-solved-text,#9a3412);border-color:var(--fa-badge-solved-border,rgba(194,65,12,.45))}
html[data-contrast="high"] .fa-ab-badge--partial{background:rgba(var(--fa-partial-rgb,7,89,133),.14);color:var(--fa-partial-text,#075985);border-color:var(--fa-partial-text,#075985)}
html[data-contrast="high"] .fa-ab-badge--loss{background:rgba(var(--fa-negative-rgb,3,105,161),.14);color:var(--fa-negative-text,#075985);border-color:var(--fa-negative-text,#075985)}
html[data-contrast="high"] .fa-ab-badge--in_progress{background:rgba(var(--fa-in-progress-rgb,7,89,133),.14);color:var(--fa-in-progress-text,#075985);border-color:var(--fa-in-progress-text,#075985)}
html[data-contrast="high"] .fa-ab-badge--unplayed{background:var(--fa-surface-subtle-bg,rgba(15,23,42,.04));color:var(--fa-text-primary,#0f172a);border-color:var(--fa-border-strong,rgba(15,23,42,.3))}
.fa-ab-note{margin:10px 0 0;font-size:11.5px;line-height:1.35;color:#475569;text-align:center}
html[data-theme="dark"] .fa-ab-note{color:#94A3B8}
.fa-ab-empty{padding:28px 12px;text-align:center;font-size:13px;color:var(--fa-text-muted,#475569)}
.fa-ab-empty--cal{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;margin-bottom:10px;border-radius:12px;border:1px solid #E2E8F0;background:#F8FAFC;text-align:left}
html[data-theme="dark"] .fa-ab-empty--cal{background:#1E293B;border-color:rgba(255,255,255,.14)}
.fa-ab-empty-msg{margin:0;font-size:13px;font-weight:600;color:var(--fa-text-muted,#475569)}
html[data-theme="dark"] .fa-ab-empty-msg{color:#CBD5E1}
.fa-ab-reset-btn{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;padding:0 14px;border:0;border-radius:10px;background:var(--fa-cta-start,#047857);color:var(--fa-cta-text,#ffffff);font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;box-sizing:border-box}
.fa-ab-reset-btn:hover{background:var(--fa-cta-end,#065f46)}
.fa-ab-ftr{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:10px 18px;background:#F8FAFC;border-top:1px solid #E2E8F0;flex-shrink:0}
html[data-theme="dark"] .fa-ab-ftr{background:#0F172A;border-color:rgba(255,255,255,.1)}
.fa-ab-jump{display:flex;align-items:center;gap:8px;flex:1 1 auto;min-width:0}
.fa-ab-jlabel{font-size:13px;font-weight:600;color:#334155;white-space:nowrap}
html[data-theme="dark"] .fa-ab-jlabel{color:#CBD5E1}
.fa-ab-jinput{width:96px;min-width:72px;min-height:44px;padding:6px 10px;border-radius:12px;border:1px solid #CBD5E1;background:#FFFFFF;color:#0F172A;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;box-sizing:border-box}
html[data-theme="dark"] .fa-ab-jinput{background:#1E293B;border-color:rgba(255,255,255,.18);color:#F8FAFC}
.fa-ab-jbtn{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;padding:0 16px;border:0;border-radius:12px;background:var(--fa-cta-start,#047857);color:var(--fa-cta-text,#ffffff);font-size:14px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;box-sizing:border-box}
.fa-ab-jbtn:hover{background:var(--fa-cta-end,#065f46)}
.fa-ab-rbtn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-width:44px;min-height:44px;padding:0 12px;border-radius:12px;border:1px solid rgba(var(--fa-accent-rgb,4,120,87),.35);background:rgba(var(--fa-accent-rgb,4,120,87),.1);color:var(--fa-positive-text,#065f46);font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;box-sizing:border-box}
.fa-ab-rbtn:hover{background:rgba(var(--fa-accent-rgb,4,120,87),.18);border-color:rgb(var(--fa-accent-rgb,4,120,87))}
.fa-ab-rbtn:disabled{opacity:.45;cursor:not-allowed}
html[data-theme="dark"] .fa-ab-rbtn{background:rgba(var(--fa-accent-rgb,52,211,153),.16);border-color:rgba(var(--fa-accent-rgb,52,211,153),.4);color:#A7F3D0}
html[data-theme="dark"] .fa-ab-rbtn:hover{background:rgba(var(--fa-accent-rgb,52,211,153),.26);border-color:rgb(var(--fa-accent-rgb,52,211,153))}
html[data-contrast="high"] .fa-ab-rbtn{background:var(--fa-badge-solved-bg,#fff7ed);border-color:var(--fa-positive-text,#8c2d0b);color:var(--fa-positive-text,#8c2d0b)}
.fa-ab-jerr{width:100%;font-size:11px;font-weight:600;color:var(--fa-error-text,#991b1b);margin:0}
.fa-ab-jerr[hidden]{display:none}
@media (max-width:480px){.fa-ab-hdr,.fa-ab-controls,.fa-ab-body,.fa-ab-ftr{padding-left:12px;padding-right:12px}.fa-ab-hdr{padding-top:10px;padding-bottom:10px}.fa-ab-ftr{padding-top:8px;padding-bottom:8px}.fa-ab-cell{min-height:44px}.fa-ab-title{font-size:20px}.fa-ab-jump{gap:6px}.fa-ab-jinput{width:88px;padding:6px 8px;font-size:13px}.fa-ab-rbtn{width:44px;padding:0}.fa-ab-rbtn [data-ab-random-label]{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}}
@media (max-width:375px){.fa-ab-cal-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch;padding-bottom:2px}.fa-ab-wk,.fa-ab-grid{grid-template-columns:repeat(7,minmax(44px,1fr));min-width:332px}.fa-ab-title{font-size:18px}.fa-ab-jinput{width:82px;padding:6px 6px}.fa-ab-jbtn{padding:0 12px}}
`;

  let archiveState = null;

  function _ensureArchiveStyles() {
    if (typeof document === 'undefined' || !document.head) return;
    if (document.getElementById('fa-archive-browser-styles')) return;
    const st = document.createElement('style');
    st.id = 'fa-archive-browser-styles';
    st.textContent = ARCHIVE_STYLES;
    document.head.appendChild(st);
  }

  function _shiftUtcIso(isoDate, days) {
    if (!ISO_DATE_RE.test(String(isoDate || ''))) return null;
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return dt.toISOString().slice(0, 10);
  }

  function _getArchiveModes() {
    const ui = typeof window !== 'undefined' ? window.FootyUI : null;
    const reg = Array.isArray(ui?.GAMES_REGISTRY) ? ui.GAMES_REGISTRY : [];
    const playable = reg.filter((g) => g && g.id && g.status !== 'coming_soon');
    if (playable.length) return playable;
    return Object.keys(ARCHIVE_MODE_NAMES).map((id) => ({ id, launchDate: '2026-07-27' }));
  }

  function _formatModeIdFallback(modeId) {
    return String(modeId || '')
      .split(/[_\-\s]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  }

  function _getModeDisplayName(modeId, lang) {
    const reg = _getArchiveModes().find((g) => g.id === modeId);
    const i18n = typeof window !== 'undefined' ? window.FootyI18n : null;
    if (reg?.nameKey && i18n) {
      if (typeof i18n.tr === 'function') {
        const translated = i18n.tr(reg.nameKey, '', null, lang);
        if (translated && translated !== reg.nameKey) return translated;
      }
      if (typeof i18n.t === 'function') {
        const translated = i18n.t(reg.nameKey, '');
        if (translated && translated !== reg.nameKey) return translated;
      }
    }
    const entry = ARCHIVE_MODE_NAMES[modeId];
    if (entry) return entry[lang] || entry.en;
    return reg?.defaultName || reg?.name || _formatModeIdFallback(modeId);
  }

  function _getModeBounds(modeObj) {
    const ui = typeof window !== 'undefined' ? window.FootyUI : null;
    let todayNum = 0;
    if (typeof ui?.getGamePuzzleNum === 'function') {
      todayNum = ui.getGamePuzzleNum(modeObj) || ui.getGamePuzzleNum(modeObj.id) || 0;
    }
    if (!(todayNum > 0) && modeObj?.launchDate && ISO_DATE_RE.test(modeObj.launchDate)) {
      const [y, m, d] = modeObj.launchDate.split('-').map(Number);
      const now = new Date();
      const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
      const diff = Math.floor((todayUtc - Date.UTC(y, m - 1, d)) / 864e5);
      todayNum = diff >= 0 ? diff + 1 : 1;
    }
    if (!(todayNum > 0)) todayNum = 1;
    const minArchiveNum = _getMinArchivePuzzleNum(todayNum);
    return { todayNum, minArchiveNum };
  }

  function _getPuzzleReleaseIso(modeObj, puzzleNum) {
    const ui = typeof window !== 'undefined' ? window.FootyUI : null;
    if (typeof ui?.getGamePuzzleDate === 'function') {
      const prevWinDate = typeof window !== 'undefined' ? window.PUZZLE_DATE : undefined;
      try {
        if (typeof window !== 'undefined') window.PUZZLE_DATE = '';
        const d = ui.getGamePuzzleDate(modeObj, puzzleNum);
        if (ISO_DATE_RE.test(String(d || ''))) return d;
      } catch (_) {
      } finally {
        if (typeof window !== 'undefined' && prevWinDate !== undefined) {
          window.PUZZLE_DATE = prevWinDate;
        }
      }
    }
    return _shiftUtcIso(modeObj?.launchDate || '2026-07-27', puzzleNum - 1);
  }

  function _readArchiveStatuses(modeId, minArchiveNum, todayNum) {
    const map = {};
    let completed = 0;
    let storage = null;
    try {
      const StorageCtor = typeof window !== 'undefined' && window.FootyUI?.FootyStorage;
      if (typeof StorageCtor === 'function') {
        storage = new StorageCtor(modeId, { dailyOnly: true });
      }
    } catch (_) {}

    for (let n = minArchiveNum; n <= todayNum; n++) {
      const isToday = n === todayNum;
      const status =
        _readNavTargetStatus(modeId, { puzzleNum: n, isArchive: !isToday, isToday }, storage) ||
        'unplayed';
      map[n] = status;
      if (!isToday && (status === 'won' || status === 'partial' || status === 'loss')) {
        completed += 1;
      }
    }
    return { statuses: map, completed, retainedTotal: Math.max(0, todayNum - minArchiveNum) };
  }

  function _buildArchivePuzzleUrl(modeId, puzzleNum, todayNum, lang) {
    const file = puzzleNum === todayNum ? `${modeId}.html` : `${modeId}_p${puzzleNum}.html`;
    const path = getLoc()?.pathname || '';
    if (/\/(?:es|pt\/)?games\//i.test(path) || /\/games\//i.test(path)) {
      return file;
    }
    if (/^\/(?:(?:es|pt)\/)?(?:index\.html)?$/i.test(path) || !path) {
      return `games/${file}`;
    }
    const prefix = lang === 'es' ? '/es' : lang === 'pt' ? '/pt' : '';
    return `${prefix}/games/${file}`;
  }

  function _formatShortDate(iso, copy) {
    if (!iso || !ISO_DATE_RE.test(iso)) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return `${copy.shortMonths[m - 1] || m} ${d}, ${y}`;
  }

  function _matchesFilter(status, filter) {
    if (filter === 'unplayed') return status === 'unplayed' || status === 'in_progress';
    if (filter === 'solved') return status === 'won';
    return true;
  }

  function _getFootyDialog() {
    const dlg = typeof window !== 'undefined' ? window.FootyUI?.FootyDialog : null;
    return dlg && typeof dlg.open === 'function' && typeof dlg.close === 'function' ? dlg : null;
  }

  function _getFocusable(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    const sel =
      'a[href]:not([tabindex="-1"]):not([aria-disabled="true"]),button:not([disabled]):not([tabindex="-1"]):not([aria-disabled="true"]),input:not([disabled]):not([tabindex="-1"]):not([aria-disabled="true"]),select:not([disabled]):not([tabindex="-1"]):not([aria-disabled="true"]),[tabindex]:not([tabindex="-1"]):not([aria-disabled="true"])';
    return Array.from(root.querySelectorAll(sel)).filter(
      (el) =>
        !el.disabled &&
        !el.hidden &&
        el.getAttribute?.('tabindex') !== '-1' &&
        el.getAttribute?.('aria-disabled') !== 'true'
    );
  }

  function closeArchiveBrowser(opts) {
    if (!archiveState) return;
    const state = archiveState;
    archiveState = null;
    const { backdrop, dialog, onKeydown, onPendingFocusIn, triggerEl } = state;
    if (typeof document !== 'undefined' && onKeydown) {
      document.removeEventListener?.('keydown', onKeydown, true);
      state.onKeydown = null;
    }
    if (dialog && onPendingFocusIn) {
      dialog.removeEventListener?.('focusin', onPendingFocusIn);
      state.onPendingFocusIn = null;
    }
    const footyDialog = _getFootyDialog();
    const closedByDialog = Boolean(footyDialog && dialog && footyDialog.close(dialog, opts));
    if (backdrop) {
      backdrop.classList?.add?.('hidden');
      backdrop.remove?.();
    }
    if (!closedByDialog && opts?.restoreFocus !== false) {
      try {
        if (triggerEl && typeof triggerEl.focus === 'function') triggerEl.focus();
      } catch (_) {}
    }
  }

  function _navigateToArchivePuzzle(modeId, puzzleNum, todayNum, lang, source, surface) {
    const navSurface = surface || 'archive_browser';
    const href = _buildArchivePuzzleUrl(modeId, puzzleNum, todayNum, lang);
    const ui = typeof window !== 'undefined' ? window.FootyUI : null;
    if (puzzleNum === todayNum) {
      ui?.trackEvent?.('daily_return_click', {
        game_id: modeId,
        locale: lang,
        surface: navSurface,
        extraDetails: `surface: ${navSurface}`,
      });
    } else {
      ui?.trackEvent?.('archive_replay_click', {
        game_id: modeId,
        days_ago: Math.max(1, todayNum - puzzleNum),
        puzzle_num: puzzleNum,
        locale: lang,
        entry_source: source || 'direct',
        surface: navSurface,
        extraDetails: `surface: ${navSurface}`,
      });
    }
    closeArchiveBrowser();
    if (typeof window !== 'undefined' && window.location) {
      window.location.href = href;
    }
    return href;
  }

  function _getRandomArchiveCandidates(data) {
    const pastUnplayed = [];
    const pastAll = [];
    for (let n = data.minArchiveNum; n <= data.todayNum; n++) {
      const st = data.statuses[n] || 'unplayed';
      const isUnplayed = st === 'unplayed' || st === 'in_progress';
      if (n < data.todayNum) {
        pastAll.push(n);
        if (isUnplayed) pastUnplayed.push(n);
      }
    }
    if (pastUnplayed.length > 0) {
      return { candidates: pastUnplayed, allPlayed: false };
    }
    const todaySt = data.statuses[data.todayNum] || 'unplayed';
    if (todaySt === 'unplayed' || todaySt === 'in_progress') {
      return { candidates: [data.todayNum], allPlayed: false };
    }
    return {
      candidates: pastAll.length > 0 ? pastAll : [data.todayNum],
      allPlayed: true,
    };
  }

  function openArchiveBrowser(gameId, opts = {}) {
    if (typeof document === 'undefined' || !document.body) return null;
    _ensureArchiveStyles();
    closeArchiveBrowser();

    const modes = _getArchiveModes();
    const initialId =
      (gameId && modes.some((m) => m.id === gameId) && gameId) ||
      (typeof window !== 'undefined' &&
        window.GAME_ID &&
        modes.some((m) => m.id === window.GAME_ID) &&
        window.GAME_ID) ||
      modes[0]?.id ||
      'club_connect';
    const lang = opts.lang && ARCHIVE_COPY[opts.lang] ? opts.lang : _getNavLocale();
    const copy = ARCHIVE_COPY[lang] || ARCHIVE_COPY.en;
    const statusLabels = NAV_STATUS_LABELS[lang] || NAV_STATUS_LABELS.en;
    const triggerEl = opts.triggerEl || document.activeElement || null;

    const backdrop = document.createElement('div');
    backdrop.id = 'fa-archive-backdrop';
    backdrop.setAttribute('role', 'presentation');

    const dialog = document.createElement('div');
    dialog.id = 'fa-archive-dialog';
    dialog.className = 'fa-ab-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'fa-ab-title');
    dialog.setAttribute('aria-describedby', 'fa-ab-retention-note');
    backdrop.appendChild(dialog);

    const normalizedTargetDate =
      typeof opts.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.targetDate)
        ? opts.targetDate
        : null;

    const state = {
      backdrop,
      dialog,
      triggerEl,
      lang,
      source: opts.source || 'direct',
      modeId: initialId,
      filter: opts.filter || 'all',
      view: opts.view === 'list' ? 'list' : 'calendar',
      targetDate: normalizedTargetDate,
      monthYear: null,
      jumpError: '',
      onKeydown: null,
      onPendingFocusIn: null,
    };

    const getModeData = () => {
      const modeObj = modes.find((m) => m.id === state.modeId) || modes[0];
      const { todayNum, minArchiveNum } = _getModeBounds(modeObj);
      const { statuses, completed, retainedTotal } = _readArchiveStatuses(
        modeObj.id,
        minArchiveNum,
        todayNum
      );
      const todayIso =
        _getPuzzleReleaseIso(modeObj, todayNum) || new Date().toISOString().slice(0, 10);
      const minIso = _getPuzzleReleaseIso(modeObj, minArchiveNum) || todayIso;
      const byIso = {};
      for (let n = minArchiveNum; n <= todayNum; n++) {
        const iso = _getPuzzleReleaseIso(modeObj, n);
        if (iso) byIso[iso] = n;
      }
      const [minY, minM] = minIso.split('-').map(Number);
      const [maxY, maxM] = todayIso.split('-').map(Number);
      return {
        modeObj,
        todayNum,
        minArchiveNum,
        statuses,
        completed,
        retainedTotal,
        todayIso,
        minIso,
        byIso,
        minMonthIdx: minY * 12 + (minM - 1),
        maxMonthIdx: maxY * 12 + (maxM - 1),
      };
    };

    const buildBodyMarkup = (data) => {
      if (state.monthYear === null && state.targetDate) {
        const [ty, tm] = state.targetDate.split('-').map(Number);
        if (Number.isFinite(ty) && Number.isFinite(tm) && tm >= 1 && tm <= 12) {
          const targetMonthIdx = ty * 12 + (tm - 1);
          state.monthYear = Math.max(data.minMonthIdx, Math.min(data.maxMonthIdx, targetMonthIdx));
        }
      }
      if (
        state.monthYear === null ||
        state.monthYear < data.minMonthIdx ||
        state.monthYear > data.maxMonthIdx
      ) {
        state.monthYear = data.maxMonthIdx;
      }
      const curY = Math.floor(state.monthYear / 12);
      const curM = state.monthYear % 12;

      let bodyHtml;
      if (state.view === 'calendar') {
        const firstDow = new Date(Date.UTC(curY, curM, 1)).getUTCDay();
        const daysInMonth = new Date(Date.UTC(curY, curM + 1, 0)).getUTCDate();
        const cells = [];
        let matchedCount = 0;
        for (let i = 0; i < firstDow; i++) {
          cells.push('<span class="fa-ab-cell fa-ab-cell--empty" aria-hidden="true"></span>');
        }
        for (let day = 1; day <= daysInMonth; day++) {
          const iso = `${curY}-${String(curM + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const pNum = data.byIso[iso];
          if (pNum) {
            const st = data.statuses[pNum] || 'unplayed';
            const matches = _matchesFilter(st, state.filter);
            if (matches) matchedCount += 1;
            const href = _buildArchivePuzzleUrl(data.modeObj.id, pNum, data.todayNum, lang);
            const isToday = pNum === data.todayNum;
            const isSelected = Boolean(state.targetDate && iso === state.targetDate);
            const aria = `${day} #${pNum} (${_formatShortDate(iso, copy)}) — ${statusLabels[st] || st}`;
            const dimAttrs = matches ? '' : ' tabindex="-1" aria-disabled="true"';
            const selectedAttr = isSelected ? ' data-ab-selected="true"' : '';
            cells.push(
              `<a href="${href}" class="fa-ab-cell fa-ab-cell--${st}${isToday ? ' fa-ab-cell--today' : ''}${isSelected ? ' fa-ab-cell--selected' : ''}${matches ? '' : ' fa-ab-cell--dim'}"${dimAttrs}${selectedAttr} data-ab-pnum="${pNum}" data-ab-status="${st}" aria-label="${aria}"><span class="fa-ab-day">${day}</span> <span class="fa-ab-pnum">#${pNum}</span><span class="fa-ab-dot fa-ab-dot--${st}" aria-hidden="true"></span></a>`
            );
          } else {
            cells.push(
              `<span class="fa-ab-cell fa-ab-cell--disabled" aria-disabled="true" title="${copy.retentionNote(data.minArchiveNum, data.todayNum)}"><span class="fa-ab-day">${day}</span></span>`
            );
          }
        }
        const emptyBanner =
          state.filter !== 'all' && matchedCount === 0
            ? `<div class="fa-ab-empty fa-ab-empty--cal" role="status"><p class="fa-ab-empty-msg">${copy.empty}</p><button type="button" class="fa-ab-reset-btn" data-ab-filter="all">${copy.showAll}</button></div>`
            : '';
        bodyHtml = `
          <div class="fa-ab-mnav">
            <button type="button" class="fa-ab-mbtn" data-ab-month="-1" aria-label="${copy.prevMonth}"${state.monthYear <= data.minMonthIdx ? ' disabled' : ''}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
            </button>
            <span class="fa-ab-mlabel">${copy.months[curM]} ${curY}</span>
            <button type="button" class="fa-ab-mbtn" data-ab-month="1" aria-label="${copy.nextMonth}"${state.monthYear >= data.maxMonthIdx ? ' disabled' : ''}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
            </button>
          </div>
          ${emptyBanner}
          <div class="fa-ab-cal-scroll">
            <div class="fa-ab-wk">${copy.weekdays.map((w) => `<span>${w}</span>`).join('')}</div>
            <div class="fa-ab-grid">${cells.join('')}</div>
          </div>
        `;
      } else {
        const rows = [];
        for (let n = data.todayNum; n >= data.minArchiveNum; n--) {
          const st = data.statuses[n] || 'unplayed';
          if (!_matchesFilter(st, state.filter)) continue;
          const iso = _getPuzzleReleaseIso(modeObjOrFallback(data.modeObj), n);
          const href = _buildArchivePuzzleUrl(data.modeObj.id, n, data.todayNum, lang);
          const dateLabel =
            n === data.todayNum
              ? `${_formatShortDate(iso, copy)} · ${copy.today}`
              : _formatShortDate(iso, copy);
          rows.push(
            `<a href="${href}" class="fa-ab-row" data-ab-pnum="${n}" data-ab-status="${st}"><span class="fa-ab-row-left"><span class="fa-ab-row-num">#${n}</span><span class="fa-ab-row-date">${dateLabel}</span></span><span class="fa-ab-badge fa-ab-badge--${st}">${statusLabels[st] || st}</span></a>`
          );
        }
        bodyHtml = rows.length
          ? `<div class="fa-ab-list">${rows.join('')}</div>`
          : `<div class="fa-ab-empty">${copy.empty}</div>`;
      }

      return `${bodyHtml}<p id="fa-ab-retention-note" class="fa-ab-note">${copy.retentionNote(data.minArchiveNum, data.todayNum)}</p>`;
    };

    const buildShellMarkup = (data, bodyMarkup) => {
      const modeName = _getModeDisplayName(data.modeObj.id, lang);
      const { allPlayed } = _getRandomArchiveCandidates(data);
      const randomLabel = allPlayed ? copy.randomAllPlayed : copy.randomBtn;
      const randomAria = allPlayed ? copy.randomAllPlayed : copy.randomAria;
      const modeOptionsHtml = modes
        .map(
          (m) =>
            `<option value="${m.id}"${m.id === data.modeObj.id ? ' selected' : ''}>${_getModeDisplayName(m.id, lang)}</option>`
        )
        .join('');
      return `
        <div class="fa-ab-hdr">
          <div class="fa-ab-hdr-main">
            <h2 id="fa-ab-title" class="fa-ab-title">${copy.title(modeName)}</h2>
            <div class="fa-ab-sub" data-ab-counter="true">${copy.played(data.completed, data.retainedTotal)}</div>
          </div>
          <button type="button" class="fa-ab-close" data-ab-close="true" aria-label="${copy.close}">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
          </button>
        </div>
        <div class="fa-ab-scroll">
          <div class="fa-ab-controls">
            <select class="fa-ab-select" data-ab-mode="true" aria-label="${copy.modeLabel}">${modeOptionsHtml}</select>
            <div class="fa-ab-strip">
              <div class="fa-ab-pills" role="group" aria-label="Filter">
                <button type="button" class="fa-ab-pill" data-ab-filter="all" aria-pressed="${state.filter === 'all'}">${copy.all}</button>
                <button type="button" class="fa-ab-pill" data-ab-filter="unplayed" aria-pressed="${state.filter === 'unplayed'}">${copy.unplayed}</button>
                <button type="button" class="fa-ab-pill" data-ab-filter="solved" aria-pressed="${state.filter === 'solved'}">${copy.solved}</button>
              </div>
              <div class="fa-ab-views" role="group" aria-label="View">
                <button type="button" class="fa-ab-pill" data-ab-view="calendar" aria-pressed="${state.view === 'calendar'}">${copy.calendar}</button>
                <button type="button" class="fa-ab-pill" data-ab-view="list" aria-pressed="${state.view === 'list'}">${copy.list}</button>
              </div>
            </div>
          </div>
          <div class="fa-ab-body" data-ab-body="true">${bodyMarkup}</div>
        </div>
        <form class="fa-ab-ftr" data-ab-jump-form="true" novalidate>
          <div class="fa-ab-jump">
            <label for="fa-ab-jump-input" class="fa-ab-jlabel">${copy.jumpLabel}</label>
            <input id="fa-ab-jump-input" class="fa-ab-jinput" type="number" inputmode="numeric" min="${data.minArchiveNum}" max="${data.todayNum}" placeholder="${data.minArchiveNum}–${data.todayNum}" />
            <button type="submit" class="fa-ab-jbtn">${copy.jumpBtn}</button>
          </div>
          <button type="button" class="fa-ab-rbtn" data-ab-random="true" data-ab-random-mode="${allPlayed ? 'replay' : 'unplayed'}" title="${randomLabel}" aria-label="${randomAria}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-8.6c.7-1.1 2-1.7 3.3-1.7H22"/><path d="m18 2 4 4-4 4"/><path d="M2 6h1.9c1.5 0 2.9.9 3.6 2.2"/><path d="M22 18h-5.9c-1.3 0-2.6-.7-3.3-1.8l-.5-.8"/><path d="m18 14 4 4-4 4"/></svg>
            <span data-ab-random-label="true">${randomLabel}</span>
          </button>
          <p class="fa-ab-jerr" data-ab-jump-error="true" role="alert"${state.jumpError ? '' : ' hidden'}>${state.jumpError || ''}</p>
        </form>
      `;
    };

    const bindShellControls = () => {
      const modeSel = dialog.querySelector?.('[data-ab-mode]');
      if (modeSel) {
        modeSel.addEventListener?.('change', () => {
          const prevMode = state.modeId;
          state.modeId = modeSel.value;
          state.monthYear = null;
          state.jumpError = '';
          if (state.modeId && state.modeId !== prevMode && typeof window !== 'undefined') {
            window.FootyUI?.trackEvent?.('archive_browser_filter', {
              game_id: state.modeId,
              setting: 'mode',
              value: state.modeId,
            });
          }
          renderBody();
        });
      }
      const jumpForm = dialog.querySelector?.('[data-ab-jump-form]');
      if (jumpForm) {
        jumpForm.addEventListener?.('submit', (ev) => {
          ev?.preventDefault?.();
          const data = getModeData();
          const input = dialog.querySelector?.('#fa-ab-jump-input');
          const raw = String(input?.value || '').trim();
          const val = parseInt(raw, 10);
          if (!Number.isFinite(val) || val < data.minArchiveNum || val > data.todayNum) {
            const reason = !raw
              ? 'empty'
              : !Number.isFinite(val)
                ? 'not_a_number'
                : val < data.minArchiveNum
                  ? 'below_min'
                  : 'above_max';
            if (typeof window !== 'undefined') {
              window.FootyUI?.trackEvent?.('archive_browser_jump_error', {
                game_id: data.modeObj.id,
                reason,
              });
            }
            state.jumpError = copy.jumpError(data.minArchiveNum, data.todayNum);
            renderBody();
            dialog.querySelector?.('#fa-ab-jump-input')?.focus?.();
            return;
          }
          _navigateToArchivePuzzle(data.modeObj.id, val, data.todayNum, lang, state.source);
        });
      }
    };

    const mountShell = () => {
      const data = getModeData();
      const bodyMarkup = buildBodyMarkup(data);
      dialog.innerHTML = buildShellMarkup(data, bodyMarkup);
      bindShellControls();
    };

    const renderBody = () => {
      const data = getModeData();
      const bodyMarkup = buildBodyMarkup(data);
      const bodyEl = dialog.querySelector?.('.fa-ab-body');
      if (!bodyEl) {
        dialog.innerHTML = buildShellMarkup(data, bodyMarkup);
        bindShellControls();
        return;
      }

      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      const activeMonthBtn =
        activeEl && bodyEl.contains?.(activeEl)
          ? activeEl.closest?.('[data-ab-month]') ||
            (activeEl.getAttribute?.('data-ab-month') ? activeEl : null)
          : null;
      const activeMonthDelta = activeMonthBtn ? activeMonthBtn.getAttribute('data-ab-month') : null;
      const activeBodyFilterBtn =
        activeEl && bodyEl.contains?.(activeEl)
          ? activeEl.closest?.('[data-ab-filter]') ||
            (activeEl.getAttribute?.('data-ab-filter') ? activeEl : null)
          : null;
      const activeBodyFilterVal = activeBodyFilterBtn
        ? activeBodyFilterBtn.getAttribute('data-ab-filter')
        : null;

      const modeName = _getModeDisplayName(data.modeObj.id, lang);
      const titleEl = dialog.querySelector?.('#fa-ab-title');
      if (titleEl) titleEl.textContent = copy.title(modeName);
      const counterEl = dialog.querySelector?.('[data-ab-counter]');
      if (counterEl) counterEl.textContent = copy.played(data.completed, data.retainedTotal);
      const modeSel = dialog.querySelector?.('[data-ab-mode]');
      if (modeSel && modeSel.value !== data.modeObj.id) modeSel.value = data.modeObj.id;

      Array.from(dialog.querySelectorAll?.('[data-ab-filter]') || []).forEach((btn) => {
        btn.setAttribute?.(
          'aria-pressed',
          String(btn.getAttribute?.('data-ab-filter') === state.filter)
        );
      });
      Array.from(dialog.querySelectorAll?.('[data-ab-view]') || []).forEach((btn) => {
        btn.setAttribute?.(
          'aria-pressed',
          String(btn.getAttribute?.('data-ab-view') === state.view)
        );
      });

      const jumpInput = dialog.querySelector?.('#fa-ab-jump-input');
      if (jumpInput) {
        jumpInput.setAttribute?.('min', String(data.minArchiveNum));
        jumpInput.setAttribute?.('max', String(data.todayNum));
        jumpInput.setAttribute?.('placeholder', `${data.minArchiveNum}–${data.todayNum}`);
      }
      const jumpErrEl = dialog.querySelector?.('[data-ab-jump-error]');
      if (jumpErrEl) {
        jumpErrEl.textContent = state.jumpError || '';
        jumpErrEl.hidden = !state.jumpError;
      }
      const randomBtnEl = dialog.querySelector?.('[data-ab-random]');
      if (randomBtnEl) {
        const { allPlayed } = _getRandomArchiveCandidates(data);
        const randomLabel = allPlayed ? copy.randomAllPlayed : copy.randomBtn;
        const randomAria = allPlayed ? copy.randomAllPlayed : copy.randomAria;
        randomBtnEl.setAttribute?.('data-ab-random-mode', allPlayed ? 'replay' : 'unplayed');
        randomBtnEl.setAttribute?.('title', randomLabel);
        randomBtnEl.setAttribute?.('aria-label', randomAria);
        const randomLabelEl = randomBtnEl.querySelector?.('[data-ab-random-label]');
        if (randomLabelEl) randomLabelEl.textContent = randomLabel;
      }

      bodyEl.innerHTML = bodyMarkup;

      if (activeMonthDelta) {
        const sameBtn = bodyEl.querySelector?.(`[data-ab-month="${activeMonthDelta}"]`);
        const oppDelta = activeMonthDelta === '-1' ? '1' : '-1';
        const oppBtn = bodyEl.querySelector?.(`[data-ab-month="${oppDelta}"]`);
        const target =
          (sameBtn && !sameBtn.disabled && sameBtn) ||
          (oppBtn && !oppBtn.disabled && oppBtn) ||
          dialog.querySelector?.('[data-ab-close]') ||
          dialog;
        try {
          target?.focus?.();
        } catch (_) {}
      } else if (activeBodyFilterVal) {
        const target =
          dialog.querySelector?.(`.fa-ab-pills [data-ab-filter="${activeBodyFilterVal}"]`) ||
          dialog.querySelector?.(`[data-ab-filter="${activeBodyFilterVal}"]`) ||
          dialog.querySelector?.('[data-ab-close]') ||
          dialog;
        try {
          target?.focus?.();
        } catch (_) {}
      }
    };

    const modeObjOrFallback = (m) => m || { id: state.modeId, launchDate: '2026-07-27' };

    dialog.addEventListener?.('click', (ev) => {
      const target = ev?.target;
      const closeBtn = target?.closest?.('[data-ab-close]');
      if (closeBtn) {
        closeArchiveBrowser();
        return;
      }
      const filterBtn = target?.closest?.('[data-ab-filter]');
      if (filterBtn) {
        const nextFilter = filterBtn.getAttribute('data-ab-filter') || 'all';
        const changed = nextFilter !== state.filter;
        state.filter = nextFilter;
        if (changed && typeof window !== 'undefined') {
          window.FootyUI?.trackEvent?.('archive_browser_filter', {
            game_id: state.modeId,
            setting: 'status',
            value: state.filter,
          });
        }
        renderBody();
        return;
      }
      const viewBtn = target?.closest?.('[data-ab-view]');
      if (viewBtn) {
        const nextView = viewBtn.getAttribute('data-ab-view') || 'calendar';
        const changed = nextView !== state.view;
        state.view = nextView;
        if (changed && typeof window !== 'undefined') {
          window.FootyUI?.trackEvent?.('archive_browser_filter', {
            game_id: state.modeId,
            setting: 'view',
            value: state.view,
          });
        }
        renderBody();
        return;
      }
      const monthBtn = target?.closest?.('[data-ab-month]');
      if (monthBtn && !monthBtn.disabled) {
        const delta = parseInt(monthBtn.getAttribute('data-ab-month'), 10) || 0;
        const data = getModeData();
        const curMonthYear = state.monthYear ?? data.maxMonthIdx;
        const nextMonthYear = Math.max(
          data.minMonthIdx,
          Math.min(data.maxMonthIdx, curMonthYear + delta)
        );
        if (nextMonthYear === curMonthYear) return;
        state.monthYear = nextMonthYear;
        if (typeof window !== 'undefined') {
          const ym = `${Math.floor(nextMonthYear / 12)}-${String((nextMonthYear % 12) + 1).padStart(2, '0')}`;
          window.FootyUI?.trackEvent?.('archive_browser_filter', {
            game_id: state.modeId,
            setting: 'month',
            value: ym,
          });
        }
        renderBody();
        return;
      }
      const randomBtn = target?.closest?.('[data-ab-random]');
      if (randomBtn && !randomBtn.disabled) {
        ev?.preventDefault?.();
        const data = getModeData();
        const { candidates } = _getRandomArchiveCandidates(data);
        if (candidates.length > 0) {
          const picked = candidates[Math.floor(Math.random() * candidates.length)];
          _navigateToArchivePuzzle(
            data.modeObj.id,
            picked,
            data.todayNum,
            lang,
            state.source,
            'archive_browser_random'
          );
        }
        return;
      }
      const puzzleLink = target?.closest?.('a[data-ab-pnum]');
      if (puzzleLink) {
        if (
          puzzleLink.getAttribute?.('aria-disabled') === 'true' ||
          puzzleLink.classList?.contains?.('fa-ab-cell--dim')
        ) {
          ev?.preventDefault?.();
          return;
        }
        if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
          const pNum = parseInt(puzzleLink.getAttribute('data-ab-pnum'), 10);
          const data = getModeData();
          if (Number.isFinite(pNum) && pNum >= data.minArchiveNum && pNum <= data.todayNum) {
            ev?.preventDefault?.();
            _navigateToArchivePuzzle(data.modeObj.id, pNum, data.todayNum, lang, state.source);
          }
        }
      }
    });

    const isDimmedPuzzleLink = (target) => {
      const puzzleLink = target?.closest?.('a[data-ab-pnum]');
      return Boolean(
        puzzleLink &&
        (puzzleLink.getAttribute?.('aria-disabled') === 'true' ||
          puzzleLink.classList?.contains?.('fa-ab-cell--dim'))
      );
    };

    dialog.addEventListener?.('keydown', (ev) => {
      if (
        (ev?.key === 'Enter' || ev?.key === ' ' || ev?.key === 'Spacebar') &&
        isDimmedPuzzleLink(ev?.target)
      ) {
        ev?.preventDefault?.();
        ev?.stopPropagation?.();
      }
    });

    backdrop.addEventListener?.('click', (ev) => {
      if (ev?.target === backdrop) closeArchiveBrowser();
    });

    const focusInitialTarget = () => {
      const closeFocusTarget = dialog.querySelector?.('[data-ab-close]') || dialog;
      try {
        closeFocusTarget.focus?.();
      } catch (_) {}
    };

    const bindFallbackKeydown = () => {
      if (state.onKeydown) return;
      state.onKeydown = (ev) => {
        if (!archiveState || archiveState !== state) return;
        if (
          (ev?.key === 'Enter' || ev?.key === ' ' || ev?.key === 'Spacebar') &&
          isDimmedPuzzleLink(ev?.target)
        ) {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          return;
        }
        if (ev?.key === 'Escape') {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          closeArchiveBrowser();
          return;
        }
        if (ev?.key === 'Tab') {
          const focusable = _getFocusable(dialog);
          if (!focusable.length) return;
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          const active = document.activeElement;
          if (ev.shiftKey && (active === first || !dialog.contains?.(active))) {
            ev.preventDefault?.();
            last.focus?.();
          } else if (!ev.shiftKey && active === last) {
            ev.preventDefault?.();
            first.focus?.();
          }
        }
      };
      document.addEventListener?.('keydown', state.onKeydown, true);
      focusInitialTarget();
    };

    archiveState = state;
    mountShell();
    document.body.appendChild(backdrop);

    const footyDialog = _getFootyDialog();
    if (footyDialog) {
      const openOpts = {
        triggerEl,
        initialFocus: '[data-ab-close]',
        labelledBy: 'fa-ab-title',
        onRequestClose: () => closeArchiveBrowser(),
      };
      const openRes = footyDialog.open(dialog, openOpts);
      if (openRes && typeof openRes.then === 'function') {
        bindFallbackKeydown();
        state.onPendingFocusIn = (ev) => {
          if (ev?.target && ev.target !== dialog && dialog.contains?.(ev.target)) {
            openOpts.initialFocus = ev.target;
          }
        };
        dialog.addEventListener?.('focusin', state.onPendingFocusIn);
        openRes.then(
          (entry) => {
            if (state.onPendingFocusIn) {
              dialog.removeEventListener?.('focusin', state.onPendingFocusIn);
              state.onPendingFocusIn = null;
            }
            if (archiveState !== state || dialog.isConnected === false || !backdrop.parentNode) {
              if (state.onKeydown) {
                document.removeEventListener?.('keydown', state.onKeydown, true);
                state.onKeydown = null;
              }
              _getFootyDialog()?.close(dialog, { restoreFocus: false });
              return;
            }
            if (entry && state.onKeydown) {
              document.removeEventListener?.('keydown', state.onKeydown, true);
              state.onKeydown = null;
            }
          },
          () => {
            if (state.onPendingFocusIn) {
              dialog.removeEventListener?.('focusin', state.onPendingFocusIn);
              state.onPendingFocusIn = null;
            }
          }
        );
      } else if (!openRes) {
        bindFallbackKeydown();
      }
    } else {
      bindFallbackKeydown();
    }

    if (typeof window !== 'undefined') {
      window.FootyUI?.trackEvent?.('archive_browser_open', {
        game_id: state.modeId,
        entry_source: state.source,
        locale: lang,
      });
    }

    return {
      close: closeArchiveBrowser,
      element: dialog,
      backdrop,
    };
  }

  if (typeof window !== 'undefined') {
    window.FootyUI = window.FootyUI || {};
    window.FootyUI.initDayNavigation = initDayNavigation;
    window.FootyUI.parsePermalinkRoute = parsePermalinkRoute;
    window.FootyUI.resolvePuzzleJsonUrl = resolvePuzzleJsonUrl;
    window.FootyUI.renderPermalinkRecovery = renderPermalinkRecovery;
    window.FootyUI.renderCustomPuzzleRecovery = renderCustomPuzzleRecovery;
    window.FootyUI.bootGamePermalink = bootGamePermalink;
    window.FootyUI.hasPendingLeagueParam = hasPendingLeagueParam;
    window.FootyUI.openArchiveBrowser = openArchiveBrowser;
    window.FootyUI.closeArchiveBrowser = closeArchiveBrowser;
    if (!window.FootyLeagueMode && hasPendingLeagueParam()) {
      loadLeagueModeScript().catch(() => {});
    }
  }
})();
