// Delegated click/toggle CTA, spoiler, marketing, archive-nav, and language-switch analytics
import { runtimeState } from './state.js';
import { getSupportedLocales, isSupportedLocale } from './core.js';
import { GAMES_REGISTRY } from './registry.js';
import {
  csv,
  isAnalyticsFn,
  isAStr,
  isAObj,
  attr,
  stripQH,
  safeTry,
  D,
  W,
  trimLow,
  dataAttr,
  ROUTE_PREFIXES,
  classifyNonGameRoute,
  getPathname,
  pathSeg2,
  resolveArchiveDateSlug,
  LEAGUE_PATH_RE,
  ES_SLUGS,
  isKnownGameId,
  normalizeLeagueId,
  getActiveGameMetadata,
  getActiveLocale,
  isInteractiveControlDisabled,
  trackEvent,
} from './analytics.js';

const DAY_RE = /_d(\d+)\.html$/i;

function resolveHeaderArchiveDaysAgo(direction, href) {
  const h = stripQH(href);
  const m = h.match(DAY_RE);
  if (m) return +m[1];
  if (direction === 'next' && /(?:^|\/)[\w-]+\.html$/i.test(h) && !/_(?:d|p)\d+\.html$/i.test(h)) {
    return 0;
  }
  const d = getPathname().match(DAY_RE);
  const o = +W()?.DAY_OFFSET;
  const cur = d ? +d[1] : Number.isFinite(o) && o >= 0 ? o : 0;
  return direction === 'prev' ? cur + 1 : Math.max(0, cur - 1);
}

function trackHeaderArchiveNavClick(navControl, gId, href) {
  const dir = /back|prev/.test(navControl.id) ? 'prev' : 'next';
  const daysAgo = resolveHeaderArchiveDaysAgo(dir, href);
  if (daysAgo <= 0) return;
  trackEvent('archive_replay_click', {
    game_id: gId,
    days_ago: daysAgo,
    extraDetails: `surface: header_nav | direction: ${dir}`,
  });
}

const ES_MODE_SLUGS = csv(
  'top-fichajes,destino-de-fichaje,maximos-goleadores,conexion-de-clubes,cadena-de-jugadores,jugo-con,pasaporte-fc,esto-y-aquello,cualquiera-menos,once-inicial,companeros,mas-o-menos'
);
const PT_MODE_SLUGS = csv(
  'top-transferencias,destino-da-transferencia,artilheiros,conexao-de-clubes,cadeia-de-jogadores,jogou-com,passaporte-fc,isso-e-aquilo,qualquer-um-menos,escalacao,companheiros,mais-ou-menos'
);

const resolveLeagueModeSlug = (s) => {
  const esIdx = ES_MODE_SLUGS.indexOf(s);
  const idx = esIdx < 0 ? PT_MODE_SLUGS.indexOf(s) : esIdx;
  const m = GAMES_REGISTRY[idx]?.id || s.replace(/-/g, '_');
  return isKnownGameId(m) ? m : '';
};

let hasBoundDelegatedAnalyticsTracking = false;

function resolveLanguageSwitchTargetLocale(linkEl) {
  const code = (v) => (isSupportedLocale(v) ? trimLow(v).slice(0, 2) : '');
  const rawHref = getControlTargetHref(linkEl);
  const hrefPath = rawHref
    ? stripQH(rawHref)
        .replace(/^https?:\/\/[^/]+/i, '')
        .replace(/^(?:\.\.\/)+/, '/') || '/'
    : '';
  const pLoc = code(hrefPath.match(/^\/([a-z]{2})(?:\/|$)/i)?.[1]);
  return (
    code(dataAttr(linkEl, 'target-lang') || attr(linkEl, 'hreflang') || attr(linkEl, 'lang')) ||
    code((attr(linkEl, 'onclick') || '').match(/setLang\(\s*['"]([^'"]+)['"]\s*\)/i)?.[1]) ||
    (pLoc && pLoc !== 'en' ? pLoc : '') ||
    code(linkEl.textContent) ||
    (hrefPath[0] === '/' ? 'en' : '') ||
    getSupportedLocales().find((c) => c !== getActiveLocale()) ||
    'en'
  );
}

const OVERFLOW_ID = 'fa-header-overflow-menu';
const hasParentId = (el, id) => findAncestor(el, (p) => p.id === id);

