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
    const match = path.match(/\/(?:[a-z]{2}\/)?games\/([a-zA-Z0-9_-]+)_p(\d+)\.html$/i);
    if (!match) return null;
    const puzzleNum = parseInt(match[2], 10);
    return Number.isFinite(puzzleNum) ? { gameId: match[1], puzzleNum } : null;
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
      if (typeof document.title === 'string' && document.title) {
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
    const title = isOffline
      ? pick(
          `Puzzle #${puzzleNum} isn't available offline`,
          `El Puzzle #${puzzleNum} no está disponible sin conexión`,
          `O Desafio #${puzzleNum} não está disponível offline`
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
          : pick(
              `Puzzle #${puzzleNum} could not be found`,
              `No se encontró el Puzzle #${puzzleNum}`,
              `O Desafio #${puzzleNum} não foi encontrado`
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
    const badgeTxt = isOffline
      ? pick(
          `PUZZLE #${puzzleNum} — OFFLINE`,
          `PUZZLE #${puzzleNum} — SIN CONEXIÓN`,
          `DESAFIO #${puzzleNum} — OFFLINE`
        )
      : isArchived
        ? pick(
            `PUZZLE #${puzzleNum} — ARCHIVED`,
            `PUZZLE #${puzzleNum} — ARCHIVADO`,
            `DESAFIO #${puzzleNum} — ARQUIVADO`
          )
        : pick(
            `PUZZLE #${puzzleNum} — UNAVAILABLE`,
            `PUZZLE #${puzzleNum} — NO DISPONIBLE`,
            `DESAFIO #${puzzleNum} — INDISPONÍVEL`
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
    if (gameId === 'club_connect') return 5;
    if (gameId === 'played_with') return 5;
    if (gameId === 'passport_fc') return 6;
    if (gameId === 'player_chain') return 8;
    if (gameId === 'this_and_that') return 12;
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
        'w-full max-w-2xl mx-auto mb-3 px-4 py-3 rounded-2xl border border-accent/35 bg-surface shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-left';

      const left = document.createElement('div');
      left.className = 'min-w-0 space-y-0.5';

      const pillRow = document.createElement('div');
      pillRow.className = 'flex items-center gap-2 flex-wrap';
      const pill = document.createElement('span');
      pill.className =
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent/15 text-accent font-mono text-[10px] font-bold uppercase tracking-widest';
      pill.textContent = badgeLabel;
      pillRow.appendChild(pill);

      const isolatedSpan = document.createElement('span');
      isolatedSpan.className = 'text-[11px] font-mono text-on-surface-variant';
      isolatedSpan.textContent = isolatedHint;
      pillRow.appendChild(isolatedSpan);
      left.appendChild(pillRow);

      const creatorLine = document.createElement('p');
      creatorLine.id = 'fa-custom-puzzle-creator';
      creatorLine.className = 'text-sm font-bold text-on-background truncate';
      creatorLine.textContent = meta.creatorName ? `${byPrefix} ${meta.creatorName}` : anonLabel;
      left.appendChild(creatorLine);

      if (meta.note) {
        const noteLine = document.createElement('p');
        noteLine.id = 'fa-custom-puzzle-note';
        noteLine.className = 'text-xs text-on-surface-variant leading-snug';
        noteLine.textContent = meta.note;
        left.appendChild(noteLine);
      }

      const ctaLink = document.createElement('a');
      ctaLink.href = studioHref;
      ctaLink.id = 'fa-custom-banner-create-link';
      ctaLink.className =
        'inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl border border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 font-mono text-xs font-bold uppercase tracking-wider transition-colors shrink-0';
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
    if (!route || (gameId && route.gameId !== gameId)) {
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

    const requestedNum = route.puzzleNum;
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
          (embeddedDayOffset === 0 ? embeddedPuzzleNum : 0);

    const minArchiveNum = _getMinArchivePuzzleNum(liveTodayNum);

    const fail = (reason) => {
      setPermalinkHead(requestedNum);
      renderPermalinkRecovery({
        gameId,
        puzzleNum: requestedNum,
        todayPuzzleNum: liveTodayNum,
        minArchiveNum,
        maxBackDays,
        reason,
      });
      return null;
    };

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
      const isSameDay = liveTodayNum > 0 ? requestedNum === liveTodayNum : !embeddedIsBackInTime;
      const offset = liveTodayNum > 0 ? Math.max(0, liveTodayNum - requestedNum) : 0;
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
        const isSameDay = liveTodayNum > 0 && requestedNum === liveTodayNum;
        const offset = liveTodayNum > 0 ? Math.max(0, liveTodayNum - requestedNum) : 1;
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
    return { backHref, frontHref, mode, backStatus, frontStatus };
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
    if (!window.FootyLeagueMode && hasPendingLeagueParam()) {
      loadLeagueModeScript().catch(() => {});
    }
  }
})();
