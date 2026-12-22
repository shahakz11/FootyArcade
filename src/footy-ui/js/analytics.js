// Attribution, visitor/session tracking, analytics events, puzzle overrides, and language switcher
import { $id, FEEDBACK_WEBHOOK_URL, isSpanishLocale, getDisplayMode } from './core.js';
import { normalizeStr } from './normalization.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY, resolveIsBackInTime } from './registry.js';
import { FootyConsent } from './consent.js';

const ATTRIBUTION_STORAGE_KEYS =
  'fa_url_source,fa_utm_medium,fa_utm_campaign,fa_utm_content,fa_utm_term'.split(',');

const getSessionStorage = () => (typeof sessionStorage !== 'undefined' ? sessionStorage : null);

const withSession = (fn, fb = '') => {
  try {
    const s = getSessionStorage();
    return s ? fn(s) : fb;
  } catch (_) {
    return fb;
  }
};
const readAttributionStorage = (key) => withSession((s) => s.getItem(key) || '');
const writeAttributionStorage = (key, value) =>
  withSession((s) => (value ? s.setItem(key, value) : s.removeItem(key)));
export const clearAttributionStorage = () =>
  withSession((s) => ATTRIBUTION_STORAGE_KEYS.forEach((key) => s.removeItem(key)));

const PROD_HOST_RE = /^(?:www\.)?playmaker\.best$/;

function resolveReferrerSource() {
  if (typeof document === 'undefined' || !document.referrer) return '';
  const ref = document.referrer.toLowerCase();
  const currentHost = (window.location?.hostname || '').toLowerCase();
  let refHost = '';
  try {
    refHost = new URL(document.referrer).hostname.toLowerCase();
    if (refHost === currentHost || PROD_HOST_RE.test(refHost)) return '';
  } catch (e) {
    if (currentHost && ref.startsWith(window.location.origin)) return '';
  }

  for (const entry of 'google:google.|instagram:instagram.com,instagr.am|tiktok:tiktok.com|youtube:youtube.com,youtu.be|twitter:twitter.com,t.co,x.com|facebook:facebook.com,fb.com,fb.me|threads:threads.net|whatsapp:whatsapp,wa.me|reddit:reddit.com,redd.it|linkedin:linkedin.com,lnkd.in|telegram:telegram.org,t.me|discord:discord.com,discord.gg|bing:bing.com|yahoo:yahoo.co|duckduckgo:duckduckgo.com|pinterest:pinterest.com,pin.it'.split(
    '|'
  )) {
    const [src, pats] = entry.split(':');
    if (pats.split(',').some((p) => refHost.includes(p) || ref.includes(p))) return src;
  }

  return refHost.replace(/^www\./, '');
}

const emptyAttr = () => ({
  urlSource: '',
  utmMedium: '',
  utmCampaign: '',
  utmContent: '',
  utmTerm: '',
});