export function handleLanguageSwitcherClick(linkEl, event) {
  if (!linkEl || linkEl._faSkipLangSwitchTrack || event?.__faLangSwitchTracked) return;
  if (isAObj(event)) event.__faLangSwitchTracked = true;
  const sourceLocale = getActiveLocale();
  const targetLocale = resolveLanguageSwitchTargetLocale(linkEl);
  const meta = getActiveGameMetadata();
  trackEvent('language_switch_click', {
    gameId: meta.gameId,
    locale: sourceLocale,
    source_locale: sourceLocale,
    target_locale: targetLocale,
    entry_source: hasParentId(linkEl, OVERFLOW_ID) ? 'mobile_overflow_menu' : undefined,
    extraDetails: `from: ${sourceLocale} | to: ${targetLocale}`,
  });
}

const HEADER_NAV_IDS = csv('nav-back,nav-front,prev-puzzle,next-puzzle').map((s) => `${s}-btn`);
const HEADER_ARCHIVE_NAV_SELECTOR = HEADER_NAV_IDS.map((s) => `#${s}`).join(',');

function hasCssClass(el, token) {
  if (el.classList?.contains) return el.classList.contains(token);
  return isAStr(el.className) && el.className.trim().split(/\s+/).includes(token);
}

function getControlTargetHref(el) {
  if (!el) return '';
  const raw =
    tagOf(el) === 'A'
      ? (attr(el, 'href') ?? el.href)
      : (attr(el, 'data-href') ?? el.dataset?.href ?? attr(el, 'href'));
  return String(raw ?? '').trim();
}

function isHeaderArchiveControlInactive(el) {
  if (
    isInteractiveControlDisabled(el) ||
    el.hidden ||
    el.hasAttribute?.('hidden') ||
    hasCssClass(el, 'hidden') ||
    hasCssClass(el, 'pointer-events-none')
  )
    return true;
  const h = tagOf(el) === 'A' ? getControlTargetHref(el) : 'x';
  return !h || h === '#' || /^javascript:/i.test(h);
}

const findClosestControl = (target, selector) =>
  isAnalyticsFn(target.closest)
    ? target.closest(selector)
    : findAncestor(target, (node) => {
        const tag = tagOf(node);
        if (selector === '[data-copy-target]') return !!dataAttr(node, 'copy-target');
        if (selector === HEADER_ARCHIVE_NAV_SELECTOR)
          return (tag === 'A' || tag === 'BUTTON') && HEADER_NAV_IDS.includes(node.id);
        return (
          tag === 'A' &&
          (selector === 'a[href]'
            ? (attr(node, 'href') ?? node.href)
            : hasParentId(node.parentElement || node.parentNode, selector.slice(1, -2)))
        );
      });

const SOCIAL_HOST_RE =
  /(?:^|\.)(?:(instagram\.com|instagr\.am)|(tiktok\.com)|(youtube\.com|youtu\.be))$/;
const GAME_HREF_RE = /(?:^|\/)games\/([\w-]+)\.html$/i;
const ARCHIVE_HREF_RE = /(?:^|\/)games\/([\w-]+)_(d|p)(\d+)\.html$/i;
const isLobbyHref = (href) => {
  if (href === '/') return true;
  const m = href.match(/^\/([a-z]{2})\/?$/i);
  return !!(m && m[1].toLowerCase() !== 'en' && isSupportedLocale(m[1]));
};
const PLAY_OPEN_CHALLENGE_HREF_RE =
  /(?:^|\/)(?:jogar\/desafio-online|jugar\/reto-online|play\/online-challenge)(?:\/(?:index\.html)?)?$/i;
const BREADCRUMB_ARIA_RE = /^(?:navegação(?:\s+estrutural)?)$|breadcrumb|ruta|trilha|caminho/i;
const CONTENT_CTA_ROUTES = new Set([...ROUTE_PREFIXES, 'marketing', '404']);
const tagOf = (el) => String(el?.tagName || '').toUpperCase();
const getAnswersSurface = () =>
  `answers_${resolveArchiveDateSlug(getPathname()) ? 'archive' : 'hub'}`;
const matchDailyGame = (h) => {
  const m = stripQH(h).match(GAME_HREF_RE);
  return m && !/_(?:d|p)\d+$/i.test(m[1]) ? m[1] : '';
};

function findAncestor(el, pred) {
  for (let n = el, g = 0; n && g < 16; n = n.parentElement || n.parentNode, g++) {
    if (pred(n)) return n;
  }
  return null;
}

const resolveSocialPlatform = (href) =>
  /^https?:\/\//i.test(href)
    ? safeTry(() => {
        const m = trimLow(new URL(href).hostname).match(SOCIAL_HOST_RE);
        return m ? (m[1] ? 'instagram' : m[2] ? 'tiktok' : 'youtube') : '';
      }, '')
    : '';

