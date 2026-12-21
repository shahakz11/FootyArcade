// Attribution, visitor/session tracking, analytics events, puzzle overrides, and language switcher
import { $id, FEEDBACK_WEBHOOK_URL } from './core.js';
import { normalizeStr } from './normalization.js';
import { runtimeState } from './state.js';
import { resolveIsBackInTime } from './registry.js';
import { FootyConsent } from './consent.js';

export const ATTRIBUTION_STORAGE_KEYS =
  'fa_url_source,fa_utm_medium,fa_utm_campaign,fa_utm_content,fa_utm_term'.split(',');

const getSessionStorage = () => (typeof sessionStorage !== 'undefined' ? sessionStorage : null);

export function readAttributionStorage(key) {
  try {
    return getSessionStorage()?.getItem(key) || '';
  } catch (e) {}
  return '';
}

export function writeAttributionStorage(key, value) {
  try {
    const s = getSessionStorage();
    if (s) value ? s.setItem(key, value) : s.removeItem(key);
  } catch (e) {}
}

export function clearAttributionStorage() {
  try {
    const s = getSessionStorage();
    if (s) ATTRIBUTION_STORAGE_KEYS.forEach((key) => s.removeItem(key));
  } catch (e) {}
}

export function resolveReferrerSource() {
  if (typeof document === 'undefined' || !document.referrer) return '';
  const ref = document.referrer.toLowerCase();
  const currentHost = ((window.location && window.location.hostname) || '').toLowerCase();

  let isInternal = false;
  let refHost = '';
  try {
    const refUrl = new URL(document.referrer);
    refHost = refUrl.hostname.toLowerCase();
    if (
      refHost === currentHost ||
      refHost === 'playmaker.best' ||
      refHost === 'www.playmaker.best'
    ) {
      isInternal = true;
    }
  } catch (e) {
    if (currentHost && window.location && ref.startsWith(window.location.origin)) {
      isInternal = true;
    }
  }

  if (isInternal) return '';

  for (const entry of 'google:google.|instagram:instagram.com,instagr.am|tiktok:tiktok.com|youtube:youtube.com,youtu.be|twitter:twitter.com,t.co,x.com|facebook:facebook.com,fb.com,fb.me|threads:threads.net|whatsapp:whatsapp,wa.me|reddit:reddit.com,redd.it|linkedin:linkedin.com,lnkd.in|telegram:telegram.org,t.me|discord:discord.com,discord.gg|bing:bing.com|yahoo:yahoo.co|duckduckgo:duckduckgo.com|pinterest:pinterest.com,pin.it'.split(
    '|'
  )) {
    const [src, pats] = entry.split(':');
    if (pats.split(',').some((p) => refHost.includes(p) || ref.includes(p))) return src;
  }

  return refHost ? refHost.replace(/^www\./, '') : '';
}

const emptyAttr = () => ({
  urlSource: '',
  utmMedium: '',
  utmCampaign: '',
  utmContent: '',
  utmTerm: '',
});

/**
 * Captures and returns non-identifying landing campaign attribution
 * (urlSource, utmMedium, utmCampaign, utmContent, utmTerm) in tab-scoped sessionStorage.
 * Never writes storage when consent is explicitly denied.
 */