export function readRawChallengeParam(
  loc = typeof window !== 'undefined' ? window.location : null
) {
  try {
    const getC = (s) => new URLSearchParams(s || '').get('c');
    return loc ? (getC((loc.hash || '').replace(/^#/, '')) ?? getC(loc.search)) : null;
  } catch (_) {
    return null;
  }
}

/**
 * Captures and returns non-identifying landing campaign attribution
 * (urlSource, utmMedium, utmCampaign, utmContent, utmTerm) in tab-scoped sessionStorage.
 * Never writes storage when consent is explicitly denied.
 */
function getAttributionContext() {
  if (
    typeof window === 'undefined' ||
    !window.location ||
    (typeof FootyConsent !== 'undefined' && FootyConsent.getConsent() === 'denied')
  ) {
    return emptyAttr();
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const g = (k) => params.get(k);
    let explicitUrlSource =
      (g('utm_source') || g('ref') || g('source') || g('referrer'))?.trim().toLowerCase() || '';
    if (!explicitUrlSource) {
      const hit = 'gclid:google_ads,fbclid:facebook,ttclid:tiktok,twclid:twitter,msclkid:bing'
        .split(',')
        .map((p) => p.split(':'))
        .find(([k]) => g(k));
      if (hit) explicitUrlSource = hit[1];
    }

    const prevStoredSource = readAttributionStorage('fa_url_source');
    const refSource = resolveReferrerSource();
    const rawC =
      !explicitUrlSource && !prevStoredSource && !refSource ? readRawChallengeParam() : '';
    const hasChallengeFallback = Boolean(
      typeof rawC === 'string' && rawC.length % 4 !== 1 && /^[A-Za-z0-9_-]{1,200}$/.test(rawC)
    );
    const urlSource =
      explicitUrlSource ||
      prevStoredSource ||
      refSource ||
      (hasChallengeFallback ? 'challenge_link' : '');
    if (urlSource) writeAttributionStorage('fa_url_source', urlSource);

    const sourceChanged = Boolean(
      explicitUrlSource && prevStoredSource && explicitUrlSource !== prevStoredSource
    );
    const syncUtm = (raw, key) => {
      if (raw?.trim()) {
        const val = raw.trim().toLowerCase();
        writeAttributionStorage(key, val);
        return val;
      }
      if (sourceChanged) {
        writeAttributionStorage(key, '');
        return '';
      }
      return readAttributionStorage(key);
    };

    const resolvedMedium =
      g('utm_medium') ||
      (hasChallengeFallback && !readAttributionStorage('fa_utm_medium') ? 'social_share' : '');

    return {
      urlSource,
      utmMedium: syncUtm(resolvedMedium, 'fa_utm_medium'),
      utmCampaign: syncUtm(g('utm_campaign'), 'fa_utm_campaign'),
      utmContent: syncUtm(g('utm_content'), 'fa_utm_content'),
      utmTerm: syncUtm(g('utm_term'), 'fa_utm_term'),
    };
  } catch (e) {
    return emptyAttr();
  }
}

export function captureLandingAttribution() {
  return getAttributionContext();
}

/**
 * Detects incoming traffic source from URL query parameters (utm_source, ref, source, referrer, click IDs)
 * or session storage, or document.referrer (google, instagram, tiktok, youtube, twitter, facebook, etc.).
 */
export function getUrlSource() {
  return getAttributionContext().urlSource;
}

// ── Visitor & Session Identification ─────────────────────
function getOrCreateStorageId(storage, key, prefix) {
  if (FootyConsent.getConsent() !== 'granted') return null;
  let id = null;
  try {
    id = storage?.getItem(key) || null;
  } catch (_) {}
  if (!id) {
    id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : prefix + Math.random().toString(36).substring(2, 11) + Date.now().toString(36);
    try {
      storage?.setItem(key, id);
    } catch (_) {}
  }
  return id;
}

export function getVisitorId() {
  return getOrCreateStorageId(
    typeof localStorage !== 'undefined' ? localStorage : null,
    'footy_visitor_id',
    'v_'
  );
}

export function getSessionId() {
  return getOrCreateStorageId(getSessionStorage(), 'footy_session_id', 's_');
}

// ── Feedback System ──────────────────────────────────────
const ROUTE_PREFIX_RE =
  /^\/(?:(guides|guias)|(leagues|ligas)|(answers|respuestas)|(trivia))(?:\/|$)/;
const SIMPLE_STANDALONE_ROUTES = new Set('contact,about,privacy,terms,marketing,404'.split(','));

function classifyNonGameRoute(pathname) {
  let normalized = typeof pathname === 'string' ? trimLow(pathname) : '';
  if (!normalized) return 'lobby';
  if (!normalized.startsWith('/')) normalized = '/' + normalized;
  normalized = normalized.replace(/\/{2,}/g, '/');
  if (/^\/(?:index\.html|es(?:\/(?:index\.html)?)?)?$/.test(normalized)) return 'lobby';

  const stripped = normalized.startsWith('/es/') ? normalized.slice(3) : normalized;
  const pm = stripped.match(ROUTE_PREFIX_RE);
  if (pm) return pm[1] ? 'guides' : pm[2] ? 'leagues' : pm[3] ? 'answers' : 'trivia';

  const key = stripped.replace(/\/+$/, '').replace(/^\/|\.html$/g, '');
  return key === 'report-bug' ? 'report_bug' : SIMPLE_STANDALONE_ROUTES.has(key) ? key : 'lobby';
}

const getPathname = () =>
  typeof window !== 'undefined' && typeof window.location?.pathname === 'string'
    ? window.location.pathname
    : '';

const ARCHIVE_DATE_RE = /(?:^|\/)(?:es\/respuestas|answers)\/(\d{4}-\d{2}-\d{2})(?:\/|$|[?#])/i;

function resolveGuideSlug(pathname) {
  const m = trimLow(pathname).match(/^\/(?:es\/guias|guides)\/([a-z0-9-]+)(?:\/|$)/);
  return m && m[1] !== 'index' ? m[1] : '';
}

function resolveArchiveDateSlug(pathname) {
  return trimLow(pathname).match(ARCHIVE_DATE_RE)?.[1] || '';
}

const trimLow = (v) =>
  String(v || '')
    .trim()
    .toLowerCase();

const LEAGUE_SLUGS = new Set(
  'premier-league,la-liga,champions-league,serie-a,bundesliga,ligue-1,world-cup'.split(',')
);
const LEAGUE_PATH_RE =
  /(?:^|\/)(?:es\/ligas|leagues)\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?(?:\/(?:index\.html)?)?(?:[?#].*)?$/i;
const ES_MODE_SLUGS = {
  'maximos-goleadores': 'top_scorers',
  'top-fichajes': 'top_transfers',
  'once-inicial': 'linem_up',
  'conexion-de-clubes': 'club_connect',
};

const dataAttr = (el, k) =>
  trimLow(
    el?.getAttribute?.(`data-${k}`) ||
      el?.dataset?.[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]
  );
const isKnownGameId = (id) => Boolean(id && GAMES_REGISTRY.some((g) => g.id === id));
const resolveLeagueModeSlug = (s) => {
  const m = ES_MODE_SLUGS[s] || s.replace(/-/g, '_');
  return isKnownGameId(m) ? m : '';
};

function normalizeLeagueId(raw) {
  const s = trimLow(raw);
  const mapped = s === 'mundial' ? 'world-cup' : s;
  return LEAGUE_SLUGS.has(mapped) ? mapped : '';
}

export function getActiveGameMetadata() {
  const path = getPathname();
  const gameIdMatch = path.match(/\/games\/([a-zA-Z0-9_-]+?)(?:_(?:d|p)\d+)?\.html/);
  const locale = path === '/es' || path.startsWith('/es/') ? 'es' : 'en';

  let gameId = gameIdMatch ? gameIdMatch[1] : '';
  let leagueId = '';
  let parsedLeague = null;
  if (gameIdMatch) {
    if (!/_(?:p|d)\d+\.html$/i.test(path)) {
      const search = (typeof window !== 'undefined' && window.location?.search) || '';
      if (typeof search === 'string' && search.includes('league=')) {
        let sp = null;
        try {
          sp = new URLSearchParams(search);
          leagueId = normalizeLeagueId(sp.get('league'));
        } catch (_) {}
        if (leagueId) {
          const lm = window.FootyLeagueMode;
          if (lm?.parseLeagueParams) {
            parsedLeague = lm.parseLeagueParams(search, path, gameId);
            if (!parsedLeague) leagueId = '';
          } else if (
            window.FootyUI?.hasPendingLeagueParam &&
            !window.FootyUI.hasPendingLeagueParam(search, path, gameId)
          ) {
            leagueId = '';
          }
          if (leagueId && !parsedLeague && sp) {
            const r = trimLow(sp.get('replay'));
            parsedLeague = { replay: r === '1' || r === 'true' };
          }
        }
      }
    }
  } else {
    const body = typeof document !== 'undefined' ? document.body : null;
    const bodyMode = dataAttr(body, 'league-mode');
    const bodySlug = normalizeLeagueId(dataAttr(body, 'league-slug'));
    if (bodySlug && isKnownGameId(bodyMode)) {
      gameId = bodyMode;
      leagueId = bodySlug;
    } else {
      gameId = classifyNonGameRoute(path);
      leagueId = bodySlug || normalizeLeagueId(path.match(LEAGUE_PATH_RE)?.[1]);
    }
  }

  let puzzleNum = +(path.match(/_p(\d+)\.html$/)?.[1] || 0);
  const numMatch = ($id('puzzle-badge')?.textContent || '').match(/#(\d+)/);
  if (numMatch) puzzleNum = +numMatch[1];
  let puzzleId = 0;
  if (typeof window !== 'undefined') {
    puzzleNum =
      window.PUZZLE_NUMBER ?? (typeof PUZZLE_NUMBER !== 'undefined' ? PUZZLE_NUMBER : puzzleNum);
    puzzleId = window.PUZZLE_ID ?? (typeof PUZZLE_ID !== 'undefined' ? PUZZLE_ID : puzzleId);
  }
  puzzleId ||= puzzleNum;
  const al = typeof window !== 'undefined' && window.FootyLeagueMode?.active;
  const hasAl = Boolean(al?.slug && (!al.gameId || al.gameId === gameId));
  return {
    gameId,
    isBackInTime: resolveIsBackInTime(path, gameId, puzzleNum),
    locale,
    puzzleNum,
    puzzleId,
    league_id: leagueId,
    leagueSlug: hasAl ? trimLow(al.slug) : '',
    is_replay: hasAl ? Boolean(al.isReplay) : Boolean(parsedLeague?.replay),
  };
}

export function getActiveLocale(params = {}) {
  if (typeof params?.locale === 'string' && trimLow(params.locale)) return trimLow(params.locale);
  try {
    const lang = typeof FootyI18n !== 'undefined' && FootyI18n.getLang?.();
    if (lang) return trimLow(lang);
  } catch (_) {}
  const p = getPathname();
  if (p === '/es' || p.startsWith('/es/')) return 'es';
  const docLang = typeof document !== 'undefined' ? trimLow(document.documentElement?.lang) : '';
  return docLang ? docLang.slice(0, 2) : 'en';
}

const GAME_START_TRIGGER_EVENTS = new Set([
  'guess',
  'hint',
  'skip',
  'give_up',
  'extra_life',
  'game_end',
]);
const NAVIGATION_EVENTS = new Set(
  'lobby_game_click,next_game_cta_click,all_done_hub_cta_click,league_next_puzzle_cta_click,league_hub_cta_click,league_daily_cta_click,archive_replay_click,game_suggestion_click,language_switch_click,content_cta_click,press_kit_download,outbound_social_click'.split(
    ','
  )
);
const PRE_CONSENT_QUEUE_MAX = 20;
const PROTECTED_PRE_CONSENT_EVENTS = new Set(
  'page_view,game_start,game_end,challenge_link_opened,challenge_completed,share,var_appeal,var_decision,var_error,give_up,how_to_play_auto_open'.split(
    ','
  )
);
const BATCH_MAX_COUNT = 10;
const BATCH_FLUSH_DELAY_MS = 5000;
const BATCH_MAX_BYTES = 50000;
const BATCH_SERVER_MAX_EVENTS = 50;
const preConsentQueue = [];
const outboundBatchQueue = [];
let hasQueuedPageView = false;
let hasQueuedGameStart = false;
let heldEvents = null;
let batchFlushTimer = null;
let batchHoldDepth = 0;
let pendingBatchUseBeacon = false;
let hasBoundAnalyticsFlushListeners = false;

function getUtf8ByteLength(str) {
  if (typeof str !== 'string') return 0;
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function serializeBatchEnvelope(events) {
  return JSON.stringify({
    type: 'analytics_batch',
    action: 'analytics_batch',
    events,
  });
}

function clearBatchFlushTimer() {
  if (batchFlushTimer !== null) {
    if (typeof clearTimeout === 'function') {
      clearTimeout(batchFlushTimer);
    }
    batchFlushTimer = null;
  }
}

function dispatchBatchPayload(serializedPayload, useBeacon) {
  if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      if (navigator.sendBeacon(FEEDBACK_WEBHOOK_URL, serializedPayload)) return;
    } catch (_) {}
  }

  if (typeof fetch !== 'function') return;
  fetch(FEEDBACK_WEBHOOK_URL, {
    method: 'POST',
    mode: 'no-cors',
    keepalive: true,
    headers: {
      'Content-Type': 'text/plain;charset=UTF-8',
    },
    body: serializedPayload,
  }).catch((err) => {
    console.error('Track:', err);
  });
}

export function clearAnalyticsBatchQueue() {
  outboundBatchQueue.length = 0;
  clearBatchFlushTimer();
  pendingBatchUseBeacon = false;
}

export function flushAnalyticsBatch(options = {}) {
  clearBatchFlushTimer();
  const useBeacon = Boolean(options?.useBeacon || pendingBatchUseBeacon);
  pendingBatchUseBeacon = false;

  if (FootyConsent.getConsent() !== 'granted') {
    outboundBatchQueue.length = 0;
    return 0;
  }
  if (
    !outboundBatchQueue.length ||
    !FEEDBACK_WEBHOOK_URL ||
    FEEDBACK_WEBHOOK_URL.includes('XXXX')
  ) {
    outboundBatchQueue.length = 0;
    return 0;
  }
  if (typeof window !== 'undefined' && window.location) {
    const { hostname: host, pathname: path } = window.location;
    if (
      !PROD_HOST_RE.test(host) ||
      path.includes('/templates/') ||
      path.endsWith('_template.html')
    ) {
      outboundBatchQueue.length = 0;
      return 0;
    }
  }

  const pending = outboundBatchQueue.splice(0, outboundBatchQueue.length);
  let sentChunks = 0;
  let chunk = [];

  for (const item of pending) {
    if (chunk.length > 0) {
      const candidate = [...chunk, item];
      if (
        candidate.length > BATCH_SERVER_MAX_EVENTS ||
        getUtf8ByteLength(serializeBatchEnvelope(candidate)) > BATCH_MAX_BYTES
      ) {
        dispatchBatchPayload(serializeBatchEnvelope(chunk), useBeacon);
        sentChunks++;
        chunk = [item];
        continue;
      }
    }
    chunk.push(item);
  }

  if (chunk.length > 0) {
    dispatchBatchPayload(serializeBatchEnvelope(chunk), useBeacon);
    sentChunks++;
  }

  return sentChunks;
}

export function withBatchHold(fn, { flushOnExit = true } = {}) {
  batchHoldDepth++;
  try {
    return fn();
  } finally {
    batchHoldDepth = Math.max(0, batchHoldDepth - 1);
    if (batchHoldDepth === 0 && flushOnExit && outboundBatchQueue.length > 0) {
      flushAnalyticsBatch({ useBeacon: pendingBatchUseBeacon });
    }
  }
}

export function bindAnalyticsFlushListeners() {
  if (hasBoundAnalyticsFlushListeners) return;
  hasBoundAnalyticsFlushListeners = true;

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushAnalyticsBatch({ useBeacon: true });
      }
    });
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', () => {
      flushAnalyticsBatch({ useBeacon: true });
    });
  }
}

function enqueueAnalyticsEvent(payload, { useBeacon = false, forceFlush = false } = {}) {
  if (useBeacon) pendingBatchUseBeacon = true;

  if (outboundBatchQueue.length > 0) {
    const projected = [...outboundBatchQueue, payload];
    if (
      projected.length > BATCH_SERVER_MAX_EVENTS ||
      getUtf8ByteLength(serializeBatchEnvelope(projected)) > BATCH_MAX_BYTES
    ) {
      flushAnalyticsBatch({ useBeacon: pendingBatchUseBeacon });
    }
  }

  outboundBatchQueue.push(payload);

  if (batchHoldDepth > 0) {
    if (
      outboundBatchQueue.length >= BATCH_SERVER_MAX_EVENTS ||
      getUtf8ByteLength(serializeBatchEnvelope(outboundBatchQueue)) >= BATCH_MAX_BYTES
    ) {
      flushAnalyticsBatch({ useBeacon: pendingBatchUseBeacon });
    }
    return;
  }

  if (
    forceFlush ||
    outboundBatchQueue.length >= BATCH_MAX_COUNT ||
    getUtf8ByteLength(serializeBatchEnvelope(outboundBatchQueue)) >= BATCH_MAX_BYTES
  ) {
    flushAnalyticsBatch({ useBeacon: useBeacon || pendingBatchUseBeacon });
    return;
  }

  if (batchFlushTimer === null && typeof setTimeout === 'function') {
    batchFlushTimer = setTimeout(() => {
      batchFlushTimer = null;
      flushAnalyticsBatch();
    }, BATCH_FLUSH_DELAY_MS);
  }
}

export function withEventHold(fn, beforeFlush) {
  const q = (heldEvents = []);
  try {
    fn();
  } finally {
    heldEvents = null;
  }
  withBatchHold(() => {
    beforeFlush?.();
    for (const e of q) trackEvent(e[0], e[1], e[2]);
  });
}

export function replayOfflineTelemetryQueue() {
  const c = FootyConsent.getConsent();
  if (c === 'denied') {
    try {
      localStorage.removeItem('playmaker_offline_telemetry_queue');
    } catch (_) {}
    return 0;
  }
  if (c !== 'granted' || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 0;
  let items;
  try {
    const raw = localStorage.getItem('playmaker_offline_telemetry_queue');
    if (!raw) return 0;
    localStorage.removeItem('playmaker_offline_telemetry_queue');
    items = JSON.parse(raw);
  } catch (_) {
    return 0;
  }
  if (!Array.isArray(items)) return 0;
  const now = Date.now(),
    valid = items
      .filter(
        (it) =>
          typeof it?.eventName === 'string' &&
          it.eventName &&
          now - Date.parse(it.timestamp) <= 6048e5
      )
      .slice(-20);
  withBatchHold(() => {
    for (const it of valid) {
      const p = it.params && typeof it.params === 'object' ? { ...it.params } : {};
      if (it.locale) p.locale = it.locale;
      if (it.display_mode) p.display_mode = it.display_mode;
      trackEvent(it.eventName, p, it.timestamp);
    }
  });
  return valid.length;
}

export function clearPreConsentEvents() {
  preConsentQueue.length = 0;
  hasQueuedPageView = hasQueuedGameStart = false;
}

export function flushPreConsentEvents() {
  if (FootyConsent.getConsent() !== 'granted' || !preConsentQueue.length) return;
  const queued = preConsentQueue.splice(0, preConsentQueue.length);
  hasQueuedPageView = hasQueuedGameStart = false;
  withBatchHold(() => {
    for (const item of queued) {
      trackEvent(item.eventName, item.params, item.timestamp);
    }
  });
}

function isInteractiveControlDisabled(el) {
  return (
    !el ||
    el.disabled === true ||
    Boolean(el.hasAttribute?.('disabled')) ||
    el.getAttribute?.('aria-disabled') === 'true'
  );
}

export function detachGameStartListeners() {
  if (typeof document !== 'undefined') {
    document.removeEventListener?.('click', detectGameStart, true);
    document.removeEventListener?.('keydown', detectGameStart, true);
  }
}

export function trackEvent(eventName, params = {}, queuedTimestamp = '') {
  const cloneParams = () => (params && typeof params === 'object' ? { ...params } : {});
  if (heldEvents) {
    heldEvents.push([eventName, cloneParams(), queuedTimestamp]);
    return;
  }
  const consent = FootyConsent.getConsent();
  if (consent !== 'granted') {
    if (consent === null) {
      const isPageView = eventName === 'page_view';
      const isStart = eventName === 'game_start';
      if (isPageView && (hasQueuedPageView || runtimeState.hasTrackedPageView)) return;
      if (isStart && (hasQueuedGameStart || runtimeState.hasTrackedGameStart)) return;
      if (preConsentQueue.length >= PRE_CONSENT_QUEUE_MAX) {
        if (!PROTECTED_PRE_CONSENT_EVENTS.has(eventName)) return;
        const i = preConsentQueue.findIndex((q) => !PROTECTED_PRE_CONSENT_EVENTS.has(q.eventName));
        if (i < 0) return;
        preConsentQueue.splice(i, 1);
      }
      preConsentQueue.push({
        eventName,
        params: cloneParams(),
        timestamp: queuedTimestamp || new Date().toISOString(),
      });
      if (isPageView) hasQueuedPageView = true;
      if (isStart) hasQueuedGameStart = true;
    }
    return;
  }

  if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) {
    return;
  }

  params = params && typeof params === 'object' ? params : {};

  if (typeof window !== 'undefined' && window.location) {
    const { hostname: host, pathname: path } = window.location;
    if (!PROD_HOST_RE.test(host) || path.includes('/templates/') || path.endsWith('_template.html'))
      return;
  }

  if (eventName === 'page_view') {
    if (runtimeState.hasTrackedPageView) return;
    runtimeState.hasTrackedPageView = true;
  }

  if (eventName === 'game_start') {
    if (runtimeState.hasTrackedGameStart) return;
    runtimeState.hasTrackedGameStart = true;
    detachGameStartListeners();
  } else if (GAME_START_TRIGGER_EVENTS.has(eventName) && !runtimeState.hasTrackedGameStart) {
    const startParams = {};
    for (const k of 'gameId,puzzleNum,puzzleId,contentPuzzleId,locale,isBackInTime,league_id,is_replay'.split(
      ','
    )) {
      if (params[k] !== undefined) startParams[k] = params[k];
    }
    trackEvent('game_start', startParams, queuedTimestamp);
  }

  const meta = getActiveGameMetadata();
  const { urlSource, utmMedium, utmCampaign, utmContent, utmTerm } = getAttributionContext();
  const shareChannel = params.shareChannel || params.share_channel || '';
  const shareSurface = params.shareSurface || params.share_surface || '';
  const shareUrl = params.shareUrl || params.share_url || '';
  const locale = getActiveLocale(params);
  const displayMode = params.display_mode || getDisplayMode();

  const isDuplicate = params.isDuplicate ?? params.is_duplicate;
  const hintType = params.hintType ?? params.hint_type;
  const hintText = params.hintText ?? params.hint_text;

  let extraDetails = params.extraDetails || '';
  const addDetail = (k, v) => {
    if (v && !extraDetails.includes(`${k}:`)) {
      extraDetails = extraDetails ? `${extraDetails} | ${k}: ${v}` : `${k}: ${v}`;
    }
  };
  const path = getPathname();
  if (meta.gameId === 'guides') addDetail('guide', resolveGuideSlug(path));
  if (meta.gameId === 'answers') addDetail('archive_date', resolveArchiveDateSlug(path));
  addDetail('source', urlSource);
  addDetail('method', params.method);
  addDetail('hintType', hintType);
  addDetail('hintText', hintText);
  if (isDuplicate === true) addDetail('duplicate', 'true');

  const puzzleNum = params.puzzleNum ?? params.puzzle_num ?? meta.puzzleNum;
  const puzzleId = params.puzzleId ?? params.contentPuzzleId ?? meta.puzzleId ?? puzzleNum;

  let cleanEventUrl = window.location.href;
  try {
    const u = new URL(cleanEventUrl);
    u.searchParams.delete('c');
    if (u.hash && new URLSearchParams(u.hash.slice(1)).has('c')) u.hash = '';
    cleanEventUrl = u.toString();
  } catch (_) {}

  const payload = {
    type: 'event',
    eventName,
    visitorId: getVisitorId(),
    sessionId: getSessionId(),
    gameId: params.gameId || params.game_id || meta.gameId,
    puzzleNum,
    puzzleId,
    score: params.score,
    maxScore: params.maxScore,
    lives: params.lives ?? params.livesLeft,
    won: params.won,
    outcome: params.outcome,
    locale,
    display_mode: displayMode,
    isCorrect: params.isCorrect ?? params.correct,
    isDuplicate,
    hintType,
    hintText,
    guess: params.guess,
    step: params.step ?? params.slot,
    target: params.target,
    isBackInTime: params.isBackInTime ?? meta.isBackInTime,
    extraDetails,
    url: cleanEventUrl,
    urlSource,
    source: urlSource,
    trafficSource: urlSource,
    utmMedium,
    utmCampaign,
    utmContent,
    utmTerm,
    referrer: typeof document !== 'undefined' ? document.referrer || '' : '',
    method: params.method || '',
    shareUrl,
    timestamp: queuedTimestamp || new Date().toISOString(),
  };

  const EXTRA_EVENT_KEYS =
    'consent_status,from_game,to_game,daily_completed,target_status,sort_rank,card_status,days_ago,streak,is_returning_player,source_locale,target_locale,is_auto_open,duration_ms,share_surface,challenge_result,league_id,setting,value,rarity_score,rarity_tier,rarest_pick,is_replay,tie_breaker,challenger_rarity,outcome_reason,platform,install_method,cached_game_count'.split(
      ','
    );
  if (shareChannel) payload.shareChannel = shareChannel;
  if (shareSurface) payload.share_surface = shareSurface;
  for (const k of EXTRA_EVENT_KEYS) {
    if (params[k] !== undefined) payload[k] = params[k];
  }
  if (payload.league_id === undefined) {
    const fallbackLeague = params.leagueId ?? meta.league_id;
    if (fallbackLeague) payload.league_id = fallbackLeague;
  }
  if (payload.is_replay === undefined && (params.isReplay ?? meta.is_replay)) {
    payload.is_replay = true;
  }

  const useBeacon = Boolean(
    NAVIGATION_EVENTS.has(eventName) || params.useBeacon || params.keepalive
  );

  // Bridge to Google Analytics 4 (gtag)
  // Skip manual page_view forwarding because gtag("config", "G-8BC1041NX3")
  // already emits an automatic GA4 page_view on every public page load.
  if (
    eventName !== 'page_view' &&
    typeof window !== 'undefined' &&
    typeof window.gtag === 'function'
  ) {
    try {
      const gtagParams = {};
      for (const pair of 'gameId:game_id,puzzleId:puzzle_id,puzzleNum:puzzle_num,won,outcome,locale,display_mode,score,maxScore:max_score,lives,isCorrect:is_correct,isBackInTime:is_back_in_time,trafficSource:traffic_source,method,extraDetails:extra_details,step::0,target::0,isDuplicate:is_duplicate:0,hintType:hint_type:0,hintText:hint_text:0,utmMedium:utm_medium:1,utmCampaign:utm_campaign:1,utmContent:utm_content:1,utmTerm:utm_term:1,shareChannel:share_channel:1,shareUrl:share_url:1'.split(
        ','
      )) {
        const [pk, gk, mode] = pair.split(':');
        if (!mode || (mode === '1' ? payload[pk] : payload[pk] !== undefined)) {
          gtagParams[gk || pk] = payload[pk];
        }
      }
      for (const k of EXTRA_EVENT_KEYS) {
        if (payload[k] !== undefined) gtagParams[k] = payload[k];
      }
      if (useBeacon) gtagParams.transport_type = 'beacon';
      window.gtag('event', eventName, gtagParams);
    } catch (gtagErr) {
      // Ignore analytics dispatch errors
    }
  }

  enqueueAnalyticsEvent(payload, {
    useBeacon,
    forceFlush: eventName === 'game_end' || useBeacon,
  });
}

// ── Global Puzzle Overrides (Real-time Cloud Sync) ───────
function sanitizeOverrideText(value, maxLen = 300) {
  if (value == null) return '';
  let str = String(value)
    .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
    .replace(/<[^>]*>|[<>]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (maxLen > 0 && str.length > maxLen) {
    str = str.slice(0, maxLen).trim();
  }
  return str;
}

function sanitizeOverrideRecord(ov) {
  if (!ov || typeof ov !== 'object') return null;
  const t = sanitizeOverrideText;
  const toInt = (v) => parseInt(v, 10) || 0;
  const nonEmpty = (v) => v != null && String(v).trim() !== '';
  const rawPuzzleId = nonEmpty(ov.puzzleId)
    ? ov.puzzleId
    : nonEmpty(ov.puzzleNum)
      ? ov.puzzleNum
      : '';
  const sanitized = {
    gameId: t(ov.gameId, 64),
    puzzleNum: toInt(ov.puzzleNum),
    puzzleId: t(rawPuzzleId, 120),
    fee_amount: Number(ov.fee_amount) || 0,
    goals: toInt(ov.goals),
    step_number: toInt(ov.step_number),
    player_id: nonEmpty(ov.player_id) ? t(ov.player_id, 64) : null,
  };
  for (const spec of 'player_name:150,stat:120,year:32,from_club:120,to_club:120,club:120,appearances:32,nationality:80,reason:400'.split(
    ','
  )) {
    const [k, len] = spec.split(':');
    sanitized[k] = t(ov[k], +len);
  }
  if (ov.table_number !== undefined) {
    sanitized.table_number = toInt(ov.table_number);
  }
  let rawTables = ov.table_numbers;
  if (typeof rawTables === 'string' && rawTables.trim()) {
    try {
      const s = rawTables.trim();
      rawTables = s.startsWith('[') ? JSON.parse(s) : s.split(',');
    } catch (_) {
      rawTables = null;
    }
  }
  if (Array.isArray(rawTables)) {
    sanitized.table_numbers = rawTables.map(toInt).filter((n) => n > 0);
  }
  return sanitized;
}

function sanitizeOverrideList(list, puzzleKey) {
  if (!Array.isArray(list)) return [];
  const out = list.map(sanitizeOverrideRecord).filter(Boolean);
  return puzzleKey ? out.filter((ov) => !ov.puzzleId || ov.puzzleId === puzzleKey) : out;
}

export function resolveOverrideSteps(steps, ov, opts) {
  if (!Array.isArray(steps) || !ov || typeof ov !== 'object') return [];
  const num =
    parseInt(ov.step_number, 10) ||
    +(`${ov.reason || ''} ${ov.stat || ''}`.match(/step\s*(\d+)/i)?.[1] || 0);
  if (num > 0) {
    const step = steps.find((s) => +s.step_number === num) || steps[num - 1];
    return step ? [step] : [];
  }
  const nat = opts?.matchNationality && trimLow(ov.nationality);
  return nat ? steps.filter((s) => s.nationality && trimLow(s.nationality) === nat) : [];
}

export function upsertOverridePlayer(pool, ov, defaults) {
  if (!Array.isArray(pool) || !ov?.player_name) return false;
  const normName = normalizeStr(ov.player_name);
  if (pool.some((p) => normalizeStr(p?.Name) === normName)) return false;
  pool.push({
    player_id: ov.player_id != null && ov.player_id !== '' ? ov.player_id : null,
    Name: ov.player_name,
    Nationality: ov.nationality || '',
    Position: 'Player',
    ...defaults,
  });
  return true;
}

export async function syncPuzzleOverrides(gameId, puzzleIdOrNum, onApply) {
  const pk = puzzleIdOrNum != null ? String(puzzleIdOrNum).trim() : '';
  if (!gameId || !pk || pk === '0' || !FEEDBACK_WEBHOOK_URL) return;
  const ck = `fa_overrides_${gameId}_${pk}`,
    tk = `fa_overrides_time_${gameId}_${pk}`,
    now = Date.now(),
    apply = (list) => list.length && typeof onApply === 'function' && onApply(list);
  try {
    const c = localStorage.getItem(ck),
      ct = parseInt(localStorage.getItem(tk) || '0', 10);
    if (c && ct > 0 && now - ct < 9e5) {
      const p = JSON.parse(c);
      if (Array.isArray(p)) {
        try {
          apply(sanitizeOverrideList(p, pk));
        } catch (_) {}
        return;
      }
    }
  } catch (_) {}
  try {
    const enc = encodeURIComponent(pk);
    const res = await fetch(
      `${FEEDBACK_WEBHOOK_URL}?action=get_overrides&gameId=${encodeURIComponent(gameId)}&puzzleId=${enc}&puzzleNum=${enc}`
    );
    const data = res.ok && (await res.json());
    if (data?.status === 'success' && Array.isArray(data.overrides)) {
      const list = sanitizeOverrideList(data.overrides, pk);
      try {
        localStorage.setItem(ck, JSON.stringify(list));
        localStorage.setItem(tk, String(now));
      } catch (_) {}
      apply(list);
    }
  } catch (_) {}
}

// Auto game start detection
function detectGameStart(e) {
  if (runtimeState.hasTrackedGameStart) {
    detachGameStartListeners();
    return;
  }
  if (runtimeState.hasRestoredCompletedPuzzle) return;
  if (!e || !e.target || typeof e.target.closest !== 'function') return;

  const sel =
    e.type === 'keydown' ? '#guess-input' : e.type === 'click' ? 'button[onclick*="reveal"]' : '';
  if (!sel || isInteractiveControlDisabled(e.target.closest(sel))) return;
  const consent = FootyConsent.getConsent();
  if (consent === 'denied' || (consent === null && hasQueuedGameStart)) return;

  trackEvent('game_start');
  if (runtimeState.hasTrackedGameStart) {
    detachGameStartListeners();
  }
}

export function bindGameStartListeners() {
  document.addEventListener('click', detectGameStart, true);
  document.addEventListener('keydown', detectGameStart, true);
}

// ── Language Switcher & Delegated CTA Tracking ───────────
let hasBoundDelegatedAnalyticsTracking = false;

function resolveLanguageSwitchTargetLocale(linkEl) {
  if (!linkEl) return '';
  const g = (n) => linkEl.getAttribute?.(n) ?? null;
  const exp = trimLow(
    g('data-target-lang') || linkEl.dataset?.targetLang || g('hreflang') || g('lang')
  ).slice(0, 2);
  if (exp === 'en' || exp === 'es') return exp;
  const m = String(g('onclick') || '').match(/setLang\(\s*['"](en|es)['"]\s*\)/i);
  if (m) return m[1].toLowerCase();
  if (/(?:^|\/)es(?:\/|$)/i.test(String(g('href') || linkEl.href || ''))) return 'es';
  const text = trimLow(linkEl.textContent);
  if (text === 'es' || text === 'en') return text;
  return getActiveLocale() === 'es' ? 'en' : 'es';
}

function handleLanguageSwitcherClick(linkEl, event) {
  if (!linkEl || event?.__faLangSwitchTracked) return;
  if (event && typeof event === 'object') event.__faLangSwitchTracked = true;
  const sourceLocale = getActiveLocale();
  const targetLocale = resolveLanguageSwitchTargetLocale(linkEl);
  const meta = getActiveGameMetadata();
  trackEvent('language_switch_click', {
    gameId: meta.gameId,
    locale: sourceLocale,
    source_locale: sourceLocale,
    target_locale: targetLocale,
    extraDetails: `from: ${sourceLocale} | to: ${targetLocale}`,
  });
}

const HEADER_ARCHIVE_NAV_SELECTOR =
  '#nav-back-btn, #nav-front-btn, #prev-puzzle-btn, #next-puzzle-btn';
const HEADER_PREV_IDS = new Set(['nav-back-btn', 'prev-puzzle-btn']);
const HEADER_NEXT_IDS = new Set(['nav-front-btn', 'next-puzzle-btn']);

function hasCssClass(el, token) {
  if (el.classList?.contains) return el.classList.contains(token);
  return typeof el.className === 'string' && el.className.trim().split(/\s+/).includes(token);
}

function getControlTargetHref(el) {
  if (!el) return '';
  const getAttr = (name) => el.getAttribute?.(name) ?? null;
  const raw =
    tagOf(el) === 'A'
      ? (getAttr('href') ?? el.href)
      : (getAttr('data-href') ?? el.dataset?.href ?? getAttr('href'));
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

function resolveHeaderArchiveDaysAgo(control, direction) {
  const h = getControlTargetHref(control);
  const m = h.match(/_d(\d+)\.html(?:[?#].*)?$/i);
  if (m) return +m[1];
  if (
    direction === 'next' &&
    /(?:^|\/)(?:es\/)?(?:games\/)?[\w-]+\.html(?:[?#].*)?$/i.test(h) &&
    !/_(?:d|p)\d+\.html(?:[?#].*)?$/i.test(h)
  ) {
    return 0;
  }
  const d = getPathname().match(/_d(\d+)\.html$/i);
  const o = Number(typeof window !== 'undefined' ? window.DAY_OFFSET : NaN);
  const cur = d ? +d[1] : Number.isFinite(o) && o >= 0 ? o : 0;
  return direction === 'prev' ? cur + 1 : Math.max(0, cur - 1);
}

function findClosestControl(target, selector) {
  if (!target) return null;
  if (typeof target.closest === 'function') return target.closest(selector);
  return findAncestor(target, (node) => {
    const tag = tagOf(node);
    if (selector === HEADER_ARCHIVE_NAV_SELECTOR) {
      return (
        (tag === 'A' || tag === 'BUTTON') &&
        (HEADER_PREV_IDS.has(node.id) || HEADER_NEXT_IDS.has(node.id))
      );
    }
    if (tag !== 'A') return false;
    if (selector === 'a[href]') return node.getAttribute?.('href') ?? node.href;
    if (selector === '#lang-switcher a') {
      return findAncestor(node.parentElement || node.parentNode, (p) => p.id === 'lang-switcher');
    }
    return true;
  });
}

const SOCIAL_HOST_RE =
  /(?:^|\.)(?:(instagram\.com|instagr\.am)|(tiktok\.com)|(youtube\.com|youtu\.be))$/;
const GAME_HREF_RE = /(?:^|\/)(?:es\/)?games\/([\w-]+)\.html(?:[?#].*)?$/i;
const ARCHIVE_HREF_RE = /(?:^|\/)(?:es\/)?games\/([\w-]+)_(d|p)(\d+)\.html(?:[?#].*)?$/i;
const LOBBY_HREF_RE = /^\/(?:es\/?)?(?:[?#].*)?$/i;
const CONTENT_CTA_ROUTES = new Set('guides,trivia,marketing,answers,leagues'.split(','));
const tagOf = (el) => String(el?.tagName || '').toUpperCase();
const getAnswersSurface = () =>
  `answers_${resolveArchiveDateSlug(getPathname()) ? 'archive' : 'hub'}`;
const matchDailyGame = (h) => {
  const m = h.match(GAME_HREF_RE);
  return m && !/_(?:d|p)\d+$/i.test(m[1]) ? m[1] : '';
};

function findAncestor(el, pred) {
  for (let n = el, g = 0; n && g < 16; n = n.parentElement || n.parentNode, g++) {
    if (pred(n)) return n;
  }
  return null;
}

function resolveSocialPlatform(href) {
  if (!/^https?:\/\//i.test(href)) return '';
  try {
    const m = new URL(href).hostname.toLowerCase().match(SOCIAL_HOST_RE);
    return m ? (m[1] ? 'instagram' : m[2] ? 'tiktok' : 'youtube') : '';
  } catch (_) {
    return '';
  }
}

export function initDelegatedAnalyticsTracking() {
  if (hasBoundDelegatedAnalyticsTracking) return;
  const doc = typeof document !== 'undefined' ? document : null;
  const delegateRoot = doc?.body?.addEventListener ? doc.body : doc?.addEventListener ? doc : null;
  if (!delegateRoot) return;
  hasBoundDelegatedAnalyticsTracking = true;

  delegateRoot.addEventListener(
    'click',
    (event) => {
      const target = event?.target;
      if (!target) return;

      const langLink = findClosestControl(target, '#lang-switcher a');
      if (langLink) return handleLanguageSwitcherClick(langLink, event);

      const meta = getActiveGameMetadata();
      const gId = meta.gameId;
      const anchor = findClosestControl(target, 'a[href]');
      if (anchor) {
        if (hasCssClass(anchor, 'fa-suggestion-card') || anchor.matches?.('.fa-suggestion-card')) {
          return;
        }
        const href = getControlTargetHref(anchor);
        const social = resolveSocialPlatform(href);
        if (social) {
          return trackEvent('outbound_social_click', {
            from_game: gId,
            target: social,
            method: 'outbound_social',
            extraDetails: `surface: ${gId} | platform: ${social}`,
          });
        }

        if (gId === 'answers') {
          const surface = getAnswersSurface();
          const m = href.match(ARCHIVE_HREF_RE);
          if (m) {
            const n = parseInt(m[3], 10);
            return trackEvent('archive_replay_click', {
              game_id: m[1],
              extraDetails: `surface: ${surface}`,
              ...(m[2].toLowerCase() === 'd' ? { days_ago: n } : { puzzleNum: n }),
            });
          }
          const archiveTarget = resolveArchiveDateSlug(href);
          if (archiveTarget) {
            return trackEvent('content_cta_click', {
              from_game: 'answers',
              target: archiveTarget,
              method: 'archive_date_nav',
              extraDetails: `surface: ${surface}`,
            });
          }
        }

        if (gId === 'leagues') {
          const qm = href.match(
            /(?:^|\/)(?:es\/)?games\/([\w-]+)\.html\?[^#]*\bleague=([a-z0-9-]+)/i
          );
          const cm = !qm && href.match(LEAGUE_PATH_RE);
          if (qm || cm?.[2]) {
            const ag = cm && dataAttr(anchor, 'game-id');
            const toGame = qm
              ? qm[1]
              : isKnownGameId(ag)
                ? ag
                : resolveLeagueModeSlug(cm[2].toLowerCase());
            const lg =
              (qm
                ? normalizeLeagueId(qm[2])
                : normalizeLeagueId(dataAttr(anchor, 'league-slug')) || normalizeLeagueId(cm[1])) ||
              meta.league_id;
            if (toGame && lg) {
              return trackEvent('league_hub_game_click', {
                from_game: 'leagues',
                to_game: toGame,
                league_id: lg,
                useBeacon: true,
                extraDetails: `surface: league_hub | league: ${lg}`,
              });
            }
          }
        }

        if (
          gId === 'marketing' &&
          (anchor.hasAttribute?.('download') || anchor.getAttribute?.('download') != null)
        ) {
          const asset = href.split(/[?#]/)[0].split('/').pop() || '';
          if (asset) {
            return trackEvent('press_kit_download', {
              from_game: 'marketing',
              target: asset,
              method: 'download',
              extraDetails: `surface: marketing_press_kit | asset: ${asset}`,
            });
          }
        }

        if (CONTENT_CTA_ROUTES.has(gId)) {
          const toGame =
            matchDailyGame(href) ||
            (LOBBY_HREF_RE.test(href) &&
            findAncestor(anchor, (n) => tagOf(n) === 'MAIN') &&
            !findAncestor(
              anchor,
              (n) =>
                tagOf(n) === 'NAV' && /breadcrumb|ruta/i.test(n.getAttribute?.('aria-label') || '')
            )
              ? 'lobby'
              : '');
          if (toGame) {
            return trackEvent('content_cta_click', {
              from_game: gId,
              to_game: toGame,
              target: toGame,
              extraDetails: `surface: ${gId}_cta${toGame === 'lobby' ? ' | cta: lobby_hero' : ''}`,
            });
          }
        }
      }

      if (!GAME_HREF_RE.test(getPathname())) return;

      const navControl = findClosestControl(target, HEADER_ARCHIVE_NAV_SELECTOR);
      if (!navControl || isHeaderArchiveControlInactive(navControl) || event?.__faArchiveTracked)
        return;
      if (event && typeof event === 'object') event.__faArchiveTracked = true;

      const dir = HEADER_PREV_IDS.has(navControl.id) ? 'prev' : 'next';
      trackEvent('archive_replay_click', {
        game_id: gId,
        days_ago: resolveHeaderArchiveDaysAgo(navControl, dir),
        extraDetails: `surface: header_nav | direction: ${dir}`,
      });
    },
    true
  );

  delegateRoot.addEventListener(
    'toggle',
    (event) => {
      const d = event?.target;
      if (tagOf(d) !== 'DETAILS' || d.open !== true || hasCssClass(d, 'fa-faq')) return;
      const gId = getActiveGameMetadata().gameId;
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
          return trackEvent('spoiler_reveal', {
            from_game: gId,
            to_game: mode,
            target: mode,
            method: 'details_toggle',
            extraDetails: `surface: ${gId === 'answers' ? getAnswersSurface() : 'trivia_hub'}`,
          });
        }
      }
    },
    true
  );
}

export function initLanguageSwitcher(containerId = 'lang-switcher') {
  initDelegatedAnalyticsTracking();
  if (typeof FootyI18n === 'undefined') return;
  const container = $id(containerId);
  if (container && !container.hasAttribute?.('data-preserve')) {
    const isEs = isSpanishLocale();
    const mkLink = (code, active, titleKey, titleFb) => {
      const up = code.toUpperCase();
      const label = active ? up : `<span lang="${code}">${up}</span>`;
      const cls = active
        ? 'bg-accent/20 text-accent font-bold shadow-sm'
        : 'text-on-surface-variant hover:text-white';
      return `<a href="${FootyI18n.getCounterpartUrl(code)}" onclick="FootyI18n.setLang('${code}')" data-target-lang="${code}" class="px-2 py-0.5 rounded transition-all ${cls}" title="${FootyI18n.t(titleKey, titleFb)}" hreflang="${code}">${label}</a>`;
    };
    container.innerHTML = `${mkLink('en', !isEs, 'switch_to_en_title', 'Switch to English')}<span class="text-white/20 text-[10px] select-none">|</span>${mkLink('es', isEs, 'switch_to_es_title', 'Switch to Spanish')}`;
    container.querySelectorAll?.('a')?.forEach?.((link) => {
      link?.addEventListener?.('click', (event) => handleLanguageSwitcherClick(link, event));
    });
  }
}