export function initDelegatedAnalyticsTracking() {
  if (hasBoundDelegatedAnalyticsTracking) return;
  const doc = D();
  const delegateRoot = doc?.body?.addEventListener ? doc.body : doc?.addEventListener ? doc : null;
  if (!delegateRoot) return;
  hasBoundDelegatedAnalyticsTracking = true;

  const trackFrom = (ev, from_game, target, surface, rest) =>
    trackEvent(ev, { from_game, target, extraDetails: `surface: ${surface}`, ...rest });

  delegateRoot.addEventListener(
    'click',
    (event) => {
      const target = event?.target;
      if (!target) return;

      const langLink =
        findClosestControl(target, '#lang-switcher a') ||
        findClosestControl(target, `#${OVERFLOW_ID} a`);
      if (langLink) return handleLanguageSwitcherClick(langLink, event);

      const meta = getActiveGameMetadata();
      const gId = meta.gameId;
      const trackCta = (t, s, r) => trackFrom('content_cta_click', gId, t, s, r);
      const mkt = 'marketing_press_kit';
      const anchor = findClosestControl(target, 'a[href]');
      if (anchor) {
        if (hasCssClass(anchor, 'fa-suggestion-card') || anchor.matches?.('.fa-suggestion-card')) {
          return;
        }
        const href = getControlTargetHref(anchor);
        const cleanHref = stripQH(href);
        const social = resolveSocialPlatform(href);
        if (social) {
          return trackFrom('outbound_social_click', gId, social, `${gId} | platform: ${social}`, {
            method: 'outbound_social',
          });
        }

        if (
          gId === 'lobby' &&
          findAncestor(
            anchor,
            (n) =>
              /^explor[ae]-(?:l(?:eagues|igas)|ent(?:ities|idades))$/.test(n.id) ||
              /^pt-(?:latam|lusophone)-heading$/i.test(attr(n, 'aria-labelledby') || '')
          )
        ) {
          const pn = '/' + cleanHref.replace(/^(?:https?:\/\/[^/]+)?\/+/i, '');
          const rt = classifyNonGameRoute(pn);
          const seg2 = pathSeg2(pn);
          const lg = rt === 'leagues' ? normalizeLeagueId(seg2) : '';
          const exploreTarget =
            lg ||
            ((rt === 'guides' || rt === 'clubs' || rt === 'nations') && (ES_SLUGS[seg2] || seg2)) ||
            (ROUTE_PREFIXES.slice(2).includes(rt) ? rt : '');
          if (exploreTarget) {
            return trackCta(exploreTarget, 'lobby_explore', {
              method: 'lobby_explore_grid',
              league_id: lg || undefined,
            });
          }
        }

        if (gId === 'answers') {
          const surface = getAnswersSurface();
          const m = cleanHref.match(ARCHIVE_HREF_RE);
          if (m) {
            return trackEvent('archive_replay_click', {
              game_id: m[1],
              extraDetails: `surface: ${surface}`,
              [m[2].toLowerCase() === 'd' ? 'days_ago' : 'puzzleNum']: +m[3],
            });
          }
          const archiveTarget = resolveArchiveDateSlug(href);
          if (archiveTarget) {
            return trackCta(archiveTarget, surface, { method: 'archive_date_nav' });
          }
        }

        if (gId === 'leagues') {
          const gm = cleanHref.match(GAME_HREF_RE);
          const qm = gm && href.split('#')[0].match(/[?&]league=([a-z0-9-]+)/i);
          const cm = !qm && cleanHref.match(LEAGUE_PATH_RE);
          if (qm || cm?.[2]) {
            const ag = !qm && dataAttr(anchor, 'game-id');
            const toGame = qm
              ? gm[1]
              : isKnownGameId(ag)
                ? ag
                : resolveLeagueModeSlug(cm[2].toLowerCase());
            const lg =
              (qm
                ? normalizeLeagueId(qm[1])
                : normalizeLeagueId(dataAttr(anchor, 'league-slug')) || normalizeLeagueId(cm[1])) ||
              meta.league_id;
            if (toGame && lg) {
              return trackFrom(
                'league_hub_game_click',
                gId,
                undefined,
                `league_hub | league: ${lg}`,
                {
                  to_game: toGame,
                  league_id: lg,
                  useBeacon: true,
                }
              );
            }
          }
        }

        if (gId === 'marketing') {
          if (anchor.hasAttribute?.('download') || attr(anchor, 'download') != null) {
            const asset = cleanHref.split('/').pop();
            if (asset) {
              return trackFrom('press_kit_download', gId, asset, `${mkt} | asset: ${asset}`, {
                method: 'download',
              });
            }
          }
          if (/^mailto:press@playmaker\.best/i.test(cleanHref)) {
            return trackFrom('press_contact_click', gId, 'press_email', `${mkt} | contact: email`, {
              method: 'mailto',
              useBeacon: true,
            });
          }
          if (PLAY_OPEN_CHALLENGE_HREF_RE.test(cleanHref)) {
            const hero = 'marketing_hero_cta';
            return trackCta('open_challenge', hero, { to_game: 'play', method: hero });
          }
        }

        if (CONTENT_CTA_ROUTES.has(gId)) {
          const isBc = !!findAncestor(
            anchor,
            (n) =>
              tagOf(n) === 'NAV' &&
              (dataAttr(n, 'breadcrumb') === 'true' ||
                BREADCRUMB_ARIA_RE.test((attr(n, 'aria-label') || '').trim()))
          );
          const inMain = !isBc && !!findAncestor(anchor, (n) => tagOf(n) === 'MAIN');
          const daily = matchDailyGame(cleanHref);
          const cm = !daily && !isBc && cleanHref.match(LEAGUE_PATH_RE);
          const lgId = cm ? normalizeLeagueId(cm[1]) : '';
          const lgGame = lgId && cm[2] ? resolveLeagueModeSlug(cm[2].toLowerCase()) : '';
          const isLgHub = !!(lgId && !cm[2] && inMain);
          const toGame =
            daily ||
            lgGame ||
            (isLgHub ? 'leagues' : inMain && isLobbyHref(cleanHref) ? 'lobby' : '');
          if (toGame) {
            const ctaTag = isLgHub ? 'league_hub' : toGame === 'lobby' ? 'lobby_hero' : '';
            return trackCta(
              isLgHub ? lgId : toGame,
              `${gId}_cta${ctaTag ? ` | cta: ${ctaTag}` : ''}`,
              {
                to_game: toGame,
                league_id: lgGame || isLgHub ? lgId : undefined,
              }
            );
          }
        }
      }

      if (gId === 'marketing') {
        const copyBtn = findClosestControl(target, '[data-copy-target]');
        if (copyBtn && !isInteractiveControlDisabled(copyBtn)) {
          const copyTarget = dataAttr(copyBtn, 'copy-target');
          if (copyTarget) {
            return trackFrom(
              'press_snippet_copy',
              gId,
              copyTarget,
              `${mkt} | snippet: ${copyTarget}`,
              { method: 'copy_button' }
            );
          }
        }
      }

      if (!GAME_HREF_RE.test(getPathname())) return;

      const navControl = findClosestControl(target, HEADER_ARCHIVE_NAV_SELECTOR);
      if (!navControl || isHeaderArchiveControlInactive(navControl) || event?.__faArchiveTracked)
        return;
      if (isAObj(event)) event.__faArchiveTracked = true;

      trackHeaderArchiveNavClick(navControl, gId, getControlTargetHref(navControl));
    },
    true
  );

  delegateRoot.addEventListener(
    'toggle',
    (event) => {
      const d = event?.target;
      if (tagOf(d) !== 'DETAILS' || d.open !== true || hasCssClass(d, 'fa-faq')) return;
      const meta = getActiveGameMetadata();
      const gId = meta.gameId;
      const trackSpoiler = (t, surface, rest) =>
        trackFrom('spoiler_reveal', gId, t, surface, { method: 'details_toggle', ...rest });
      if (gId === 'leagues' && dataAttr(d, 'quiz-crawlable') === 'true') {
        const lg = meta.league_id;
        if (lg) trackSpoiler(lg, `league_quiz | league: ${lg}`, { league_id: lg });
        return;
      }
      const cls =
        gId === 'answers' && hasCssClass(d, 'fa-adetails')
          ? 'fa-acard'
          : gId === 'trivia'
            ? 'fa-qcard'
            : '';
      const card = cls && findAncestor(d, (n) => tagOf(n) === 'ARTICLE' && hasCssClass(n, cls));
      for (const a of card?.querySelectorAll?.('a[href]') || []) {
        const mode = matchDailyGame(getControlTargetHref(a));
        if (mode) {
          return trackSpoiler(mode, gId === 'answers' ? getAnswersSurface() : 'trivia_hub', {
            to_game: mode,
          });
        }
      }
    },
    true
  );

  const replayLb = () =>
    globalThis.navigator?.onLine !== false &&
    safeTry(() => localStorage.getItem('fa_daily_lb_sync_queue_v1'))?.length > 2 &&
    window.FootyUI?.replayPendingDailyLeaderboardSync?.()?.catch?.(() => {});
  const replayPushPlayed = () => {
    if (globalThis.navigator?.onLine === false) return;
    const raw = safeTry(() => localStorage.getItem('footy_v2_reminder_prefs'));
    if (!raw || !raw.includes('"pushEnabled":true')) return;
    const prefs = safeTry(() => JSON.parse(raw));
    const ui = window.FootyUI;
    const today = ui?.todayStr?.();
    if (!prefs?.pushEnabled || !today || prefs.lastSyncedPlayedUtcDate === today) return;
    if (safeTry(() => ui.FootyDailyProgress?.getSnapshot?.({ context: 'hub' })?.completed) > 0) {
      Promise.resolve(ui.syncPushPlayedToday?.(today)).catch(() => {});
    }
  };
  if (typeof window < 'u') {
    window.addEventListener?.('online', replayLb);
    window.addEventListener?.('online', replayPushPlayed);
    const doc = D();
    doc?.addEventListener?.('visibilitychange', () => {
      if (doc.visibilityState === 'visible') replayPushPlayed();
    });
    const sw = globalThis.navigator?.serviceWorker;
    if (sw && typeof sw.addEventListener === 'function') {
      sw.addEventListener('message', (ev) => {
        const data = ev?.data;
        if (!data || data.type !== 'PUSH_SUBSCRIPTION_ROTATED') return;
        const endpoint = typeof data.endpoint === 'string' ? data.endpoint.trim() : '';
        if (!endpoint) return;
        const raw = safeTry(() => localStorage.getItem('footy_v2_reminder_prefs'));
        if (!raw || !raw.includes('"pushEnabled":true')) return;
        const prefs = safeTry(() => JSON.parse(raw));
        if (!prefs?.pushEnabled || prefs.pushEndpoint === endpoint) return;
        prefs.pushEndpoint = endpoint;
        safeTry(() => localStorage.setItem('footy_v2_reminder_prefs', JSON.stringify(prefs)));
      });
    }
    replayLb();
    replayPushPlayed();
    installClientRumErrorBeacon();
  }
}