export function getAttributionContext() {
  if (typeof window === 'undefined' || !window.location) {
    return emptyAttr();
  }
  if (typeof FootyConsent !== 'undefined' && FootyConsent.getConsent() === 'denied') {
    return emptyAttr();
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const rawSource =
      params.get('utm_source') ||
      params.get('ref') ||
      params.get('source') ||
      params.get('referrer');
    const rawMedium = params.get('utm_medium');
    const rawCampaign = params.get('utm_campaign');
    const rawContent = params.get('utm_content');
    const rawTerm = params.get('utm_term');

    let explicitUrlSource = rawSource?.trim().toLowerCase() || '';
    if (!explicitUrlSource) {
      const hit = 'gclid:google_ads,fbclid:facebook,ttclid:tiktok,twclid:twitter,msclkid:bing'
        .split(',')
        .map((p) => p.split(':'))
        .find(([k]) => params.get(k));
      if (hit) explicitUrlSource = hit[1];
    }

    const prevStoredSource = readAttributionStorage('fa_url_source');
    const refSource = resolveReferrerSource();
    let hasChallengeFallback = false;
    if (!explicitUrlSource && !prevStoredSource && !refSource) {
      const hashC = new URLSearchParams((window.location.hash || '').replace(/^#/, '')).get('c');
      if (
        typeof hashC === 'string' &&
        hashC.length > 0 &&
        hashC.length <= 200 &&
        hashC.length % 4 !== 1 &&
        /^[A-Za-z0-9_-]+$/.test(hashC)
      ) {
        hasChallengeFallback = true;
      }
    }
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
      if (raw && raw.trim()) {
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
      rawMedium ||
      (hasChallengeFallback && !readAttributionStorage('fa_utm_medium') ? 'social_share' : '');

    return {
      urlSource,
      utmMedium: syncUtm(resolvedMedium, 'fa_utm_medium'),
      utmCampaign: syncUtm(rawCampaign, 'fa_utm_campaign'),
      utmContent: syncUtm(rawContent, 'fa_utm_content'),
      utmTerm: syncUtm(rawTerm, 'fa_utm_term'),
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
const ROUTE_PREFIX_MAP = [
  ['guides', ['guides', 'guias']],
  ['leagues', ['leagues', 'ligas']],
  ['answers', ['answers', 'respuestas']],
  ['trivia', ['trivia']],
];
const STANDALONE_ROUTES = {
  contact: 'contact',
  'report-bug': 'report_bug',
  about: 'about',
  privacy: 'privacy',
  terms: 'terms',
  marketing: 'marketing',
  404: '404',
};

export function classifyNonGameRoute(pathname) {
  if (!pathname || typeof pathname !== 'string') return 'lobby';
  let normalized = pathname.trim().toLowerCase();
  if (!normalized) return 'lobby';
  if (!normalized.startsWith('/')) normalized = '/' + normalized;
  normalized = normalized.replace(/\/{2,}/g, '/');
  if (/^\/(?:index\.html|es(?:\/(?:index\.html)?)?)?$/.test(normalized)) return 'lobby';

  const stripped = normalized.startsWith('/es/') ? normalized.slice(3) : normalized;
  for (const [route, segs] of ROUTE_PREFIX_MAP) {
    if (segs.some((s) => stripped === `/${s}` || stripped.startsWith(`/${s}/`))) return route;
  }

  const key = stripped.replace(/\/+$/, '').replace(/^\/|\.html$/g, '');
  return STANDALONE_ROUTES[key] || 'lobby';
}

const getPathname = () =>
  typeof window !== 'undefined' && typeof window.location?.pathname === 'string'
    ? window.location.pathname
    : '';

function resolveGuideSlug(pathname) {
  const m = String(pathname || '')
    .trim()
    .toLowerCase()
    .match(/^\/(?:es\/guias|guides)\/([a-z0-9-]+)(?:\/|$)/);
  return m && m[1] !== 'index' ? m[1] : '';
}

const LEAGUE_SLUGS = new Set(
  'premier-league,la-liga,champions-league,serie-a,bundesliga,ligue-1,world-cup'.split(',')
);

function normalizeLeagueId(raw) {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  const mapped = s === 'mundial' ? 'world-cup' : s;
  return LEAGUE_SLUGS.has(mapped) ? mapped : '';
}

export function getActiveGameMetadata() {
  const path = getPathname();
  const gameIdMatch = path.match(/\/games\/([a-zA-Z0-9_-]+?)(?:_(?:d|p)\d+)?\.html/);
  const gameId = gameIdMatch ? gameIdMatch[1] : classifyNonGameRoute(path);
  const locale = path === '/es' || path.startsWith('/es/') ? 'es' : 'en';

  let leagueId = '';
  if (gameIdMatch) {
    if (!/_(?:p|d)\d+\.html$/i.test(path)) {
      const search =
        typeof window !== 'undefined' && typeof window.location?.search === 'string'
          ? window.location.search
          : '';
      if (search.includes('league=')) {
        try {
          leagueId = normalizeLeagueId(new URLSearchParams(search).get('league'));
        } catch (_) {}
        if (
          leagueId &&
          window.FootyLeagueMode?.parseLeagueParams &&
          !window.FootyLeagueMode.parseLeagueParams(search, path, gameId)
        ) {
          leagueId = '';
        }
      }
    }
  } else {
    const hubMatch = path.match(/^\/(?:es\/ligas|leagues)\/([a-z0-9-]+)(?:\/|$)/i);
    if (hubMatch) leagueId = normalizeLeagueId(hubMatch[1]);
  }

  let puzzleNum = 0;
  let puzzleId = 0;
  const permMatch = path.match(/_p(\d+)\.html$/);
  if (permMatch) {
    puzzleNum = parseInt(permMatch[1], 10);
  }
  const numMatch = ($id('puzzle-badge')?.textContent || '').match(/#(\d+)/);
  if (numMatch) puzzleNum = parseInt(numMatch[1], 10);
  if (typeof window !== 'undefined') {
    puzzleNum =
      window.PUZZLE_NUMBER ?? (typeof PUZZLE_NUMBER !== 'undefined' ? PUZZLE_NUMBER : puzzleNum);
    puzzleId = window.PUZZLE_ID ?? (typeof PUZZLE_ID !== 'undefined' ? PUZZLE_ID : puzzleId);
  }
  if (!puzzleId) {
    puzzleId = puzzleNum;
  }
  const al = typeof window !== 'undefined' && window.FootyLeagueMode?.active;
  const leagueSlug =
    al?.slug && (!al.gameId || al.gameId === gameId) ? String(al.slug).trim().toLowerCase() : '';
  const isBackInTime = resolveIsBackInTime(path, gameId, puzzleNum);
  return { gameId, isBackInTime, locale, puzzleNum, puzzleId, league_id: leagueId, leagueSlug };
}

export function getActiveLocale(params = {}) {
  if (params && typeof params.locale === 'string' && params.locale.trim()) {
    return params.locale.trim().toLowerCase();
  }
  try {
    if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function') {
      const lang = FootyI18n.getLang();
      if (lang) return String(lang).trim().toLowerCase();
    }
  } catch (_) {}
  const p = getPathname();
  if (p === '/es' || p.startsWith('/es/')) return 'es';
  const docLang =
    typeof document !== 'undefined' ? String(document.documentElement?.lang || '').trim() : '';
  if (docLang) return docLang.toLowerCase().slice(0, 2);
  return 'en';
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
  'lobby_game_click,next_game_cta_click,all_done_hub_cta_click,league_next_puzzle_cta_click,league_hub_cta_click,archive_replay_click,game_suggestion_click,language_switch_click,content_cta_click,press_kit_download,outbound_social_click'.split(
    ','
  )
);
const PRE_CONSENT_QUEUE_MAX = 20;
const preConsentQueue = [];
let hasQueuedGameStart = false;

export function clearPreConsentEvents() {
  preConsentQueue.length = 0;
  hasQueuedGameStart = false;
}

export function flushPreConsentEvents() {
  if (FootyConsent.getConsent() !== 'granted' || !preConsentQueue.length) return;
  const queued = preConsentQueue.splice(0, preConsentQueue.length);
  hasQueuedGameStart = false;
  for (const item of queued) {
    if (item.eventName === 'page_view' && runtimeState.hasTrackedPageView) continue;
    if (item.eventName === 'game_start' && runtimeState.hasTrackedGameStart) continue;
    trackEvent(item.eventName, item.params, item.timestamp);
  }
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
  const consent = FootyConsent.getConsent();
  if (consent !== 'granted') {
    if (consent === null && eventName !== 'page_view') {
      const isStart = eventName === 'game_start';
      if (isStart && (hasQueuedGameStart || runtimeState.hasTrackedGameStart)) return;
      if (preConsentQueue.length >= PRE_CONSENT_QUEUE_MAX) {
        if (!isStart && eventName !== 'game_end') return;
        const i = preConsentQueue.findIndex(
          (q) => q.eventName !== 'game_start' && q.eventName !== 'game_end'
        );
        if (i < 0) return;
        preConsentQueue.splice(i, 1);
      }
      preConsentQueue.push({
        eventName,
        params: params && typeof params === 'object' ? { ...params } : {},
        timestamp: new Date().toISOString(),
      });
      if (isStart) hasQueuedGameStart = true;
    }
    return;
  }

  if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) {
    return;
  }

  params = params && typeof params === 'object' ? params : {};

  if (typeof window !== 'undefined' && window.location) {
    const host = window.location.hostname;
    const path = window.location.pathname;

    // Only track production events from the official domain
    if (host !== 'playmaker.best' && host !== 'www.playmaker.best') {
      return;
    }

    // Never track template files or invalid paths
    if (path.includes('/templates/') || path.endsWith('_template.html')) {
      return;
    }
  }

  if (eventName === 'page_view') {
    runtimeState.hasTrackedPageView = true;
  }

  if (eventName === 'game_start') {
    if (runtimeState.hasTrackedGameStart) {
      return;
    }
    runtimeState.hasTrackedGameStart = true;
    detachGameStartListeners();
  } else if (GAME_START_TRIGGER_EVENTS.has(eventName) && !runtimeState.hasTrackedGameStart) {
    const startParams = {};
    for (const k of 'gameId,puzzleNum,puzzleId,contentPuzzleId,locale,isBackInTime,league_id'.split(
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

  const isDuplicate = params.isDuplicate ?? params.is_duplicate;
  const hintType = params.hintType ?? params.hint_type;
  const hintText = params.hintText ?? params.hint_text;

  let extraDetails = params.extraDetails || '';
  const addDetail = (k, v) => {
    if (v && !extraDetails.includes(`${k}:`)) {
      extraDetails = extraDetails ? `${extraDetails} | ${k}: ${v}` : `${k}: ${v}`;
    }
  };
  if (meta.gameId === 'guides') addDetail('guide', resolveGuideSlug(getPathname()));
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
    'consent_status,from_game,to_game,daily_completed,target_status,sort_rank,card_status,days_ago,streak,is_returning_player,source_locale,target_locale,is_auto_open,duration_ms,share_surface,challenge_result,league_id,setting,value'.split(
      ','
    );
  if (shareChannel) payload.shareChannel = shareChannel;
  if (shareSurface) payload.share_surface = shareSurface;
  for (const k of EXTRA_EVENT_KEYS) {
    if (params[k] !== undefined) payload[k] = params[k];
  }
  if (payload.league_id === undefined) {
    const fallbackLeague = params.leagueId !== undefined ? params.leagueId : meta.league_id;
    if (fallbackLeague) payload.league_id = fallbackLeague;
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
      const gtagParams = {
        game_id: payload.gameId,
        puzzle_id: payload.puzzleId,
        puzzle_num: payload.puzzleNum,
        won: payload.won,
        outcome: payload.outcome,
        locale: payload.locale,
        score: payload.score,
        max_score: payload.maxScore,
        lives: payload.lives,
        is_correct: payload.isCorrect,
        is_back_in_time: payload.isBackInTime,
        traffic_source: payload.trafficSource,
        method: payload.method,
        extra_details: payload.extraDetails,
      };
      for (const pair of 'step:step,target:target,isDuplicate:is_duplicate,hintType:hint_type,hintText:hint_text,utmMedium:utm_medium:1,utmCampaign:utm_campaign:1,utmContent:utm_content:1,utmTerm:utm_term:1,shareChannel:share_channel:1,shareUrl:share_url:1'.split(
        ','
      )) {
        const [pk, gk, truthy] = pair.split(':');
        if (truthy ? payload[pk] : payload[pk] !== undefined) gtagParams[gk] = payload[pk];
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

  const serializedPayload = JSON.stringify(payload);
  if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      if (navigator.sendBeacon(FEEDBACK_WEBHOOK_URL, serializedPayload)) {
        return;
      }
    } catch (beaconErr) {
      // Fall back to keepalive fetch
    }
  }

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
    ? String(ov.puzzleId)
    : nonEmpty(ov.puzzleNum)
      ? String(ov.puzzleNum)
      : '';
  const sanitized = {
    gameId: t(ov.gameId, 64),
    puzzleNum: Number.isFinite(Number(ov.puzzleNum)) ? parseInt(ov.puzzleNum, 10) : 0,
    puzzleId: t(rawPuzzleId, 120),
    player_name: t(ov.player_name, 150),
    stat: t(ov.stat, 120),
    fee_amount: Number(ov.fee_amount) || 0,
    year: t(ov.year, 32),
    from_club: t(ov.from_club, 120),
    to_club: t(ov.to_club, 120),
    club: t(ov.club, 120),
    goals: toInt(ov.goals),
    appearances: t(ov.appearances, 32),
    nationality: t(ov.nationality, 80),
    reason: t(ov.reason, 400),
    step_number: toInt(ov.step_number),
    player_id: nonEmpty(ov.player_id) ? t(String(ov.player_id), 64) : null,
  };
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
  let num = parseInt(ov.step_number, 10) || 0;
  if (num <= 0) {
    const m = `${ov.reason || ''} ${ov.stat || ''}`.match(/step\s*(\d+)/i);
    if (m) num = parseInt(m[1], 10) || 0;
  }
  if (num > 0) {
    const step = steps.find((s) => Number(s.step_number) === num) || steps[num - 1];
    return step ? [step] : [];
  }
  if (opts && opts.matchNationality && ov.nationality) {
    const nat = String(ov.nationality).trim().toLowerCase();
    if (nat) {
      return steps.filter(
        (s) => s.nationality && String(s.nationality).trim().toLowerCase() === nat
      );
    }
  }
  return [];
}

export function resolveOverridePlayerId(ov, list, opts) {
  if (!ov || typeof ov !== 'object') return null;
  const idOf = (v) => {
    const s = v == null ? '' : String(v).trim();
    return s && s !== '0' ? (typeof v === 'string' ? s : v) : null;
  };
  let id = idOf(ov.player_id);
  if (id !== null) return id;

  const raw = ov.player_name ? String(ov.player_name).trim() : '';
  const name = normalizeStr(raw);
  if (!name) return null;

  const nat = normalizeStr(opts?.nationality || ov.nationality || '');
  const scan = (arr) => {
    let first = null;
    for (const p of arr || []) {
      const pid = p && idOf(p.player_id);
      if (pid === null || normalizeStr(p.Name || p.name || '') !== name) continue;
      if (!nat || normalizeStr(p.Nationality || p.nationality || '') === nat) return pid;
      if (first === null) first = pid;
    }
    return first;
  };

  if ((id = scan(list)) !== null) return id;
  const cat = opts?.catalog || (typeof window !== 'undefined' && window.FootyUI?.FootyCatalog);
  if (!cat) return null;
  if (nat && cat.getLoadedItems && (id = scan(cat.getLoadedItems('players'))) !== null) return id;
  return cat.findCached ? idOf(cat.findCached('players', raw)?.player_id) : null;
}

export function upsertOverridePlayer(pool, ov, defaults) {
  if (!Array.isArray(pool) || !ov || !ov.player_name) return false;
  const name = ov.player_name;
  const normName = normalizeStr(name);
  if (pool.some((p) => normalizeStr(p && p.Name) === normName)) return false;
  pool.push(
    Object.assign(
      {
        player_id: ov.player_id != null && ov.player_id !== '' ? ov.player_id : null,
        Name: name,
        Nationality: ov.nationality || '',
        Position: 'Player',
      },
      defaults
    )
  );
  return true;
}

export async function syncPuzzleOverrides(gameId, puzzleIdOrNum, onApply) {
  const puzzleKey =
    puzzleIdOrNum !== undefined && puzzleIdOrNum !== null ? String(puzzleIdOrNum).trim() : '';
  if (!gameId || !puzzleKey || puzzleKey === '0' || !FEEDBACK_WEBHOOK_URL) return;

  const cacheKey = `fa_overrides_${gameId}_${puzzleKey}`;
  const cacheTimeKey = `fa_overrides_time_${gameId}_${puzzleKey}`;
  const now = Date.now();

  // 1. Check local cache (valid for 15 minutes)
  let hasFreshCache = false;
  let cachedOverrides = [];
  try {
    const cached = localStorage.getItem(cacheKey);
    const cachedTime = parseInt(localStorage.getItem(cacheTimeKey) || '0', 10);
    if (cached && cachedTime > 0 && now - cachedTime < 15 * 60 * 1000) {
      const rawParsed = JSON.parse(cached);
      if (Array.isArray(rawParsed)) {
        cachedOverrides = sanitizeOverrideList(rawParsed, puzzleKey);
        hasFreshCache = true;
      }
    }
  } catch (e) {}

  if (hasFreshCache) {
    if (cachedOverrides.length > 0 && typeof onApply === 'function') {
      try {
        onApply(cachedOverrides);
      } catch (applyErr) {
        console.debug('Overrides:', applyErr);
      }
    }
    return;
  }

  // 2. Fetch fresh overrides from Apps Script backend
  try {
    const encodedPuzzle = encodeURIComponent(puzzleKey);
    const url = `${FEEDBACK_WEBHOOK_URL}?action=get_overrides&gameId=${encodeURIComponent(gameId)}&puzzleId=${encodedPuzzle}&puzzleNum=${encodedPuzzle}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      if (data.status === 'success' && Array.isArray(data.overrides)) {
        const sanitizedOverrides = sanitizeOverrideList(data.overrides, puzzleKey);
        try {
          localStorage.setItem(cacheKey, JSON.stringify(sanitizedOverrides));
          localStorage.setItem(cacheTimeKey, now.toString());
        } catch (storageErr) {}
        if (sanitizedOverrides.length > 0 && typeof onApply === 'function') {
          onApply(sanitizedOverrides);
        }
      }
    }
  } catch (err) {
    // Non-blocking background sync
    console.debug('Overrides sync:', err);
  }
}

// Auto game start detection
export function detectGameStart(e) {
  if (runtimeState.hasTrackedGameStart) {
    detachGameStartListeners();
    return;
  }
  if (runtimeState.hasRestoredCompletedPuzzle) return;
  if (!e || !e.target || typeof e.target.closest !== 'function') return;

  const isGuessInputKeydown =
    e.type === 'keydown' && !isInteractiveControlDisabled(e.target.closest('#guess-input'));
  const isEnabledRevealClick =
    e.type === 'click' &&
    !isInteractiveControlDisabled(e.target.closest('button[onclick*="reveal"]'));

  if (!isGuessInputKeydown && !isEnabledRevealClick) return;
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
  const getAttr = (name) => linkEl.getAttribute?.(name) ?? null;
  const explicit =
    getAttr('data-target-lang') ||
    linkEl.dataset?.targetLang ||
    getAttr('hreflang') ||
    getAttr('lang');
  if (explicit) {
    const norm = String(explicit).trim().toLowerCase().slice(0, 2);
    if (norm === 'en' || norm === 'es') return norm;
  }
  const onclickMatch = String(getAttr('onclick') || '').match(/setLang\(\s*['"](en|es)['"]\s*\)/i);
  if (onclickMatch) return onclickMatch[1].toLowerCase();
  if (/(?:^|\/)es(?:\/|$)/i.test(String(getAttr('href') || linkEl.href || ''))) return 'es';
  const text = String(linkEl.textContent || '')
    .trim()
    .toLowerCase();
  if (text === 'es' || text === 'en') return text;
  return getActiveLocale() === 'es' ? 'en' : 'es';
}

function handleLanguageSwitcherClick(linkEl, event) {
  if (!linkEl) return;
  if (event && event.__faLangSwitchTracked) return;
  if (event && typeof event === 'object') {
    event.__faLangSwitchTracked = true;
  }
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
  const tag = String(el.tagName || '').toUpperCase();
  const getAttr = (name) => el.getAttribute?.(name) ?? null;
  const raw =
    tag === 'A'
      ? (getAttr('href') ?? el.href)
      : (getAttr('data-href') ?? el.dataset?.href ?? getAttr('href'));
  return String(raw ?? '').trim();
}

function isHeaderArchiveControlInactive(el) {
  if (!el || isInteractiveControlDisabled(el)) return true;
  if (el.hidden === true || el.hasAttribute?.('hidden')) return true;
  if (hasCssClass(el, 'hidden') || hasCssClass(el, 'pointer-events-none')) return true;
  if (String(el.tagName || '').toUpperCase() === 'A') {
    const href = getControlTargetHref(el);
    if (!href || href === '#' || /^javascript:/i.test(href)) return true;
  }
  return false;
}

function resolveHeaderArchiveDaysAgo(control, direction) {
  const targetHref = getControlTargetHref(control);
  const dTargetMatch = targetHref.match(/_d(\d+)\.html(?:[?#].*)?$/i);
  if (dTargetMatch) return parseInt(dTargetMatch[1], 10);
  if (
    direction === 'next' &&
    targetHref &&
    /(?:^|\/)(?:es\/)?(?:games\/)?[a-zA-Z0-9_-]+\.html(?:[?#].*)?$/i.test(targetHref) &&
    !/_(?:d|p)\d+\.html(?:[?#].*)?$/i.test(targetHref)
  ) {
    return 0;
  }

  const dCurrentMatch = getPathname().match(/_d(\d+)\.html$/i);
  let currentOffset = 0;
  if (dCurrentMatch) {
    currentOffset = parseInt(dCurrentMatch[1], 10);
  } else if (
    typeof window !== 'undefined' &&
    window.DAY_OFFSET != null &&
    window.DAY_OFFSET !== ''
  ) {
    const parsedOffset = Number(window.DAY_OFFSET);
    if (Number.isFinite(parsedOffset) && parsedOffset >= 0) currentOffset = parsedOffset;
  }
  return direction === 'prev' ? currentOffset + 1 : Math.max(0, currentOffset - 1);
}

function findClosestControl(target, selector) {
  if (!target) return null;
  if (typeof target.closest === 'function') {
    return target.closest(selector);
  }
  let node = target;
  let guard = 0;
  while (node && guard < 12) {
    const tag = String(node.tagName || '').toUpperCase();
    if (selector === HEADER_ARCHIVE_NAV_SELECTOR) {
      if (
        (tag === 'A' || tag === 'BUTTON') &&
        (HEADER_PREV_IDS.has(node.id) || HEADER_NEXT_IDS.has(node.id))
      ) {
        return node;
      }
    } else if (tag === 'A') {
      if (selector === 'a[href]') {
        const href =
          typeof node.getAttribute === 'function' ? node.getAttribute('href') : node.href;
        return href ? node : null;
      }
      if (selector === '#lang-switcher a') {
        let parent = node.parentNode || node.parentElement;
        let pGuard = 0;
        while (parent && pGuard < 6) {
          if (parent.id === 'lang-switcher') return node;
          parent = parent.parentNode || parent.parentElement;
          pGuard += 1;
        }
        return null;
      }
      return node;
    }
    node = node.parentNode || node.parentElement;
    guard += 1;
  }
  return null;
}

const SOCIAL_HOST_RE =
  /(?:^|\.)(?:(instagram\.com|instagr\.am)|(tiktok\.com)|(youtube\.com|youtu\.be))$/;
const GAME_HREF_RE = /(?:^|\/)(?:es\/)?games\/([a-zA-Z0-9_-]+)\.html(?:[?#].*)?$/i;
const ARCHIVE_HREF_RE = /(?:^|\/)(?:es\/)?games\/([a-zA-Z0-9_-]+)_(d|p)(\d+)\.html(?:[?#].*)?$/i;
const CONTENT_CTA_ROUTES = new Set(['guides', 'trivia', 'marketing']);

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
      if (langLink) {
        handleLanguageSwitcherClick(langLink, event);
        return;
      }

      const meta = getActiveGameMetadata();
      const gId = meta.gameId;
      const anchor = findClosestControl(target, 'a[href]');
      if (anchor) {
        const href = String(anchor.getAttribute?.('href') || anchor.href || '').trim();
        const social = resolveSocialPlatform(href);
        if (social) {
          trackEvent('outbound_social_click', {
            from_game: gId,
            target: social,
            method: 'outbound_social',
            extraDetails: `surface: ${gId} | platform: ${social}`,
          });
          return;
        }

        if (gId === 'answers') {
          const m = href.match(ARCHIVE_HREF_RE);
          if (!m) return;
          const n = parseInt(m[3], 10);
          trackEvent('archive_replay_click', {
            game_id: m[1],
            extraDetails: 'surface: answers_hub',
            ...(m[2].toLowerCase() === 'd' ? { days_ago: n } : { puzzleNum: n }),
          });
          return;
        }

        if (gId === 'leagues') {
          const m = href.match(
            /(?:^|\/)(?:es\/)?games\/([\w-]+)\.html\?[^#]*\bleague=([a-z0-9-]+)/i
          );
          if (!m) return;
          const lg = normalizeLeagueId(m[2]) || meta.league_id;
          trackEvent('league_hub_game_click', {
            from_game: 'leagues',
            to_game: m[1],
            league_id: lg,
            useBeacon: true,
            extraDetails: `surface: league_hub | league: ${lg}`,
          });
          return;
        }

        if (
          gId === 'marketing' &&
          (anchor.hasAttribute?.('download') || anchor.getAttribute?.('download') != null)
        ) {
          const asset = href.split(/[?#]/)[0].split('/').pop() || '';
          if (asset) {
            trackEvent('press_kit_download', {
              from_game: 'marketing',
              target: asset,
              method: 'download',
              extraDetails: `surface: marketing_press_kit | asset: ${asset}`,
            });
            return;
          }
        }

        if (CONTENT_CTA_ROUTES.has(gId)) {
          const m = href.match(GAME_HREF_RE);
          if (m && !/_(?:d|p)\d+$/i.test(m[1])) {
            trackEvent('content_cta_click', {
              from_game: gId,
              to_game: m[1],
              target: m[1],
              extraDetails: `surface: ${gId}_cta`,
            });
            return;
          }
        }
      }

      if (!/\/games\/[\w-]+(?:_(?:d|p)\d+)?\.html/i.test(getPathname())) return;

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
}

export function initLanguageSwitcher(containerId = 'lang-switcher') {
  initDelegatedAnalyticsTracking();
  if (typeof FootyI18n === 'undefined') return;
  const container = $id(containerId);
  if (container && !container.hasAttribute?.('data-preserve')) {
    const isEs = FootyI18n.getLang() === 'es';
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
