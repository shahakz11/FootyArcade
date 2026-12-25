// Attribution, visitor/session tracking, analytics events, puzzle overrides, and language switcher
import { $id, FEEDBACK_WEBHOOK_URL, isSpanishLocale, getDisplayMode } from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY, resolveIsBackInTime } from './registry.js';
import { FootyConsent } from './consent.js';

const ATTRIBUTION_STORAGE_KEYS =
  'fa_url_source,fa_utm_medium,fa_utm_campaign,fa_utm_content,fa_utm_term'.split(',');

const W = () => (typeof window !== 'undefined' ? window : null);
const D = () => (typeof document !== 'undefined' ? document : null);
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
  const doc = D(),
    win = W();
  if (!doc?.referrer) return '';
  const ref = doc.referrer.toLowerCase();
  const currentHost = (win?.location?.hostname || '').toLowerCase();
  let refHost = '';
  try {
    refHost = new URL(doc.referrer).hostname.toLowerCase();
    if (refHost === currentHost || PROD_HOST_RE.test(refHost)) return '';
  } catch (_) {
    if (currentHost && ref.startsWith(win.location.origin)) return '';
  }

  for (const entry of 'google:google.|instagram:$,instagr.am|tiktok:$|youtube:$,youtu.be|twitter:$,t.co,x.com|facebook:$,fb.com,fb.me|threads:threads.net|whatsapp:whatsapp,wa.me|reddit:$,redd.it|linkedin:$,lnkd.in|telegram:telegram.org,t.me|discord:$,discord.gg|bing:$|yahoo:yahoo.co|duckduckgo:$|pinterest:$,pin.it'.split(
    '|'
  )) {
    const [src, pats] = entry.split(':');
    if (
      pats
        .split(',')
        .some((p) => ((p = p === '$' ? `${src}.com` : p), refHost.includes(p) || ref.includes(p)))
    )
      return src;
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

const readRawParam = (key, hashFirst, loc = W()?.location || null) => {
  try {
    if (!loc) return null;
    const g = (s) => new URLSearchParams(s || '').get(key);
    const h = (loc.hash || '').replace(/^#/, '');
    return hashFirst ? (g(h) ?? g(loc.search)) : (g(loc.search) ?? g(h));
  } catch (_) {
    return null;
  }
};

export const readRawChallengeParam = (loc) => readRawParam('c', true, loc);

export const readRawOpenChallengeParam = (loc) => readRawParam('oc', false, loc);

/**
 * Captures and returns non-identifying landing campaign attribution
 * (urlSource, utmMedium, utmCampaign, utmContent, utmTerm) in tab-scoped sessionStorage.
 * Never writes storage when consent is explicitly denied.
 */
function getAttributionContext() {
  const loc = W()?.location;
  if (!loc || FootyConsent.getConsent() === 'denied') return emptyAttr();
  try {
    const params = new URLSearchParams(loc.search);
    const g = (k) => params.get(k);
    let explicitUrlSource = trimLow(g('utm_source') || g('ref') || g('source') || g('referrer'));
    if (!explicitUrlSource) {
      const hit = 'gclid:google_ads,fbclid:facebook,ttclid:tiktok,twclid:twitter,msclkid:bing'
        .split(',')
        .map((p) => p.split(':'))
        .find(([k]) => g(k));
      if (hit) explicitUrlSource = hit[1];
    }

    const prevStoredSource = readAttributionStorage('fa_url_source');
    const refSource = resolveReferrerSource();
    let urlSource = explicitUrlSource || prevStoredSource || refSource;
    let isChallengeFallback = false;
    if (!urlSource) {
      const rawC = readRawChallengeParam();
      const rawOc = !rawC && readRawOpenChallengeParam();
      if (rawC && rawC.length % 4 !== 1 && /^[A-Za-z0-9_-]{1,200}$/.test(rawC)) {
        urlSource = 'challenge_link';
        isChallengeFallback = true;
      } else if (rawOc && /^[a-z0-9_-]{6,24}$/i.test(rawOc.trim())) {
        urlSource = 'open_challenge_link';
        isChallengeFallback = true;
      }
    }
    if (urlSource) writeAttributionStorage('fa_url_source', urlSource);

    const sourceChanged =
      explicitUrlSource && prevStoredSource && explicitUrlSource !== prevStoredSource;
    const syncUtm = (k, raw = g(k)) => {
      const val = trimLow(raw);
      const sk = `fa_${k}`;
      return val || sourceChanged
        ? (writeAttributionStorage(sk, val), val)
        : readAttributionStorage(sk);
    };

    const resolvedMedium =
      g('utm_medium') ||
      (isChallengeFallback && !readAttributionStorage('fa_utm_medium') ? 'social_share' : '');

    return {
      urlSource,
      utmMedium: syncUtm('utm_medium', resolvedMedium),
      utmCampaign: syncUtm('utm_campaign'),
      utmContent: syncUtm('utm_content'),
      utmTerm: syncUtm('utm_term'),
    };
  } catch (_) {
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

export const getVisitorId = () =>
  getOrCreateStorageId(
    typeof localStorage !== 'undefined' ? localStorage : null,
    'footy_visitor_id',
    'v_'
  );

export const getSessionId = () =>
  getOrCreateStorageId(getSessionStorage(), 'footy_session_id', 's_');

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

const getPathname = () => {
  const p = W()?.location?.pathname;
  return typeof p === 'string' ? p : '';
};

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

const isEsPath = (p) => p === '/es' || p.startsWith('/es/');

export function getActiveGameMetadata() {
  const path = getPathname();
  const gameIdMatch = path.match(/\/games\/([a-zA-Z0-9_-]+?)(?:_(?:d|p)\d+)?\.html/);
  const locale = isEsPath(path) ? 'es' : 'en';

  let gameId = gameIdMatch ? gameIdMatch[1] : '';
  let leagueId = '';
  let parsedLeague = null;
  if (gameIdMatch) {
    if (!/_(?:p|d)\d+\.html$/i.test(path)) {
      const win = W();
      const search = win?.location?.search || '';
      if (typeof search === 'string' && search.includes('league=')) {
        let sp = null;
        try {
          sp = new URLSearchParams(search);
          leagueId = normalizeLeagueId(sp.get('league'));
        } catch (_) {}
        if (leagueId) {
          const lm = win.FootyLeagueMode;
          if (lm?.parseLeagueParams) {
            parsedLeague = lm.parseLeagueParams(search, path, gameId);
            if (!parsedLeague) leagueId = '';
          } else if (
            win.FootyUI?.hasPendingLeagueParam &&
            !win.FootyUI.hasPendingLeagueParam(search, path, gameId)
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
    const body = D()?.body || null;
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
  const win = W();
  if (win) {
    puzzleNum =
      win.PUZZLE_NUMBER ?? (typeof PUZZLE_NUMBER !== 'undefined' ? PUZZLE_NUMBER : puzzleNum);
    puzzleId = win.PUZZLE_ID ?? (typeof PUZZLE_ID !== 'undefined' ? PUZZLE_ID : puzzleId);
  }
  puzzleId ||= puzzleNum;
  const al = win?.FootyLeagueMode?.active;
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
  if (isEsPath(getPathname())) return 'es';
  const docLang = trimLow(D()?.documentElement?.lang);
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
const SOLO_GAMEPLAY_EVENTS = new Set(['game_start', ...GAME_START_TRIGGER_EVENTS]);

export function isPassAndPlayActive() {
  try {
    return Boolean(W()?.FootyPassAndPlay?.isActive?.());
  } catch (_) {
    return false;
  }
}
const NAVIGATION_EVENTS = new Set(
  'lobby_game_click,next_game_cta_click,all_done_hub_cta_click,league_next_puzzle_cta_click,league_hub_cta_click,league_daily_cta_click,archive_replay_click,game_suggestion_click,language_switch_click,content_cta_click,press_kit_download,outbound_social_click,pass_and_play_switch_game'.split(
    ','
  )
);
const PRE_CONSENT_QUEUE_MAX = 20;
const PRE_CONSENT_QUEUE_KEY = 'fa_pre_consent_queue';
const PROTECTED_PRE_CONSENT_EVENTS = new Set(
  'page_view,game_start,game_end,challenge_link_opened,challenge_completed,challenge_link_invalid,share,var_appeal,var_decision,var_error,give_up,how_to_play_auto_open'.split(
    ','
  )
);
const isProtectedPreConsent = (e) => {
  const name = String(e || '');
  return (
    PROTECTED_PRE_CONSENT_EVENTS.has(e) ||
    name.startsWith('open_challenge_') ||
    name.startsWith('pass_and_play_')
  );
};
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
let replayingOffline = false;
let replayingPriorPreConsent = false;
let preConsentHydrated = false;

const clearPreConsentStorage = () => withSession((s) => s.removeItem(PRE_CONSENT_QUEUE_KEY));

const persistPreConsentQueue = () =>
  preConsentQueue.length
    ? withSession((s) =>
        s.setItem(
          PRE_CONSENT_QUEUE_KEY,
          JSON.stringify(preConsentQueue.map((q) => [q.eventName, q.params, q.timestamp]))
        )
      )
    : clearPreConsentStorage();

function hydratePreConsentQueue() {
  if (preConsentHydrated) return;
  preConsentHydrated = true;
  const raw = withSession((s) => s.getItem(PRE_CONSENT_QUEUE_KEY));
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const loaded = [];
    for (const it of parsed.slice(0, PRE_CONSENT_QUEUE_MAX)) {
      const [ev, p, ts] = Array.isArray(it) ? it : [];
      if (typeof ev === 'string' && ev) {
        loaded.push({
          eventName: ev,
          params: p && typeof p === 'object' ? { ...p } : {},
          timestamp: typeof ts === 'string' ? ts : new Date().toISOString(),
          fromPriorPage: true,
        });
      }
    }
    if (loaded.length) preConsentQueue.unshift(...loaded);
  } catch (_) {}
}

const getUtf8ByteLength = (s) => {
  if (typeof s !== 'string') return 0;
  try {
    return encodeURIComponent(s).replace(/%../g, 'x').length;
  } catch (_) {
    return s.length * 3;
  }
};

const batchBytes = (events) => getUtf8ByteLength(serializeBatchEnvelope(events));

function canDispatchAnalytics() {
  if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) return false;
  const loc = W()?.location;
  if (loc) {
    const { hostname: host, pathname: path } = loc;
    if (!PROD_HOST_RE.test(host) || path.includes('/templates/') || path.endsWith('_template.html'))
      return false;
  }
  return true;
}

function serializeBatchEnvelope(events) {
  return JSON.stringify({
    type: 'analytics_batch',
    action: 'analytics_batch',
    events,
  });
}

const overBatchCap = (arr) =>
  arr.length > BATCH_SERVER_MAX_EVENTS || batchBytes(arr) > BATCH_MAX_BYTES;

function clearBatchFlushTimer() {
  if (batchFlushTimer !== null) {
    if (typeof clearTimeout === 'function') clearTimeout(batchFlushTimer);
    batchFlushTimer = null;
  }
}

function dispatchBatchPayload(serializedPayload, useBeacon) {
  if (useBeacon && typeof navigator !== 'undefined' && navigator.sendBeacon) {
    try {
      if (navigator.sendBeacon(FEEDBACK_WEBHOOK_URL, serializedPayload)) return;
    } catch (_) {}
  }
  if (typeof fetch !== 'function') return;
  fetch(FEEDBACK_WEBHOOK_URL, {
    method: 'POST',
    mode: 'no-cors',
    keepalive: true,
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: serializedPayload,
  }).catch((err) => console.error('Track:', err));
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

  if (
    FootyConsent.getConsent() !== 'granted' ||
    !outboundBatchQueue.length ||
    !canDispatchAnalytics()
  ) {
    outboundBatchQueue.length = 0;
    return 0;
  }

  const pending = outboundBatchQueue.splice(0);
  let sentChunks = 0,
    chunk = [];
  const send = (c) => (dispatchBatchPayload(serializeBatchEnvelope(c), useBeacon), sentChunks++);
  for (const item of pending) {
    if (chunk.length && overBatchCap([...chunk, item])) {
      send(chunk);
      chunk = [item];
    } else {
      chunk.push(item);
    }
  }
  if (chunk.length) send(chunk);
  return sentChunks;
}

export function withBatchHold(fn, { flushOnExit = true } = {}) {
  batchHoldDepth++;
  try {
    return fn();
  } finally {
    batchHoldDepth = Math.max(0, batchHoldDepth - 1);
    if (!batchHoldDepth && flushOnExit && outboundBatchQueue.length) {
      flushAnalyticsBatch({ useBeacon: pendingBatchUseBeacon });
    }
  }
}

export function bindAnalyticsFlushListeners() {
  if (hasBoundAnalyticsFlushListeners) return;
  hasBoundAnalyticsFlushListeners = true;
  const flush = () => flushAnalyticsBatch({ useBeacon: true });
  const doc = D();
  doc?.addEventListener?.('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') flush();
  });
  W()?.addEventListener?.('pagehide', flush);
}

function enqueueAnalyticsEvent(payload, { useBeacon = false, forceFlush = false } = {}) {
  if (useBeacon) pendingBatchUseBeacon = true;
  if (outboundBatchQueue.length && overBatchCap([...outboundBatchQueue, payload])) {
    flushAnalyticsBatch({ useBeacon: pendingBatchUseBeacon });
  }
  outboundBatchQueue.push(payload);
  const limit = batchHoldDepth > 0 ? BATCH_SERVER_MAX_EVENTS : BATCH_MAX_COUNT;
  if (
    (batchHoldDepth <= 0 && forceFlush) ||
    outboundBatchQueue.length >= limit ||
    batchBytes(outboundBatchQueue) >= BATCH_MAX_BYTES
  ) {
    flushAnalyticsBatch({ useBeacon: useBeacon || pendingBatchUseBeacon });
    return;
  }
  if (batchHoldDepth <= 0 && batchFlushTimer === null && typeof setTimeout === 'function') {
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
  const qKey = 'playmaker_offline_telemetry_queue';
  if (c === 'denied') {
    try {
      localStorage.removeItem(qKey);
    } catch (_) {}
    return 0;
  }
  if (c !== 'granted' || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 0;
  let items;
  try {
    const raw = localStorage.getItem(qKey);
    if (!raw) return 0;
    localStorage.removeItem(qKey);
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
    const origin = W()?.location?.origin || '';
    replayingOffline = true;
    try {
      for (const it of valid) {
        const p = {
          ...(it.params && typeof it.params === 'object' ? it.params : null),
          gameId: it.gameId || 'offline',
          puzzleNum: typeof it.puzzleNum === 'number' ? it.puzzleNum : 0,
          puzzleId: typeof it.puzzleId === 'number' ? it.puzzleId : 0,
          isBackInTime: false,
        };
        if (it.url || origin) {
          p.url = it.url || `${origin}${it.locale === 'es' ? '/es' : ''}/offline.html`;
        }
        if (it.locale) p.locale = it.locale;
        if (it.display_mode) p.display_mode = it.display_mode;
        trackEvent(it.eventName, p, it.timestamp);
      }
    } finally {
      replayingOffline = false;
    }
  });
  return valid.length;
}

export function clearPreConsentEvents() {
  preConsentQueue.length = 0;
  hasQueuedPageView = hasQueuedGameStart = false;
  preConsentHydrated = true;
  clearPreConsentStorage();
}

export function flushPreConsentEvents() {
  if (FootyConsent.getConsent() !== 'granted') return;
  hydratePreConsentQueue();
  clearPreConsentStorage();
  if (!preConsentQueue.length) return;
  const queued = preConsentQueue.splice(0);
  hasQueuedPageView = hasQueuedGameStart = false;
  withBatchHold(() => {
    for (const item of queued) {
      replayingPriorPreConsent = Boolean(item.fromPriorPage);
      try {
        trackEvent(item.eventName, item.params, item.timestamp);
      } finally {
        replayingPriorPreConsent = false;
      }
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

const toggleStartListeners = (method) => {
  const doc = D();
  doc?.[method]?.('click', detectGameStart, true);
  doc?.[method]?.('keydown', detectGameStart, true);
};
export const detachGameStartListeners = () => toggleStartListeners('removeEventListener');

export function trackEvent(eventName, params = {}, queuedTimestamp = '') {
  if (SOLO_GAMEPLAY_EVENTS.has(eventName) && isPassAndPlayActive()) {
    return;
  }
  params = params && typeof params === 'object' ? params : {};
  if (heldEvents) {
    heldEvents.push([eventName, { ...params }, queuedTimestamp]);
    return;
  }
  const consent = FootyConsent.getConsent();
  if (consent !== 'granted') {
    if (consent === 'denied') {
      preConsentHydrated = true;
      clearPreConsentStorage();
    } else if (consent === null) {
      hydratePreConsentQueue();
      const isPageView = eventName === 'page_view';
      const isStart = eventName === 'game_start';
      if (isPageView && (hasQueuedPageView || runtimeState.hasTrackedPageView)) return;
      if (isStart && (hasQueuedGameStart || runtimeState.hasTrackedGameStart)) return;
      if (preConsentQueue.length >= PRE_CONSENT_QUEUE_MAX) {
        if (!isProtectedPreConsent(eventName)) return;
        const i = preConsentQueue.findIndex((q) => !isProtectedPreConsent(q.eventName));
        if (i < 0) return;
        preConsentQueue.splice(i, 1);
      }
      const qp = { ...params },
        qm = getActiveGameMetadata();
      qp.gameId ||= qp.game_id || qm.gameId;
      qp.puzzleNum ??= qp.puzzle_num ?? qm.puzzleNum;
      qp.puzzleId ??= qp.contentPuzzleId ?? qm.puzzleId;
      qp.isBackInTime ??= qm.isBackInTime;
      preConsentQueue.push({
        eventName,
        params: qp,
        timestamp: queuedTimestamp || new Date().toISOString(),
      });
      persistPreConsentQueue();
      if (isPageView) hasQueuedPageView = true;
      if (isStart) hasQueuedGameStart = true;
    }
    return;
  }

  if (!canDispatchAnalytics()) return;

  if (eventName === 'page_view') {
    if (runtimeState.hasTrackedPageView) return;
    runtimeState.hasTrackedPageView = true;
  }

  if (eventName === 'game_start') {
    if (!replayingPriorPreConsent) {
      if (runtimeState.hasTrackedGameStart) return;
      runtimeState.hasTrackedGameStart = true;
      detachGameStartListeners();
    }
  } else if (
    !replayingPriorPreConsent &&
    GAME_START_TRIGGER_EVENTS.has(eventName) &&
    !runtimeState.hasTrackedGameStart
  ) {
    const startParams = {};
    for (const k of 'gameId,puzzleNum,puzzleId,contentPuzzleId,locale,isBackInTime,league_id,is_replay'.split(
      ','
    )) {
      if (params[k] !== undefined) startParams[k] = params[k];
    }
    trackEvent('game_start', startParams, queuedTimestamp);
  }

  const isOff = replayingOffline;
  const meta = isOff
    ? { gameId: 'offline', puzzleNum: 0, puzzleId: 0, isBackInTime: false }
    : getActiveGameMetadata();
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
  const path = getPathname();
  for (const [k, v] of [
    ['guide', meta.gameId === 'guides' && resolveGuideSlug(path)],
    ['archive_date', meta.gameId === 'answers' && resolveArchiveDateSlug(path)],
    ['source', urlSource],
    ['method', params.method],
    ['hintType', hintType],
    ['hintText', hintText],
    ['duplicate', isDuplicate === true && 'true'],
  ]) {
    if (v && !extraDetails.includes(`${k}:`)) {
      extraDetails = extraDetails ? `${extraDetails} | ${k}: ${v}` : `${k}: ${v}`;
    }
  }

  const puzzleNum = params.puzzleNum ?? params.puzzle_num ?? meta.puzzleNum;
  const puzzleId = params.puzzleId ?? params.contentPuzzleId ?? meta.puzzleId ?? puzzleNum;

  let cleanEventUrl = (isOff && params.url) || window.location.href;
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
    referrer: D()?.referrer || '',
    method: params.method || '',
    shareUrl,
    timestamp: queuedTimestamp || new Date().toISOString(),
  };

  const EXTRA_EVENT_KEYS =
    'consent_status,from_game,to_game,daily_completed,target_status,sort_rank,card_status,days_ago,streak,is_returning_player,first_visit_date,days_since_last_visit,is_returning_day,arcade_streak,session_games_completed,source_locale,target_locale,is_auto_open,duration_ms,share_surface,challenge_result,challenge_id,solve_time_sec,challenger_solve_time_sec,league_id,setting,value,rarity_score,rarity_tier,rarest_pick,is_replay,tie_breaker,challenger_rarity,outcome_reason,platform,install_method,cached_game_count,league_pack,lives_per_player,winner,p1_score,p2_score,reason,round_number,entry_source,shot_clock_seconds'.split(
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
  const gtagFn = W()?.gtag;
  if (eventName !== 'page_view' && typeof gtagFn === 'function') {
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
      gtagFn('event', eventName, gtagParams);
    } catch (_) {
      // Ignore analytics dispatch errors
    }
  }

  enqueueAnalyticsEvent(payload, {
    useBeacon,
    forceFlush: eventName === 'game_end' || useBeacon,
  });
}

// Auto game start detection
function detectGameStart(e) {
  if (isPassAndPlayActive() || runtimeState.hasRestoredCompletedPuzzle) return;
  if (runtimeState.hasTrackedGameStart) return detachGameStartListeners();
  const sel =
    e?.type === 'keydown' ? '#guess-input' : e?.type === 'click' ? '#btn-more, #btn-less' : '';
  if (
    !sel ||
    typeof e.target?.closest !== 'function' ||
    isInteractiveControlDisabled(e.target.closest(sel))
  )
    return;
  const c = FootyConsent.getConsent();
  if (c === 'denied' || (c === null && hasQueuedGameStart)) return;
  trackEvent('game_start');
  if (runtimeState.hasTrackedGameStart) detachGameStartListeners();
}

export const bindGameStartListeners = () => toggleStartListeners('addEventListener');

// ── Language Switcher & Delegated CTA Tracking ───────────
let hasBoundDelegatedAnalyticsTracking = false;

function resolveLanguageSwitchTargetLocale(linkEl) {
  if (!linkEl) return '';
  const g = (n) => linkEl.getAttribute?.(n) ?? null;
  const exp = (dataAttr(linkEl, 'target-lang') || trimLow(g('hreflang') || g('lang'))).slice(0, 2);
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
const HEADER_PREV_RE = /^(?:nav-back|prev-puzzle)-btn$/;
const HEADER_NAV_RE = /^(?:nav-(?:back|front)|(?:prev|next)-puzzle)-btn$/;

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
  const o = Number(W()?.DAY_OFFSET);
  const cur = d ? +d[1] : Number.isFinite(o) && o >= 0 ? o : 0;
  return direction === 'prev' ? cur + 1 : Math.max(0, cur - 1);
}

function findClosestControl(target, selector) {
  if (!target) return null;
  if (typeof target.closest === 'function') return target.closest(selector);
  return findAncestor(target, (node) => {
    const tag = tagOf(node);
    if (selector === HEADER_ARCHIVE_NAV_SELECTOR) {
      return (tag === 'A' || tag === 'BUTTON') && HEADER_NAV_RE.test(node.id);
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
  const doc = D();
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
      const trackFrom = (ev, target, extra, rest) =>
        trackEvent(ev, { from_game: gId, target, extraDetails: extra, ...rest });
      const anchor = findClosestControl(target, 'a[href]');
      if (anchor) {
        if (hasCssClass(anchor, 'fa-suggestion-card') || anchor.matches?.('.fa-suggestion-card')) {
          return;
        }
        const href = getControlTargetHref(anchor);
        const social = resolveSocialPlatform(href);
        if (social) {
          return trackFrom(
            'outbound_social_click',
            social,
            `surface: ${gId} | platform: ${social}`,
            { method: 'outbound_social' }
          );
        }

        if (
          gId === 'lobby' &&
          findAncestor(anchor, (n) => /^explor[ae]-l(?:eagues|igas)$/.test(n.id))
        ) {
          const pn = '/' + href.replace(/^(?:https?:\/\/[^/?#]+)?\/+/i, '').split(/[?#]/)[0];
          const lg = normalizeLeagueId(pn.match(LEAGUE_PATH_RE)?.[1]);
          const gs = !lg && resolveGuideSlug(pn);
          const rt = !lg && !gs ? classifyNonGameRoute(pn) : '';
          const exploreTarget =
            lg ||
            (gs
              ? { 'juegos-wordle-futbol': 'football-wordle-games', 'como-jugar': 'how-to-play' }[
                  gs
                ] || gs
              : /^(?:leagues|trivia|answers)$/.test(rt)
                ? rt
                : '');
          if (exploreTarget) {
            return trackFrom('content_cta_click', exploreTarget, 'surface: lobby_explore', {
              method: 'lobby_explore_grid',
              ...(lg ? { league_id: lg } : {}),
            });
          }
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
            return trackFrom('content_cta_click', archiveTarget, `surface: ${surface}`, {
              method: 'archive_date_nav',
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
            return trackFrom(
              'press_kit_download',
              asset,
              `surface: marketing_press_kit | asset: ${asset}`,
              { method: 'download' }
            );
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
            return trackFrom(
              'content_cta_click',
              toGame,
              `surface: ${gId}_cta${toGame === 'lobby' ? ' | cta: lobby_hero' : ''}`,
              { to_game: toGame }
            );
          }
        }
      }

      if (!GAME_HREF_RE.test(getPathname())) return;

      const navControl = findClosestControl(target, HEADER_ARCHIVE_NAV_SELECTOR);
      if (!navControl || isHeaderArchiveControlInactive(navControl) || event?.__faArchiveTracked)
        return;
      if (event && typeof event === 'object') event.__faArchiveTracked = true;

      const dir = HEADER_PREV_RE.test(navControl.id) ? 'prev' : 'next';
      const daysAgo = resolveHeaderArchiveDaysAgo(navControl, dir);
      if (daysAgo <= 0) return;
      trackEvent('archive_replay_click', {
        game_id: gId,
        days_ago: daysAgo,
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
    const mkLink = (code, active, title) => {
      const up = code.toUpperCase();
      const label = active ? up : `<span lang="${code}">${up}</span>`;
      const cls = active
        ? 'bg-accent/20 text-accent font-bold shadow-sm'
        : 'text-on-surface-variant hover:text-white';
      return `<a href="${FootyI18n.getCounterpartUrl(code)}" onclick="FootyI18n.setLang('${code}')" data-target-lang="${code}" class="px-2 py-0.5 rounded transition-all ${cls}" title="${title}" hreflang="${code}">${label}</a>`;
    };
    container.innerHTML = `${mkLink('en', !isEs, FootyI18n.t('switch_to_en_title', 'Switch to English'))}<span class="text-white/20 text-[10px] select-none">|</span>${mkLink('es', isEs, FootyI18n.t('switch_to_es_title', 'Switch to Spanish'))}`;
    container.querySelectorAll?.('a')?.forEach?.((link) => {
      link?.addEventListener?.('click', (event) => handleLanguageSwitcherClick(link, event));
    });
  }
}