const RUM_ENDPOINT = 'https://ops.playmaker.best/api/obs/rum';
const RUM_PROD_HOSTS = new Set(['playmaker.best', 'www.playmaker.best']);
const RUM_MAX_REPORTS_PER_PAGE = 5;

function stripRumUrl(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return '';
  return s.split(/[?#]/)[0].slice(0, 240);
}

export function installClientRumErrorBeacon(opts = {}) {
  const win = opts.windowObj || (typeof window !== 'undefined' ? window : null);
  if (!win || typeof win.addEventListener !== 'function') return false;
  if (!opts.force && win.__faRumInstalled) return false;
  const host = String(win.location?.hostname || '').toLowerCase();
  if (!opts.allowAnyHost && !RUM_PROD_HOSTS.has(host)) return false;

  const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) return false;

  win.__faRumInstalled = true;
  const seen = new Set();
  let sentCount = 0;

  const report = (kind, rawMsg, rawSource, line, col) => {
    if (sentCount >= RUM_MAX_REPORTS_PER_PAGE) return false;
    const message = String(rawMsg || '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 240);
    const source = stripRumUrl(rawSource);
    if (!message || (message === 'Script error.' && !source)) return false;
    const dedupeKey = `${kind}|${message}|${source}|${line ?? ''}`;
    if (seen.has(dedupeKey)) return false;
    seen.add(dedupeKey);
    sentCount += 1;

    const payload = {
      kind,
      message,
      source,
      line: Number.isFinite(Number(line)) ? Number(line) : null,
      col: Number.isFinite(Number(col)) ? Number(col) : null,
      path: stripRumUrl(win.location?.pathname || '/'),
      version: String(opts.version || runtimeState.assetVersion || '').slice(0, 32),
    };
    try {
      Promise.resolve(
        fetchFn(RUM_ENDPOINT, {
          method: 'POST',
          mode: 'cors',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
      ).catch(() => {});
      return true;
    } catch (_) {
      return false;
    }
  };

  win.addEventListener('error', (ev) => {
    if (!ev) return;
    const msg = ev.message || ev.error?.message || '';
    report('error', msg, ev.filename || '', ev.lineno, ev.colno);
  });

  win.addEventListener('unhandledrejection', (ev) => {
    if (!ev) return;
    const reason = ev.reason;
    const msg =
      typeof reason === 'string'
        ? reason
        : reason && typeof reason.message === 'string'
          ? reason.message
          : '';
    report('unhandledrejection', msg, '', null, null);
  });

  return true;
}

runtimeState._initDelegatedAnalytics = initDelegatedAnalyticsTracking;
runtimeState._handleLangSwitch = handleLanguageSwitcherClick;
