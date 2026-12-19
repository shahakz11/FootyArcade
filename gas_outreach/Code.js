/**
 * Playmaker - Multi-Language Outreach Automation & Bounce Monitor
 * Bound to Google Spreadsheet: 1ZNJ57i7kVUYrdW4q4S3lRe4NqYUM7-lL4RQtSzX0_8Q
 */

const OUTREACH_TAB_ES = 'Outreach - Spanish';
const OUTREACH_TAB_EN = 'Outreach - English';
const SENDER_NAME = 'Playmaker Team';
const SPREADSHEET_ID = '1ZNJ57i7kVUYrdW4q4S3lRe4NqYUM7-lL4RQtSzX0_8Q';
const OUTREACH_API_TOKEN_PROPERTY = 'OUTREACH_API_TOKEN';
const BATCH_SEND_CAP_PROPERTY = 'OUTREACH_BATCH_SEND_CAP';
const QUOTA_RESERVE_PROPERTY = 'OUTREACH_QUOTA_RESERVE';
const DEFAULT_BATCH_SEND_CAP = 25;
const DEFAULT_QUOTA_RESERVE = 15;
const MIN_SEND_DELAY_MS = 1500;
const MAX_SEND_DELAY_MS = 3000;
const MAX_EXECUTION_MS = 270000;
const LOCK_WAIT_MS = 0;
const STATUS_OPTIONS = [
  'PENDING_REVIEW',
  'NEEDS_FALLBACK',
  'READY',
  'SENT',
  'BOUNCED',
  'FALLBACK_SENT',
  'UNSUBSCRIBED',
  'SKIP',
  'ERROR',
];
const SUPPRESSED_SEND_STATUSES = ['SENT', 'BOUNCED', 'FALLBACK_SENT', 'UNSUBSCRIBED'];
const REDIRECT_STATUS_CODES = [301, 302, 303, 307, 308];
const MAX_REDIRECT_HOPS = 3;
const PUBLIC_FQDN_REGEX = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const IPV4_LITERAL_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const BLOCKED_DOMAIN_SUFFIXES = [
  '.local',
  '.internal',
  '.localhost',
  '.localdomain',
  '.lan',
  '.home.arpa',
  '.intranet',
  '.corp',
];
const PLAYMAKER_URL_EN = 'https://playmaker.best';
const PLAYMAKER_URL_ES = 'https://playmaker.best/es/';
const OUTREACH_UTM_MEDIUM = 'outreach_email';
const OUTREACH_UTM_CAMPAIGN_EN = 'partner_outreach_en';
const OUTREACH_UTM_CAMPAIGN_ES = 'partner_outreach_es';
const OUTREACH_OPTOUT_EN =
  'If you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.';
const OUTREACH_OPTOUT_ES =
  'Si prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.';

/**
 * Normalizes a prospect name (or fallback domain) into a deterministic lowercase
 * ASCII slug suitable for utm_source values consumed by analytics.js.
 */
function normalizeProspectSlug(rawName, fallbackDomain) {
  const toSlug = (value) =>
    String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');

  const primary = toSlug(rawName);
  if (primary) return primary;
  const fallback = toSlug(fallbackDomain);
  return fallback || 'partner';
}

/**
 * Appends deterministic outreach UTM parameters (utm_source, utm_medium, utm_campaign)
 * to a Playmaker URL (English root or Spanish /es/).
 */
function buildOutreachUtmUrl(baseUrl, prospectName, isSpanish, fallbackDomain) {
  const defaultBase = isSpanish ? PLAYMAKER_URL_ES : PLAYMAKER_URL_EN;
  const target = typeof baseUrl === 'string' && baseUrl.trim() ? baseUrl.trim() : defaultBase;
  const hashIndex = target.indexOf('#');
  const urlWithoutHash = hashIndex >= 0 ? target.slice(0, hashIndex) : target;
  const hashFragment = hashIndex >= 0 ? target.slice(hashIndex) : '';

  const utmSource = normalizeProspectSlug(prospectName, fallbackDomain);
  const utmCampaign = isSpanish ? OUTREACH_UTM_CAMPAIGN_ES : OUTREACH_UTM_CAMPAIGN_EN;
  const utmQuery =
    'utm_source=' +
    encodeURIComponent(utmSource) +
    '&utm_medium=' +
    encodeURIComponent(OUTREACH_UTM_MEDIUM) +
    '&utm_campaign=' +
    encodeURIComponent(utmCampaign);
  const separator = urlWithoutHash.indexOf('?') >= 0 ? '&' : '?';

  return urlWithoutHash + separator + utmQuery + hashFragment;
}

/**
 * Constant-time string comparison to prevent timing leaks on shared secrets.
 */
function constantTimeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const lenA = a.length;
  const lenB = b.length;
  let diff = lenA ^ lenB;
  const maxLen = Math.max(lenA, lenB);
  for (let i = 0; i < maxLen; i++) {
    const charA = i < lenA ? a.charCodeAt(i) : 0;
    const charB = i < lenB ? b.charCodeAt(i) : 0;
    diff |= charA ^ charB;
  }
  return diff === 0;
}

/**
 * Validates the caller-supplied API token against Script Properties (fails closed).
 */
function isAuthorizedRequest(e, payload) {
  let expectedToken;
  try {
    const props = PropertiesService.getScriptProperties();
    expectedToken = props ? String(props.getProperty(OUTREACH_API_TOKEN_PROPERTY) || '') : '';
  } catch (err) {
    return false;
  }
  if (!expectedToken) {
    return false;
  }

  let suppliedToken = '';
  if (payload && typeof payload.token === 'string') {
    suppliedToken = payload.token;
  }
  if (!suppliedToken) {
    return false;
  }

  return constantTimeEquals(expectedToken, suppliedToken);
}

/**
 * Standard JSON response for unauthorized HTTP requests.
 */
function unauthorizedResponse() {
  return ContentService.createTextOutput(JSON.stringify({ status: 'unauthorized' })).setMimeType(
    ContentService.MimeType.JSON
  );
}

/**
 * Validates and normalizes a raw domain input against a strict public FQDN allowlist.
 * Rejects credentials, ports, query/fragment delimiters, whitespace, IPv4/IPv6 literals,
 * and non-public/local hostnames before any outbound UrlFetchApp.fetch call.
 */
function validateAndNormalizeDomain(rawDomain) {
  if (typeof rawDomain !== 'string') {
    throw new Error('Dominio inválido');
  }

  const trimmed = rawDomain.trim();
  if (!trimmed) {
    throw new Error('Dominio inválido');
  }

  let domain = trimmed
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .replace(/^www\./i, '')
    .toLowerCase();

  if (
    !domain ||
    domain.length > 253 ||
    /[@:?#\s\\/[\]]/.test(domain) ||
    IPV4_LITERAL_REGEX.test(domain) ||
    !PUBLIC_FQDN_REGEX.test(domain) ||
    domain === 'localhost' ||
    BLOCKED_DOMAIN_SUFFIXES.some((suffix) => domain.endsWith(suffix))
  ) {
    throw new Error('Dominio inválido');
  }

  return domain;
}

/**
 * Escapes special RegExp characters in a literal string.
 */
function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Normalizes a hostname for exact domain-boundary comparison (lowercase, no leading www.).
 */
function normalizeHostForComparison(host) {
  return String(host || '')
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
}

/**
 * Parses an absolute http/https URL into its components without relying on the
 * browser/Node URL global (which is unavailable in Google Apps Script).
 */
function parseHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\s\\]/.test(trimmed)) return null;

  const match = trimmed.match(/^(https?):\/\/([^/?#]+)([^?#]*)(\?[^#]*)?(?:#.*)?$/i);
  if (!match) return null;

  const scheme = match[1].toLowerCase();
  const authority = match[2].toLowerCase();
  const path = match[3] || '/';
  const query = match[4] || '';

  return {
    scheme: scheme,
    authority: authority,
    path: path,
    query: query,
    baseUrl: scheme + '://' + authority,
    normalizedUrl: scheme + '://' + authority + path + query,
  };
}

/**
 * Resolves "." and ".." path segments per RFC 3986.
 */
function normalizePathSegments(rawPath) {
  const path = rawPath || '/';
  const isTrailingSlash = path.endsWith('/');
  const segments = path.split('/');
  const resolved = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (resolved.length > 0) resolved.pop();
    } else {
      resolved.push(seg);
    }
  }

  let out = '/' + resolved.join('/');
  if (isTrailingSlash && out !== '/') {
    out += '/';
  }
  return out;
}

/**
 * Resolves an HTTP Location header value (absolute, protocol-relative, or path-relative)
 * against the current request URL. Returns null for unsupported or malformed targets.
 */
function resolveRedirectUrl(currentUrl, locationHeader) {
  if (typeof locationHeader !== 'string') return null;
  const location = locationHeader.trim();
  if (!location || /[\r\n\t\\]/.test(location) || /\s/.test(location)) {
    return null;
  }

  const base = parseHttpUrl(currentUrl);
  if (!base) return null;

  // Strip fragment from redirect target
  const hashIdx = location.indexOf('#');
  const locNoHash = hashIdx >= 0 ? location.slice(0, hashIdx) : location;
  if (!locNoHash) return null;

  // Protocol-relative URL (e.g. //www.fotmob.com/path)
  if (locNoHash.startsWith('//')) {
    const parsed = parseHttpUrl(base.scheme + ':' + locNoHash);
    return parsed ? parsed.normalizedUrl : null;
  }

  // Absolute URL with explicit scheme (only http/https permitted)
  if (/^[a-z][a-z0-9+.-]*:/i.test(locNoHash)) {
    const parsed = parseHttpUrl(locNoHash);
    return parsed ? parsed.normalizedUrl : null;
  }

  // Root-relative path (e.g. /contact/ or /contact?lang=en)
  if (locNoHash.startsWith('/')) {
    const qIdx = locNoHash.indexOf('?');
    const rawPath = qIdx >= 0 ? locNoHash.slice(0, qIdx) : locNoHash;
    const query = qIdx >= 0 ? locNoHash.slice(qIdx) : '';
    const parsed = parseHttpUrl(base.baseUrl + normalizePathSegments(rawPath) + query);
    return parsed ? parsed.normalizedUrl : null;
  }

  // Query-only relative target (e.g. ?page=2)
  if (locNoHash.startsWith('?')) {
    const parsed = parseHttpUrl(base.baseUrl + base.path + locNoHash);
    return parsed ? parsed.normalizedUrl : null;
  }

  // Path-relative target (e.g. contact/, ./about, ../contacto)
  const qIdx = locNoHash.indexOf('?');
  const relPath = qIdx >= 0 ? locNoHash.slice(0, qIdx) : locNoHash;
  const query = qIdx >= 0 ? locNoHash.slice(qIdx) : '';
  const lastSlash = base.path.lastIndexOf('/');
  const baseDir = lastSlash >= 0 ? base.path.slice(0, lastSlash + 1) : '/';
  const combinedPath = normalizePathSegments(baseDir + relPath);
  const parsed = parseHttpUrl(base.baseUrl + combinedPath + query);
  return parsed ? parsed.normalizedUrl : null;
}

/**
 * Extracts the Location header value case-insensitively from an UrlFetchApp HTTPResponse.
 */
function getLocationHeader(response) {
  if (!response) return '';
  let headers = null;
  if (typeof response.getHeaders === 'function') {
    headers = response.getHeaders();
  } else if (typeof response.getAllHeaders === 'function') {
    headers = response.getAllHeaders();
  }
  if (!headers || typeof headers !== 'object') return '';

  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === 'location') {
      const val = headers[keys[i]];
      if (Array.isArray(val)) return val.length > 0 ? String(val[0] || '') : '';
      return val !== undefined && val !== null ? String(val) : '';
    }
  }
  return '';
}

/**
 * Validates a redirect target URL against SSRF rules (via validateAndNormalizeDomain)
 * and enforces same-site equivalence (exact apex or www. apex host over http/https).
 */
function isAllowedSameSiteRedirectTarget(targetUrl, expectedApexDomain) {
  const parsed = parseHttpUrl(targetUrl);
  if (!parsed) return false;

  let normalizedHost;
  try {
    normalizedHost = validateAndNormalizeDomain(parsed.authority);
  } catch (err) {
    return false;
  }

  if (normalizedHost !== expectedApexDomain) {
    return false;
  }

  return (
    parsed.authority === expectedApexDomain || parsed.authority === 'www.' + expectedApexDomain
  );
}

/**
 * Fetches an URL with manual, bounded same-site redirect handling.
 * Every UrlFetchApp.fetch call enforces followRedirects: false and muteHttpExceptions: true.
 * Every redirect target is re-validated via validateAndNormalizeDomain() before fetching.
 */
function fetchWithBoundedSameSiteRedirects(initialUrl, expectedApexDomain, fetchOptions, maxHops) {
  const hopLimit = typeof maxHops === 'number' && maxHops >= 0 ? maxHops : MAX_REDIRECT_HOPS;
  let currentUrl = initialUrl;
  let parsedCurrent = parseHttpUrl(currentUrl);
  if (!parsedCurrent || !isAllowedSameSiteRedirectTarget(currentUrl, expectedApexDomain)) {
    return {
      response: null,
      finalUrl: currentUrl,
      baseUrl: parsedCurrent ? parsedCurrent.baseUrl : '',
      statusCode: 0,
      hops: 0,
      abortedReason: 'invalid_initial_url',
    };
  }

  const baseOpts = fetchOptions && typeof fetchOptions === 'object' ? fetchOptions : {};

  for (let hop = 0; hop <= hopLimit; hop++) {
    const reqOpts = Object.assign({}, baseOpts, {
      muteHttpExceptions: true,
      followRedirects: false,
    });
    const res = UrlFetchApp.fetch(currentUrl, reqOpts);
    const code = res.getResponseCode();

    if (REDIRECT_STATUS_CODES.indexOf(code) !== -1) {
      if (hop >= hopLimit) {
        return {
          response: res,
          finalUrl: currentUrl,
          baseUrl: parsedCurrent.baseUrl,
          statusCode: code,
          hops: hop,
          abortedReason: 'max_hops_exceeded',
        };
      }

      const location = getLocationHeader(res);
      const nextUrl = resolveRedirectUrl(currentUrl, location);
      if (!nextUrl || !isAllowedSameSiteRedirectTarget(nextUrl, expectedApexDomain)) {
        return {
          response: null,
          finalUrl: currentUrl,
          baseUrl: parsedCurrent.baseUrl,
          statusCode: code,
          hops: hop,
          abortedReason: 'blocked_redirect',
        };
      }

      currentUrl = nextUrl;
      parsedCurrent = parseHttpUrl(currentUrl);
      continue;
    }

    return {
      response: res,
      finalUrl: currentUrl,
      baseUrl: parsedCurrent.baseUrl,
      statusCode: code,
      hops: hop,
      abortedReason: null,
    };
  }

  return {
    response: null,
    finalUrl: currentUrl,
    baseUrl: parsedCurrent.baseUrl,
    statusCode: 0,
    hops: hopLimit,
    abortedReason: 'max_hops_exceeded',
  };
}

/**
 * Checks whether a sheet row matches targetDomain on normalized domain boundaries:
 * - Email domain after '@'
 * - Exact normalized host in http(s) URLs
 * - Boundary-delimited domain token in notes/fallback text
 */
function rowMatchesDomain(row, targetDomain) {
  if (!Array.isArray(row) || !targetDomain) return false;

  const existingEmail = String(row[3] || '');
  const existingUrl = String(row[5] || '');
  const existingNotes = String(row[9] || '');

  // 1. Check email domains after '@' in email and fallback columns
  const emailSources = [existingEmail, existingUrl];
  const emailDomainRegex =
    /@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)/gi;
  for (let i = 0; i < emailSources.length; i++) {
    const src = emailSources[i];
    if (!src) continue;
    emailDomainRegex.lastIndex = 0;
    let match;
    while ((match = emailDomainRegex.exec(src)) !== null) {
      if (normalizeHostForComparison(match[1]) === targetDomain) {
        return true;
      }
    }
  }

  // 2. Check exact normalized host in http(s) URLs in fallback and notes columns
  const urlSources = [existingUrl, existingNotes];
  const urlHostRegex = /https?:\/\/([^/\s?#)>"']+)/gi;
  for (let i = 0; i < urlSources.length; i++) {
    const src = urlSources[i];
    if (!src) continue;
    urlHostRegex.lastIndex = 0;
    let match;
    while ((match = urlHostRegex.exec(src)) !== null) {
      let host = match[1].replace(/[,.;:!]+$/, '');
      const atIdx = host.lastIndexOf('@');
      if (atIdx >= 0) host = host.slice(atIdx + 1);
      const colonIdx = host.indexOf(':');
      if (colonIdx >= 0) host = host.slice(0, colonIdx);
      if (normalizeHostForComparison(host) === targetDomain) {
        return true;
      }
    }
  }

  // 3. Check boundary-delimited domain token in notes (and non-URL fallback text)
  const tokenRegex = new RegExp(
    '(?:^|[^a-z0-9.-/])(?:www\\.)?' + escapeRegex(targetDomain) + '(?=$|[^a-z0-9.-@])',
    'i'
  );
  if (existingNotes && tokenRegex.test(existingNotes)) {
    return true;
  }
  if (existingUrl && tokenRegex.test(existingUrl)) {
    return true;
  }

  return false;
}

/**
 * Scans both Spanish and English outreach tabs for an existing match on targetDomain.
 */
function isDomainDuplicateAcrossTabs(ss, targetDomain) {
  const tabs = [OUTREACH_TAB_ES, OUTREACH_TAB_EN];
  for (let t = 0; t < tabs.length; t++) {
    const tabSheet = ss.getSheetByName(tabs[t]);
    if (!tabSheet) continue;
    const data = tabSheet.getDataRange().getValues();
    for (let r = 1; r < data.length; r++) {
      if (rowMatchesDomain(data[r], targetDomain)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) by prefixing string values
 * that start with =, +, -, @ (optionally after whitespace) or leading tab/CR with
 * a single apostrophe so Google Sheets stores them as plain text literals.
 * Leaves numbers, booleans, empty strings, already-prefixed values, and safe text unchanged.
 */
function sanitizeCellValue(value) {
  if (typeof value !== 'string') {
    return value;
  }
  if (/^[\t\r\n ]*[=+\-@]|^[\t\r]/.test(value)) {
    return "'" + value;
  }
  return value;
}

/**
 * Applies sanitizeCellValue to every cell in a row array.
 */
function sanitizeRow(row) {
  if (!Array.isArray(row)) {
    return row;
  }
  return row.map(sanitizeCellValue);
}

/**
 * Prevents spreadsheet formula injection by prefixing values that begin with
 * =, +, -, @ (even after leading whitespace) or leading tab/CR with a single quote.
 */
function sanitizeSheetCell(value) {
  if (value === null || value === undefined) return '';
  return sanitizeCellValue(String(value));
}

/**
 * Returns active spreadsheet or opens via ID fallback
 */
function getTargetSpreadsheet() {
  try {
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) return active;
  } catch (e) {}
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

const HEADERS = [
  'Status',
  'Company / Entity',
  'Category',
  'Recipient Email',
  'Fallback Channel',
  'Fallback URL / Handle',
  'Subject',
  'Email Body',
  'Sent Timestamp',
  'Notes / Log',
];

const PLAYMAKER_BASE_URL = 'https://playmaker.best';

const PLAYMAKER_ALL_MODES_EN =
  "Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less";

const PLAYMAKER_ALL_MODES_ES =
  'Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos';

/**
 * Converts a partner name or domain into a clean lowercase UTM slug.
 */
function sanitizeUtmSlug(value) {
  const cleaned = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'partner';
}

/**
 * Builds a Playmaker URL with standardized outreach UTM tracking parameters
 * without relying on the browser/Node URL global (unavailable in Apps Script).
 */
function buildPlaymakerUtmUrl(routePath, utmSource, utmCampaign) {
  let normalizedPath = String(routePath || '/').trim();
  if (!normalizedPath.startsWith('/')) {
    normalizedPath = '/' + normalizedPath;
  }
  const source = encodeURIComponent(sanitizeUtmSlug(utmSource));
  const campaign = encodeURIComponent(sanitizeUtmSlug(utmCampaign));
  return (
    PLAYMAKER_BASE_URL +
    normalizedPath +
    '?utm_source=' +
    source +
    '&utm_medium=' +
    encodeURIComponent(OUTREACH_UTM_MEDIUM) +
    '&utm_campaign=' +
    campaign
  );
}

/**
 * Classifies a newly prospected domain into a pitch archetype based on domain,
 * company title, and homepage HTML signals.
 */
function detectProspectCategory(domain, company, html, isSpanish) {
  const haystack = (
    String(domain || '') +
    ' ' +
    String(company || '') +
    ' ' +
    String(html || '').slice(0, 6000)
  ).toLowerCase();

  if (
    /\b(youtube|podcast|newsletter|substack|patreon|twitch|tiktok|creator|creador|canal|show)\b/.test(
      haystack
    )
  ) {
    return {
      key: 'creator',
      label: isSpanish ? 'Creador / Podcast / Newsletter' : 'Creator / Podcast / Newsletter',
    };
  }

  if (/\b(fantasy|fpl|biwenger|comunio|alineaciones|draft|mister)\b/.test(haystack)) {
    return {
      key: 'fantasy',
      label: isSpanish ? 'Fantasy & Alineaciones' : 'Fantasy Football',
    };
  }

  if (
    /\b(livescore|scores|resultados|standings|tablas|fixtures|marcadores|ratings|estadisticas|stats)\b/.test(
      haystack
    )
  ) {
    return {
      key: 'enterprise_scores',
      label: isSpanish ? 'Scores & Datos' : 'Live Scores & Stats',
    };
  }

  return {
    key: 'editorial',
    label: isSpanish ? 'Medio Deportivo / Web' : 'Sports Media / Web',
  };
}

/**
 * Generates category-aware English or Spanish outreach copy centered on
 * zero-friction live links, newsletter/podcast shoutouts, and "Beat My Score"
 * creator challenges across all 12 live Playmaker modes.
 */
function buildDynamicOutreachPitch(opts) {
  const company = String((opts && opts.company) || 'Partner').trim();
  const domain = String((opts && opts.domain) || company).trim();
  const categoryKey = String((opts && opts.categoryKey) || 'editorial').trim();
  const isSpanish = Boolean(opts && opts.isSpanish);
  const utmSource = normalizeProspectSlug(company, domain);

  if (isSpanish) {
    const campaign = OUTREACH_UTM_CAMPAIGN_ES;
    const homeUrl = buildPlaymakerUtmUrl('/es/', utmSource, campaign);

    if (categoryKey === 'creator') {
      const challengeUrl = buildPlaymakerUtmUrl('/es/games/teammates.html', utmSource, campaign);
      const lineupUrl = buildPlaymakerUtmUrl('/es/games/linem_up.html', utmSource, campaign);
      return {
        subject: 'Reto diario "Supera mi puntuación" para la comunidad de ' + company,
        body:
          'Hola equipo de ' +
          company +
          ',\n\n' +
          'Seguimos el contenido y el debate futbolero que generan en ' +
          domain +
          '.\n\n' +
          'Creamos Playmaker (' +
          homeUrl +
          '), un arcade gratuito de 12 retos diarios de fútbol basados en datos reales: ' +
          PLAYMAKER_ALL_MODES_ES +
          '.\n\n' +
          'Pensamos que un segmento rápido de "Supera mi puntuación" en sus directos, podcast, newsletter o redes encajaría al instante con su audiencia, sin ningún desarrollo ni configuración:\n' +
          '- Compañeros (adivinar compañeros compartidos): ' +
          challengeUrl +
          '\n' +
          '- Once Inicial (reconstruir alineaciones históricas): ' +
          lineupUrl +
          '\n' +
          '- Jugó Con, Cadena de Jugadores y los demás modos diarios listos para compartir en un solo enlace.\n\n' +
          'Pueden probar los 12 modos en vivo aquí: ' +
          homeUrl +
          '\n\n' +
          '¿Les gustaría que coordinemos un reto diario conjunto para su comunidad?\n\n' +
          'Un saludo cordial,\n\n' +
          'Playmaker Team\n' +
          homeUrl +
          '\n\n' +
          OUTREACH_OPTOUT_ES,
      };
    }

    if (categoryKey === 'fantasy') {
      const hubUrl = buildPlaymakerUtmUrl('/es/ligas/la-liga/', utmSource, campaign);
      const lineupUrl = buildPlaymakerUtmUrl('/es/games/linem_up.html', utmSource, campaign);
      return {
        subject: 'Enlaces editoriales y reto diario de fútbol para ' + company,
        body:
          'Hola equipo de ' +
          company +
          ',\n\n' +
          'Seguimos de cerca la cobertura fantasy y el análisis que publican en ' +
          domain +
          '.\n\n' +
          'Desarrollamos Playmaker (' +
          homeUrl +
          '), un arcade gratuito con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: ' +
          PLAYMAKER_ALL_MODES_ES +
          '.\n\n' +
          'Para mantener activa a su comunidad entre jornadas sin carga técnica ni trabajo de ingeniería, pueden enlazar directamente nuestros retos desde sus previas, artículos o newsletter:\n' +
          '- Hub diario de LaLiga: ' +
          hubUrl +
          '\n' +
          '- Once Inicial (ideal para lectores de alineaciones y fantasy): ' +
          lineupUrl +
          '\n' +
          '- Actualización diaria automática a las 00:00 UTC y resultados compartibles sin spoilers.\n\n' +
          'Pueden probar todos los modos en vivo aquí: ' +
          homeUrl +
          '\n\n' +
          '¿Tendrían 5 minutos esta semana para explorar una mención editorial o reto diario en su newsletter?\n\n' +
          'Un saludo cordial,\n\n' +
          'Playmaker Team\n' +
          homeUrl +
          '\n\n' +
          OUTREACH_OPTOUT_ES,
      };
    }

    if (categoryKey === 'enterprise_scores') {
      const hubUrl = buildPlaymakerUtmUrl('/es/ligas/champions-league/', utmSource, campaign);
      const scorersUrl = buildPlaymakerUtmUrl('/es/games/top_scorers.html', utmSource, campaign);
      return {
        subject: 'Retos diarios de fútbol listos para enlazar en ' + company,
        body:
          'Hola equipo de ' +
          company +
          ',\n\n' +
          'Seguimos el alcance y la cobertura de datos y resultados que construyen en ' +
          domain +
          '.\n\n' +
          'Desarrollamos Playmaker (' +
          homeUrl +
          '), un arcade gratuito de 12 juegos diarios de conocimiento futbolero con datos verificados: ' +
          PLAYMAKER_ALL_MODES_ES +
          '.\n\n' +
          'Hoy mismo pueden compartir enlaces directos sin fricción en su sección de noticias, boletines o redes sociales para activar a los aficionados entre jornadas:\n' +
          '- Máximos Goleadores: ' +
          scorersUrl +
          '\n' +
          '- Hub diario de Champions League: ' +
          hubUrl +
          '\n' +
          '- Los 12 modos diarios se renuevan automáticamente cada día sin mantenimiento editorial.\n\n' +
          'Nota sobre integraciones avanzadas: si más adelante su equipo quisiera valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial.\n\n' +
          'Pueden probar hoy mismo la plataforma aquí: ' +
          homeUrl +
          '\n\n' +
          '¿Podríamos conversar 10 minutos con su equipo editorial o de alianzas?\n\n' +
          'Un saludo cordial,\n\n' +
          'Playmaker Team\n' +
          homeUrl +
          '\n\n' +
          OUTREACH_OPTOUT_ES,
      };
    }

    const hubUrl = buildPlaymakerUtmUrl('/es/ligas/la-liga/', utmSource, campaign);
    const transfersUrl = buildPlaymakerUtmUrl('/es/games/top_transfers.html', utmSource, campaign);
    return {
      subject: 'Pasatiempos diarios de fútbol listos para enlazar en ' + company,
      body:
        'Hola equipo de ' +
        company +
        ',\n\n' +
        'Seguimos el contenido y la comunidad futbolera que han construido en ' +
        domain +
        '.\n\n' +
        'Desarrollamos Playmaker (' +
        homeUrl +
        '), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos reales: ' +
        PLAYMAKER_ALL_MODES_ES +
        '.\n\n' +
        'Es una forma inmediata y sin carga técnica de sumar un "Reto del Día" en sus artículos, newsletter o redes sociales:\n' +
        '- Top Fichajes: ' +
        transfersUrl +
        '\n' +
        '- Hub diario de LaLiga: ' +
        hubUrl +
        '\n' +
        '- Cero desarrollo requerido: cada enlace abre el reto del día en vivo y se renueva automáticamente cada mañana.\n\n' +
        'Pueden probar los 12 modos en directo aquí: ' +
        homeUrl +
        '\n\n' +
        '¿Tendrían 5 minutos esta semana para explorar una mención editorial o colaboración en su boletín?\n\n' +
        'Un saludo cordial,\n\n' +
        'Playmaker Team\n' +
        homeUrl +
        '\n\n' +
        OUTREACH_OPTOUT_ES,
    };
  }

  // English dynamic pitches
  const campaignEn = OUTREACH_UTM_CAMPAIGN_EN;
  const homeUrlEn = buildPlaymakerUtmUrl('/', utmSource, campaignEn);

  if (categoryKey === 'creator') {
    const teammatesUrl = buildPlaymakerUtmUrl('/games/teammates.html', utmSource, campaignEn);
    const linemUpUrl = buildPlaymakerUtmUrl('/games/linem_up.html', utmSource, campaignEn);
    return {
      subject: 'Daily "Beat My Score" Football Challenge for ' + company,
      body:
        'Hi ' +
        company +
        ' Team,\n\n' +
        'We follow your football coverage and community on ' +
        domain +
        '.\n\n' +
        'We built Playmaker (' +
        homeUrlEn +
        '), a free arcade of 12 daily football knowledge games powered by verified transfer and match data: ' +
        PLAYMAKER_ALL_MODES_EN +
        '.\n\n' +
        'A quick "Beat My Score" daily challenge in your podcast, YouTube video, newsletter, or X feed sparks instant debate in the comments with zero setup:\n' +
        '- Teammates: ' +
        teammatesUrl +
        '\n' +
        "- Lin'em Up: " +
        linemUpUrl +
        '\n' +
        '- Played With and all 12 daily modes share spoiler-free result grids ready for replies.\n\n' +
        "You can test today's live lineup here: " +
        homeUrlEn +
        '\n\n' +
        'Would you be open to trying a "Beat My Score" shoutout or daily challenge with your audience?\n\n' +
        'Best regards,\n\n' +
        'Playmaker Team\n' +
        homeUrlEn +
        '\n\n' +
        OUTREACH_OPTOUT_EN,
    };
  }

  if (categoryKey === 'fantasy') {
    const plHubUrl = buildPlaymakerUtmUrl('/leagues/premier-league/', utmSource, campaignEn);
    const linemUpUrl = buildPlaymakerUtmUrl('/games/linem_up.html', utmSource, campaignEn);
    return {
      subject: 'Ready-to-Link Daily Football Puzzles for ' + company,
      body:
        'Hi ' +
        company +
        ' Team,\n\n' +
        'We follow your fantasy football analysis and community on ' +
        domain +
        '.\n\n' +
        'We built Playmaker (' +
        homeUrlEn +
        '), a free suite of 12 daily football puzzles backed by verified Transfermarkt records: ' +
        PLAYMAKER_ALL_MODES_EN +
        '.\n\n' +
        'Between gameweeks, you can drop a ready-to-use daily challenge link into articles, newsletters, or community threads with zero engineering work:\n' +
        '- Premier League Daily Hub: ' +
        plHubUrl +
        '\n' +
        "- Lin'em Up (daily starting XI recall): " +
        linemUpUrl +
        '\n' +
        '- Fresh puzzles reset automatically every day at 00:00 UTC.\n\n' +
        "You can play today's live puzzles here: " +
        homeUrlEn +
        '\n\n' +
        'Would you be open to featuring a daily challenge link in an upcoming article or newsletter?\n\n' +
        'Best regards,\n\n' +
        'Playmaker Team\n' +
        homeUrlEn +
        '\n\n' +
        OUTREACH_OPTOUT_EN,
    };
  }

  if (categoryKey === 'enterprise_scores') {
    const uclHubUrl = buildPlaymakerUtmUrl('/leagues/champions-league/', utmSource, campaignEn);
    const scorersUrl = buildPlaymakerUtmUrl('/games/top_scorers.html', utmSource, campaignEn);
    return {
      subject: 'Daily Football Challenges Ready to Link for ' + company,
      body:
        'Hi ' +
        company +
        ' Partnerships Team,\n\n' +
        'We follow your football data and match coverage on ' +
        domain +
        '.\n\n' +
        'We built Playmaker (' +
        homeUrlEn +
        '), a free arcade of 12 daily football knowledge games powered by verified historical data: ' +
        PLAYMAKER_ALL_MODES_EN +
        '.\n\n' +
        'To engage fans between matchdays with zero engineering overhead today, your editorial or social team can link directly to live daily modes and league hubs:\n' +
        '- Top Scorers: ' +
        scorersUrl +
        '\n' +
        '- Champions League Hub: ' +
        uclHubUrl +
        '\n' +
        '- All 12 modes refresh automatically daily at 00:00 UTC with spoiler-free share cards.\n\n' +
        'If your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call.\n\n' +
        "You can test today's live puzzles here: " +
        homeUrlEn +
        '\n\n' +
        'Would someone on your editorial or partnerships team be open to a quick 10-minute chat?\n\n' +
        'Best regards,\n\n' +
        'Playmaker Team\n' +
        homeUrlEn +
        '\n\n' +
        OUTREACH_OPTOUT_EN,
    };
  }

  const plHubUrl = buildPlaymakerUtmUrl('/leagues/premier-league/', utmSource, campaignEn);
  const transfersUrl = buildPlaymakerUtmUrl('/games/top_transfers.html', utmSource, campaignEn);
  return {
    subject: 'Daily Football Puzzles Ready to Link for ' + company,
    body:
      'Hi ' +
      company +
      ' Editorial Team,\n\n' +
      'We follow your football coverage and readership on ' +
      domain +
      '.\n\n' +
      'We built Playmaker (' +
      homeUrlEn +
      '), a free arcade of 12 daily football knowledge games powered by verified historical data: ' +
      PLAYMAKER_ALL_MODES_EN +
      '.\n\n' +
      'Editors and newsletter writers can link directly to a daily challenge with zero setup or engineering work:\n' +
      '- Top Transfers: ' +
      transfersUrl +
      '\n' +
      '- Premier League Hub: ' +
      plHubUrl +
      '\n' +
      '- New daily puzzles reset automatically at 00:00 UTC and spark instant debate in comments and replies.\n\n' +
      "You can test today's live puzzles here: " +
      homeUrlEn +
      '\n\n' +
      'Would you have 5 minutes to discuss featuring a daily challenge link in your articles or newsletter?\n\n' +
      'Best regards,\n\n' +
      'Playmaker Team\n' +
      homeUrlEn +
      '\n\n' +
      OUTREACH_OPTOUT_EN,
  };
}

// SPANISH PROSPECTS WITH VERIFIED FALLBACKS
const SPANISH_LEADS = [
  {
    company: 'Biwenger (Diario AS)',
    category: 'Fantasy Football',
    email: 'contacto@biwenger.com',
    fallbackChannel: 'Web Form / Twitter DM',
    fallbackUrl: 'https://www.biwenger.com/contacto/ (Twitter: @biwenger)',
    subject:
      'Retos diarios de fútbol para Biwenger: enlaces listos para newsletter y comunidad entre jornadas',
    body: 'Hola equipo de Biwenger,\n\nEn Biwenger tienen la mayor comunidad fantasy de LaLiga en España, y sabemos que mantener a los managers activos de lunes a jueves entre jornadas es todo un reto.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=biwenger_diario_as&utm_medium=outreach_email&utm_campaign=partner_outreach_es), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos reales de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nPara activar a sus managers hoy mismo sin ninguna carga de desarrollo, pueden compartir enlaces directos de "El Reto del Día" en su newsletter, artículos o redes:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=biwenger_diario_as&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Once Inicial (perfecto para managers que siguen alineaciones): https://playmaker.best/es/games/linem_up.html?utm_source=biwenger_diario_as&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Top Fichajes y Compañeros: retos rápidos de 2 minutos que se renuevan solos cada día a las 00:00 UTC.\n\nSi más adelante el equipo de Biwenger o Diario AS quisiera valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial.\n\nPueden probar los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=biwenger_diario_as&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Tendrían 5 minutos esta semana para explorar una mención editorial o reto semanal para su comunidad?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=biwenger_diario_as&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Mister Fantasy (Champion Games)',
    category: 'Fantasy Football',
    email: 'marc@championgames.com',
    fallbackChannel: 'Help Center / Twitter DM',
    fallbackUrl: 'https://mister.mundodeportivo.com (Twitter: @mister_fantasy)',
    subject: 'Reto diario de fútbol para la comunidad de Mister Fantasy (cero carga técnica)',
    body: 'Hola Marc,\n\nTe escribo porque sigo el desarrollo de Mister Fantasy y la experiencia tan cuidada que han creado para los managers de fútbol.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=mister_fantasy_champion_games&utm_medium=outreach_email&utm_campaign=partner_outreach_es), un arcade gratuito de 12 juegos diarios de fútbol basados en datos reales de mercado y carreras de futbolistas: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nEl usuario de Mister Fantasy disfruta recordando traspasos, alineaciones y compañeros de equipo. Sin necesidad de desarrollo técnico, pueden lanzar una dinámica diaria en su boletín, blog o redes sociales con enlaces en vivo:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=mister_fantasy_champion_games&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Once Inicial: https://playmaker.best/es/games/linem_up.html?utm_source=mister_fantasy_champion_games&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Jugó Con: https://playmaker.best/es/games/played_with.html?utm_source=mister_fantasy_champion_games&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nLos retos se actualizan solos cada mañana y generan tarjetas de resultado sin spoilers ideales para que los managers se piquen entre jornadas.\n\nPueden probar todos los modos directamente en https://playmaker.best/es/?utm_source=mister_fantasy_champion_games&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Te interesaría que charlemos 10 minutos sobre una colaboración en su newsletter o redes?\n\nUn saludo,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=mister_fantasy_champion_games&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'FútbolFantasy',
    category: 'Alineaciones & Fantasy',
    email: 'futbolfantasy@gmail.com',
    fallbackChannel: 'Web Form',
    fallbackUrl: 'https://www.futbolfantasy.com/contacto',
    subject: 'Reto diario de alineaciones y fútbol listo para enlazar en FútbolFantasy',
    body: 'Hola equipo de FútbolFantasy,\n\nFútbolFantasy es la web de referencia absoluta para quienes seguimos LaLiga y el fantasy a diario. Sus lectores pasan mucho tiempo analizando previas y posibles alineaciones.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=futbolfantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es), una colección gratuita de 12 juegos diarios de fútbol basados en datos verificados: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nAl final de sus previas o en su boletín diario, añadir un enlace directo a un reto en vivo funciona de inmediato y sin ningún mantenimiento:\n- Once Inicial (reconstruir alineaciones reales): https://playmaker.best/es/games/linem_up.html?utm_source=futbolfantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=futbolfantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Máximos Goleadores y Compañeros, con nuevos puzzles automáticos cada día a las 00:00 UTC.\n\nPueden ver los 12 modos en funcionamiento aquí: https://playmaker.best/es/?utm_source=futbolfantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Les gustaría probar una mención editorial o enlace diario para ver cómo responde su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=futbolfantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Jornada Perfecta',
    category: 'Fantasy & Noticias',
    email: 'jornadaperfecta@gmail.com',
    fallbackChannel: 'Web Form',
    fallbackUrl: 'https://www.jornadaperfecta.com/blog/contacto/',
    subject: 'Colaboración editorial para Jornada Perfecta: Reto diario de fútbol en vivo',
    body: 'Hola equipo de Jornada Perfecta,\n\nSeguimos de cerca sus análisis, guías fantasy y podcasts para managers en España.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=jornada_perfecta&utm_medium=outreach_email&utm_campaign=partner_outreach_es), una suite gratuita de 12 juegos diarios de fútbol basados en datos reales: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCreemos que recomendar un enlace diario de "El Reto del Día" en sus artículos, boletín o podcast encajaría de maravilla con sus seguidores sin ningún trabajo técnico:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=jornada_perfecta&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Más o Menos (comparación rápida de estadísticas): https://playmaker.best/es/games/more_or_less.html?utm_source=jornada_perfecta&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Once Inicial y Top Fichajes para debatir entre jornadas.\n\nPueden probar todos los modos aquí: https://playmaker.best/es/?utm_source=jornada_perfecta&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Tendrían unos minutos para explorar una mención editorial o reto conjunto en su newsletter?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=jornada_perfecta&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Comunio España',
    category: 'Fantasy Football',
    email: 'info@comunio.es',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://twitter.com/comunioEs',
    subject: 'Reto diario "Supera mi puntuación" para las comunidades de Comunio',
    body: 'Hola equipo de Comunio,\n\nComunio es la plataforma histórica por excelencia para ligas de amigos en el fútbol español.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=comunio_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es), una plataforma gratuita con 12 retos diarios de memoria y lógica futbolera: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nPara fomentar el pique sano entre jornadas de lunes a viernes sin ningún desarrollo técnico, pueden compartir un enlace directo en su blog, newsletter o cuenta de X retando a sus comunidades a superar la puntuación del día:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=comunio_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Cualquiera Menos y Compañeros: https://playmaker.best/es/games/anyone_but.html?utm_source=comunio_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nPueden ver los 12 modos en directo en https://playmaker.best/es/?utm_source=comunio_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Sería posible coordinar unos minutos para comentarlo?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=comunio_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'BeSoccer / Resultados de Fútbol',
    category: 'Scores & Datos (España)',
    email: 'api@besoccer.com',
    fallbackChannel: 'Sponsorships / Ads Email',
    fallbackUrl: 'sponsoring@besoccer.com / salesteam@besoccer.com',
    subject: 'Retos diarios de datos futbolísticos listos para enlazar en BeSoccer',
    body: 'Hola equipo de BeSoccer,\n\nConocemos el ecosistema de BeSoccer y la enorme base de datos con la que alimentan a millones de aficionados tanto en España como en Latinoamérica.\n\nHemos desarrollado Playmaker (https://playmaker.best/es/?utm_source=besoccer_resultados_de_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es), una plataforma gratuita con 12 retos diarios de conocimiento futbolístico basados en datos históricos verificados: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nPara activar a sus lectores más estadísticos hoy mismo sin carga de ingeniería, su equipo editorial o de redes puede enlazar directamente nuestros retos diarios y hubs de competición:\n- Máximos Goleadores: https://playmaker.best/es/games/top_scorers.html?utm_source=besoccer_resultados_de_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Más o Menos (duelo diario de cifras): https://playmaker.best/es/games/more_or_less.html?utm_source=besoccer_resultados_de_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Hub de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=besoccer_resultados_de_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi más adelante su equipo quisiera valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial.\n\nPueden ver los 12 modos en funcionamiento aquí: https://playmaker.best/es/?utm_source=besoccer_resultados_de_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Con quién de su equipo editorial o de alianzas podríamos conversar unos minutos?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=besoccer_resultados_de_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Promiedos',
    category: 'Scores & Tablas (Argentina)',
    email: 'contact@promiedos.com.ar',
    fallbackChannel: 'Twitter DM / Instagram',
    fallbackUrl: 'https://twitter.com/Promiedos (@promiedosok)',
    subject: 'El Juego del Día para la comunidad de Promiedos (enlace directo y cero vueltas)',
    body: 'Hola gente de Promiedos,\n\nTodos los que amamos el fútbol entramos a Promiedos a mirar las tablas, los historiales y los resultados al minuto.\n\nCreamos Playmaker (https://playmaker.best/es/?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es), una web gratuita, liviana y sin rodeos con 12 desafíos diarios de fútbol pensados para verdaderos fanáticos: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSabemos que la comunidad de Promiedos es la más futbolera de todas y discute cada dato en los comentarios. Sin tocar nada de código, pueden compartir un enlace directo diario en sus redes o portada como "El Juego del Día":\n- Hub del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Cadena de Jugadores: https://playmaker.best/es/games/player_chain.html?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Jugó Con: https://playmaker.best/es/games/played_with.html?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nPueden probar los 12 juegos acá: https://playmaker.best/es/?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi les copa la idea, avísennos y charlamos cómo armar el enlace diario para su comunidad.\n\nAbrazo grande,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Relevo (Vocento)',
    category: 'Medio Deportivo (España)',
    email: 'publi@relevo.com',
    fallbackChannel: 'Redacción Email / Twitter DM',
    fallbackUrl: 'redaccion@relevo.com (Twitter: @relevo)',
    subject: 'Propuesta editorial para Relevo: Pasatiempos diarios de fútbol listos para enlazar',
    body: 'Hola equipo de Relevo,\n\nNos encanta el tono fresco y la forma visual con la que conectan con los aficionados en Relevo.\n\nPor eso queríamos presentarles Playmaker (https://playmaker.best/es/?utm_source=relevo_vocento&utm_medium=outreach_email&utm_campaign=partner_outreach_es): un arcade gratuito de 12 pasatiempos diarios de fútbol con estética moderna y datos reales: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden enlazar hoy mismo "El Pasatiempo del Día" en artículos, boletines o hilos de X para abrir conversación cada mañana:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=relevo_vocento&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Esto y Aquello (intersecciones de clubes y títulos): https://playmaker.best/es/games/this_and_that.html?utm_source=relevo_vocento&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Once Inicial y Cualquiera Menos, con resultados compartibles sin spoilers.\n\nSi más adelante su equipo quisiera valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial.\n\nPueden probar los 12 juegos en directo aquí: https://playmaker.best/es/?utm_source=relevo_vocento&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Tendrían unos minutos esta semana para ver si encaja en su sección digital, newsletter o redes?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=relevo_vocento&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Revista Panenka',
    category: 'Cultura & Revista (España)',
    email: 'publicidad@panenka.org',
    fallbackChannel: 'Twitter DM / Editorial',
    fallbackUrl: 'https://twitter.com/RevistaPanenka (redaccion@panenka.org)',
    subject:
      'Colaboración editorial para Panenka: Pasatiempos diarios de cultura y memoria futbolera',
    body: 'Hola equipo de Panenka,\n\nPanenka es el hogar de la memoria y la cultura futbolera en nuestro idioma.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=revista_panenka&utm_medium=outreach_email&utm_campaign=partner_outreach_es), una plataforma gratuita con 12 retos diarios donde el valor no está en adivinar marcadores, sino en recordar la historia del juego: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCreemos que recomendar un enlace diario en su web o newsletter encajaría con el paladar del lector de Panenka, ofreciendo un pasatiempo diario limpio y sin fricción técnica:\n- Pasaporte FC (sellos progresivos de nacionalidades por club): https://playmaker.best/es/games/passport_fc.html?utm_source=revista_panenka&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Destino de Fichaje (trayectorias paso a paso): https://playmaker.best/es/games/transfer_destination.html?utm_source=revista_panenka&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Cadena de Jugadores y Jugó Con.\n\nPueden ver los 12 modos en https://playmaker.best/es/?utm_source=revista_panenka&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Les gustaría que intercambiemos impresiones sobre una recomendación editorial o en su newsletter?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=revista_panenka&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'ElDesmarque (Mediaset)',
    category: 'Medio Deportivo (España)',
    email: 'redaccion@eldesmarque.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://twitter.com/eldesmarque',
    subject: 'Enlaces diarios de trivia futbolera para la cobertura club a club de ElDesmarque',
    body: 'Hola equipo de ElDesmarque,\n\nNos ponemos en contacto para presentarles una propuesta editorial sin carga técnica orientada a enriquecer la cobertura diaria de sus lectores en ElDesmarque.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=eldesmarque_mediaset&utm_medium=outreach_email&utm_campaign=partner_outreach_es), una suite gratuita de 12 juegos diarios de fútbol basados en datos oficiales: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nPara un medio con el volumen y la cobertura club a club de ElDesmarque, enlazar retos diarios en artículos, boletines o redes ofrece ventajas inmediatas sin tocar su infraestructura:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=eldesmarque_mediaset&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Conexión de Clubes: https://playmaker.best/es/games/club_connect.html?utm_source=eldesmarque_mediaset&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Top Fichajes y Compañeros, con renovación diaria automática a las 00:00 UTC.\n\nSi más adelante su equipo quisiera valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial.\n\nPueden probar los 12 juegos en directo aquí: https://playmaker.best/es/?utm_source=eldesmarque_mediaset&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Con qué persona de su equipo editorial o digital podríamos comentarlo?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=eldesmarque_mediaset&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Futbol Sites / Bolavip',
    category: 'Red de Medios (LatAm)',
    email: 'contact@futbolsites.net',
    fallbackChannel: 'Web Form',
    fallbackUrl: 'https://bolavip.com/info/contact',
    subject:
      'Retos diarios de fútbol listos para enlazar en la red de Futbol Sites (Bolavip, RedGol)',
    body: 'Hola equipo de Futbol Sites,\n\nConocemos el alcance de su red de medios deportivos en América Latina y el mercado hispano de Estados Unidos (Bolavip, RedGol, DaleAlbo, etc.).\n\nHemos desarrollado Playmaker (https://playmaker.best/es/?utm_source=futbol_sites_bolavip&utm_medium=outreach_email&utm_campaign=partner_outreach_es), una plataforma gratuita con 12 juegos diarios de trivia y lógica futbolera basados en datos reales: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nLos retos diarios son una herramienta directa para fomentar hábitos de regreso y debate en redes y newsletters sin sobrecargar a sus equipos de ingeniería:\n- Hub de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=futbol_sites_bolavip&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Hub del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=futbol_sites_bolavip&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Máximos Goleadores y Más o Menos listos para enlazar desde sus portales regionales.\n\nSi más adelante su equipo quisiera valorar una integración co-brandeada a medida para su red, evaluamos pilotos dedicados únicamente tras una llamada inicial.\n\nPueden ver la plataforma en vivo aquí: https://playmaker.best/es/?utm_source=futbol_sites_bolavip&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Podríamos coordinar una breve llamada de 10 minutos con su equipo editorial o de alianzas?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=futbol_sites_bolavip&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Somos Invictos',
    category: 'Comunidad & Medios (México/LatAm)',
    email: 'contacto@somosinvictos.com',
    fallbackChannel: 'Web Form / Twitter DM',
    fallbackUrl: 'https://somosinvictos.com/contactanos/ (Twitter: @SomosInvictos)',
    subject: 'Dinámica diaria "Supera mi puntuación" para la comunidad de Somos Invictos',
    body: 'Hola equipo de Somos Invictos,\n\nSeguimos a diario el contenido y los debates que generan con la comunidad futbolera más apasionada de redes.\n\nCreamos Playmaker (https://playmaker.best/es/?utm_source=somos_invictos&utm_medium=outreach_email&utm_campaign=partner_outreach_es), un arcade gratuito con 12 retos diarios donde los aficionados ponen a prueba cuánto saben de fútbol internacional: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCreemos que lanzar una dinámica de "Supera mi puntuación" en sus redes o sitio con enlaces directos y cero configuración encendería los comentarios cada mañana:\n- Compañeros: https://playmaker.best/es/games/teammates.html?utm_source=somos_invictos&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Esto y Aquello: https://playmaker.best/es/games/this_and_that.html?utm_source=somos_invictos&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Hub de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=somos_invictos&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nPueden probar los 12 retos en vivo acá: https://playmaker.best/es/?utm_source=somos_invictos&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Qué les parece si armamos un reto diario sencillo para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=somos_invictos&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'JuanFutbol',
    category: 'Medio Joven (México)',
    email: 'hey@juanfutbol.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://twitter.com/juanfutbol',
    subject: 'Reto diario "Supera mi puntuación" para la comunidad de JuanFutbol',
    body: 'Hola compas de JuanFutbol,\n\nUstedes tienen la vibra más entretenida y cercana del fútbol digital en México y Latinoamérica.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=juanfutbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es), una plataforma gratuita con 12 mini-juegos diarios con sabor futbolero puro: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCreemos que armar un "Desafío del Día" en sus redes, newsletter o notas con un enlace directo sería un hitazo para su comunidad: engancha en 2 minutos, no requiere nada de desarrollo y arma piques buenísimos en comentarios:\n- Cualquiera Menos: https://playmaker.best/es/games/anyone_but.html?utm_source=juanfutbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Más o Menos: https://playmaker.best/es/games/more_or_less.html?utm_source=juanfutbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Compañeros y Once Inicial listos para retar a la banda.\n\nPueden echarle un ojo a los 12 juegos aquí: https://playmaker.best/es/?utm_source=juanfutbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Les late que platiquemos 5 minutos para armar una dinámica juntos?\n\nUn saludo,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=juanfutbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'La Media Inglesa',
    category: 'Comunidad & YouTube (España)',
    email: 'info@lamediainglesa.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://twitter.com/LaMediaInglesa',
    subject: 'Reto diario "Supera mi puntuación" de Premier League para La Media Inglesa',
    body: 'Hola equipo de La Media Inglesa,\n\nSabemos lo mucho que disfruta su comunidad con los debates de historia, fichajes y anécdotas de jugadores en cada directo, podcast y video.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=la_media_inglesa&utm_medium=outreach_email&utm_campaign=partner_outreach_es), una plataforma gratuita con 12 desafíos diarios de memoria futbolera basados en datos reales: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nPensamos que un segmento rápido de "Supera mi puntuación" en sus directos, podcast o descripción de YouTube encajaría al instante con sus seguidores, sin ninguna configuración:\n- Hub diario de Premier League: https://playmaker.best/es/ligas/premier-league/?utm_source=la_media_inglesa&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Compañeros: https://playmaker.best/es/games/teammates.html?utm_source=la_media_inglesa&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n- Once Inicial y Jugó Con: https://playmaker.best/es/games/linem_up.html?utm_source=la_media_inglesa&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nPueden probar los 12 juegos en directo aquí: https://playmaker.best/es/?utm_source=la_media_inglesa&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\n¿Les gustaría que conversemos brevemente sobre un reto diario para su comunidad?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=la_media_inglesa&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
];

// ENGLISH PROSPECTS WITH VERIFIED FALLBACKS
const ENGLISH_LEADS = [
  {
    company: 'FotMob',
    category: 'Scores & Stats App (Global)',
    email: 'sales@fotmob.com',
    fallbackChannel: 'Web Form / LinkedIn',
    fallbackUrl: 'https://fotmob.com/contact',
    subject: 'Daily Football Challenges Ready to Link for FotMob (Mid-Week Fan Engagement)',
    body: 'Hi FotMob Partnerships Team,\n\nFotMob provides the cleanest match stats experience in world football, and we know sports apps always look for compelling mid-week hooks between major fixtures.\n\nWe built Playmaker (https://playmaker.best/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can share direct daily links to live modes and competition hubs:\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Top Scorers: https://playmaker.best/games/top_scorers.html?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Played With & Teammates: fast 2-minute challenges that reset automatically every day at 00:00 UTC.\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call.\n\nYou can test all 12 live puzzles here: https://playmaker.best/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nWould someone on your partnerships or editorial team be open to a quick 10-minute chat?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Fantasy Football Scout',
    category: 'Fantasy Premier League',
    email: 'support@fantasyfootballscout.co.uk',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://twitter.com/FFScout',
    subject: 'Ready-to-Link Daily Football Puzzles for Fantasy Football Scout Readers',
    body: 'Hi Fantasy Football Scout Team,\n\nFFScout is the definitive home for FPL managers looking for statistical edges, and fantasy managers have an obsessive memory for player transfers, lineups, and goalscoring history.\n\nWe built Playmaker (https://playmaker.best/?utm_source=fantasy_football_scout&utm_medium=outreach_email&utm_campaign=partner_outreach_en), a free collection of 12 daily football puzzles backed by verified data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nAdding a ready-to-use daily challenge link to FFScout articles, Scout Notes, or newsletters during international breaks and mid-week lulls requires zero engineering work:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=fantasy_football_scout&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Lin\'em Up (daily starting XI recall): https://playmaker.best/games/linem_up.html?utm_source=fantasy_football_scout&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Top Transfers & Top Scorers, refreshing automatically every day at 00:00 UTC.\n\nYou can play all 12 live challenges at https://playmaker.best/?utm_source=fantasy_football_scout&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nCould we explore featuring a daily challenge link in an upcoming article or newsletter for your readership?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=fantasy_football_scout&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Fantasy Football Hub',
    category: 'Fantasy Premier League',
    email: 'support@fantasyfootballhub.co.uk',
    fallbackChannel: 'Web Support Chat',
    fallbackUrl: 'https://www.fantasyfootballhub.co.uk',
    subject: 'Daily Football Challenge Links for Fantasy Football Hub Members',
    body: "Hi Fantasy Football Hub Team,\n\nYour suite of FPL AI and planning tools is top-tier. To keep Hub members engaged between gameweeks with zero engineering overhead, we'd love to share a ready-to-link daily feature.\n\nPlaymaker (https://playmaker.best/?utm_source=fantasy_football_hub&utm_medium=outreach_email&utm_campaign=partner_outreach_en) offers 12 free daily football trivia puzzles powered by verified Transfermarkt records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less.\n\nLinking a daily challenge in your member newsletter, articles, or community channels works immediately:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=fantasy_football_hub&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- More or Less (daily stat showdown): https://playmaker.best/games/more_or_less.html?utm_source=fantasy_football_hub&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Teammates & Lin'em Up, with spoiler-free share grids for community threads.\n\nYou can preview all 12 challenges live at: https://playmaker.best/?utm_source=fantasy_football_hub&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nWould you be open to a brief chat about featuring a daily challenge link for Hub members?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=fantasy_football_hub&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nIf you prefer not to receive future emails from us, simply reply with \"unsubscribe\" and we will remove you immediately.",
  },
  {
    company: 'Football365 (Planet Sport)',
    category: 'Digital Football Media (UK)',
    email: 'theeditor@football365.com',
    fallbackChannel: 'Commercial Email / Web Form',
    fallbackUrl: 'info@planetsport.com / https://www.planetsport.com/contact',
    subject: 'Ready-to-Link Daily Football Puzzles for Football365 & Mailbox Readers',
    body: 'Hi Football365 Editorial Team,\n\nFootball365 has long been home to the sharpest debate and opinion in football journalism.\n\nWe built Playmaker (https://playmaker.best/?utm_source=football365_planet_sport&utm_medium=outreach_email&utm_campaign=partner_outreach_en), a fast, mobile-first arcade of 12 daily football puzzles powered by verified historical data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero editorial or engineering burden, you can link directly to a daily challenge inside Mediawatch, Mailbox, or newsletters to spark instant reader debate:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=football365_planet_sport&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- This & That (football overlap trivia): https://playmaker.best/games/this_and_that.html?utm_source=football365_planet_sport&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Anyone But & Player Chain, resetting automatically every day at 00:00 UTC.\n\nIf the Planet Sport team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call.\n\nYou can test all 12 puzzles live here: https://playmaker.best/?utm_source=football365_planet_sport&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nWould you have 5 minutes to discuss featuring a daily editorial link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=football365_planet_sport&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Squawka',
    category: 'Football Stats & Gaming (UK)',
    email: 'support@squawka.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://twitter.com/Squawka',
    subject: 'Daily Data-Driven Football Challenges Ready to Link for Squawka',
    body: 'Hi Squawka Team,\n\nSquawka has pioneered football data visualization and fan engagement for years.\n\nWe created Playmaker (https://playmaker.best/?utm_source=squawka&utm_medium=outreach_email&utm_campaign=partner_outreach_en), a free arcade of 12 daily football knowledge games powered by verified historical records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nSquawka readers live and breathe stats. Sharing a ready-to-use daily challenge link in your articles, newsletters, or social posts drives immediate replies with zero setup:\n- More or Less (daily football stats showdown): https://playmaker.best/games/more_or_less.html?utm_source=squawka&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Top Scorers: https://playmaker.best/games/top_scorers.html?utm_source=squawka&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Club Connect & Premier League Hub: https://playmaker.best/leagues/premier-league/?utm_source=squawka&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nCheck out all 12 live modes here: https://playmaker.best/?utm_source=squawka&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nCould we connect with your editorial or social team about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=squawka&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'This Is Anfield',
    category: 'Club Fan Media (Liverpool FC)',
    email: 'thisisanfield@thisisanfield.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://twitter.com/thisisanfield',
    subject: 'Daily "Beat My Score" Football Challenges for This Is Anfield Readers',
    body: 'Hi This Is Anfield Team,\n\nThis Is Anfield is the premier independent community for Liverpool supporters worldwide.\n\nWe developed Playmaker (https://playmaker.best/?utm_source=this_is_anfield&utm_medium=outreach_email&utm_campaign=partner_outreach_en), a free suite of 12 daily football challenges powered by verified career and transfer records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nBetween matchdays, you can drop a zero-setup "Beat My Score" daily challenge link into articles, newsletters, or podcast show notes to spark debate among Reds fans:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=this_is_anfield&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Teammates & Played With: https://playmaker.best/games/teammates.html?utm_source=this_is_anfield&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Lin\'em Up & Passport FC: https://playmaker.best/games/linem_up.html?utm_source=this_is_anfield&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nYou can try all 12 live challenges at: https://playmaker.best/?utm_source=this_is_anfield&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nWould you be open to featuring a daily challenge link in an upcoming newsletter or podcast episode?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=this_is_anfield&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Sofascore',
    category: 'Live Scores & Ratings (Global)',
    email: 'partnerships@sofascore.com',
    fallbackChannel: 'Corporate Form / Advertising',
    fallbackUrl: 'advertising@sofascore.com / https://corporate.sofascore.com/contact',
    subject: 'Daily Football Challenges Ready to Link for Sofascore (Non-Matchday Engagement)',
    body: 'Hi Sofascore Partnerships Team,\n\nSofascore is the global leader in player ratings and statistical depth.\n\nWe built Playmaker (https://playmaker.best/?utm_source=sofascore&utm_medium=outreach_email&utm_campaign=partner_outreach_en), a free arcade of 12 daily football knowledge games backed by verified Transfermarkt records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can link fans directly to live daily puzzles on non-match days:\n- More or Less (daily stat comparisons): https://playmaker.best/games/more_or_less.html?utm_source=sofascore&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Top Scorers: https://playmaker.best/games/top_scorers.html?utm_source=sofascore&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Champions League Hub: https://playmaker.best/leagues/champions-league/?utm_source=sofascore&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call.\n\nPreview all 12 live modes here: https://playmaker.best/?utm_source=sofascore&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nWould someone on your editorial or partnerships team be open to a quick 10-minute chat?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=sofascore&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: '365Scores',
    category: 'Live Scores & Alerts',
    email: 'Partners@365scores.com',
    fallbackChannel: 'Advertisers Email',
    fallbackUrl: 'Advertisers@365scores.com',
    subject: 'Daily Football Puzzles Ready to Link for 365Scores Fans',
    body: 'Hi 365Scores Partnerships Team,\n\n365Scores commands one of the most engaged sports notification audiences in the world.\n\nWe developed Playmaker (https://playmaker.best/?utm_source=365scores&utm_medium=outreach_email&utm_campaign=partner_outreach_en), a free arcade of 12 daily football knowledge games powered by verified career and transfer data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nBetween matchdays, your editorial or social team can share direct daily challenge links with zero setup required:\n- Champions League Hub: https://playmaker.best/leagues/champions-league/?utm_source=365scores&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Player Chain: https://playmaker.best/games/player_chain.html?utm_source=365scores&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Anyone But & Top Transfers, resetting automatically daily at 00:00 UTC.\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call.\n\nYou can test all 12 live puzzles here: https://playmaker.best/?utm_source=365scores&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nCould we schedule a brief introductory call with your editorial or partnerships team?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=365scores&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Livesport / Flashscore',
    category: 'Live Scores & Media',
    email: 'info@livesport.eu',
    fallbackChannel: 'Sales Portal',
    fallbackUrl: 'https://www.livesport.eu/sales',
    subject: 'Editorial Links: 12 Daily Football Trivia Puzzles for Flashscore News',
    body: 'Hi Livesport Team,\n\nAs the network powering Flashscore across global markets, you deliver real-time match data and news to millions of fans.\n\nWe built Playmaker (https://playmaker.best/?utm_source=livesport_flashscore&utm_medium=outreach_email&utm_campaign=partner_outreach_en), a clean, fast suite of 12 daily football puzzles backed by verified Transfermarkt records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nFeaturing direct daily links inside Flashscore News articles or newsletters gives fans an engaging mid-week habit with zero engineering maintenance:\n- Champions League Hub: https://playmaker.best/leagues/champions-league/?utm_source=livesport_flashscore&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Club Connect: https://playmaker.best/games/club_connect.html?utm_source=livesport_flashscore&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n- Transfer Destination & Top Scorers, updated automatically every morning.\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call.\n\nYou can test all 12 puzzles directly at: https://playmaker.best/?utm_source=livesport_flashscore&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nWould you be open to connecting us with the relevant person on your editorial or business development team?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=livesport_flashscore&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
];

/**
 * Creates custom UI menu in Google Spreadsheet
 */
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('⚽ Playmaker Outreach')
    .addItem("1. 🇪🇸 Inicializar pestaña 'Outreach - Spanish'", 'setupSpanishOutreachTab')
    .addItem("2. 🇬🇧 Inicializar pestaña 'Outreach - English'", 'setupEnglishOutreachTab')
    .addSeparator()
    .addItem('3. 🔍 Auto-Prospectar y añadir dominios (En vivo)', 'promptProspectDomains')
    .addSeparator()
    .addItem('4. 📨 Enviar correos pendientes (Pestaña Activa)', 'batchSendActiveTabOutreach')
    .addItem('5. 🔍 Detectar rebotados (Bounces) desde Gmail', 'detectAndMarkBounces')
    .addSeparator()
    .addItem("6. 🔄 Reintentar solo filas con 'ERROR' (Pestaña Activa)", 'resetErrorsToReady')
    .addToUi();
}

/**
 * Sets up a designated outreach sheet with leads & headers
 */
function setupSheetTab(tabName, leads) {
  const ss = getTargetSpreadsheet();
  let sheet = ss.getSheetByName(tabName);

  if (!sheet) {
    sheet = ss.insertSheet(tabName);
  }

  const existingRows = sheet.getLastRow();
  if (existingRows <= 1) {
    sheet.clear();
    sheet.appendRow(HEADERS);

    leads.forEach((lead) => {
      sheet.appendRow(
        sanitizeRow([
          'READY',
          lead.company,
          lead.category,
          lead.email,
          lead.fallbackChannel,
          lead.fallbackUrl,
          lead.subject,
          lead.body,
          '',
          '',
        ])
      );
    });
  }

  // Format header row
  const headerRange = sheet.getRange(1, 1, 1, HEADERS.length);
  headerRange
    .setBackground('#0E0E0E')
    .setFontColor('#39FF14')
    .setFontWeight('bold')
    .setHorizontalAlignment('center');

  // Status dropdown validation
  const statusRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(STATUS_OPTIONS, true)
    .build();
  sheet.getRange(2, 1, Math.max(sheet.getLastRow() - 1, 1), 1).setDataValidation(statusRule);

  // Column widths
  sheet.setFrozenRows(1);
  sheet.setColumnWidth(1, 110); // Status
  sheet.setColumnWidth(2, 220); // Company
  sheet.setColumnWidth(3, 160); // Category
  sheet.setColumnWidth(4, 230); // Primary Email
  sheet.setColumnWidth(5, 180); // Fallback Channel
  sheet.setColumnWidth(6, 260); // Fallback URL / Handle
  sheet.setColumnWidth(7, 300); // Subject
  sheet.setColumnWidth(8, 420); // Body
  sheet.setColumnWidth(9, 170); // Timestamp
  sheet.setColumnWidth(10, 250); // Notes / Log

  Logger.log('Tab ' + tabName + ' configured with ' + leads.length + ' leads.');
  return 'Setup completed for ' + tabName;
}

function setupSpanishOutreachTab() {
  return setupSheetTab(OUTREACH_TAB_ES, SPANISH_LEADS);
}

function setupEnglishOutreachTab() {
  return setupSheetTab(OUTREACH_TAB_EN, ENGLISH_LEADS);
}

/**
 * 🔍 Interactive UI Modal to auto-prospect domains directly inside Google Sheets
 */
function promptProspectDomains() {
  const ui = SpreadsheetApp.getUi();
  const response = ui.prompt(
    '🔍 Auto-Prospectar Nuevas Webs / Apps de Fútbol',
    'Introduce uno o varios dominios (separados por coma o salto de línea):\nEjemplo: managingmadrid.com, whoareya.com, fotmob.com',
    ui.ButtonSet.OK_CANCEL
  );

  if (response.getSelectedButton() !== ui.Button.OK) return;
  const text = response.getResponseText().trim();
  if (!text) return;

  const langResponse = ui.prompt(
    'Idioma de la propuesta',
    '¿En qué idioma quieres redactar las propuestas para estos dominios?\nEscribe ES (Español) o EN (Inglés):',
    ui.ButtonSet.OK_CANCEL
  );
  if (langResponse.getSelectedButton() !== ui.Button.OK) return;
  const isSpanish = !langResponse.getResponseText().trim().toUpperCase().includes('EN');

  const rawDomains = text.split(/[\n,;]+/);
  let addedCount = 0;
  let errors = [];

  rawDomains.forEach((raw) => {
    const d = raw.trim();
    if (d) {
      try {
        const res = prospectAndAddDomain(d, isSpanish);
        if (res && res.success) addedCount++;
      } catch (err) {
        errors.push(d + ' (' + (err.message || String(err)) + ')');
      }
    }
  });

  const tabName = isSpanish ? OUTREACH_TAB_ES : OUTREACH_TAB_EN;
  let summaryMsg =
    '✅ ¡Proceso completado!\nSe agregaron ' +
    addedCount +
    " prospectos nuevos a la pestaña '" +
    tabName +
    "' en estado 'PENDING_REVIEW' para revisión.";
  if (errors.length > 0) {
    summaryMsg += '\n\n⚠️ No se pudieron analizar:\n- ' + errors.join('\n- ');
  }
  ui.alert('Resultado de Auto-Prospección', summaryMsg, ui.ButtonSet.OK);
}

/**
 * Crawls a domain, extracts emails/forms/socials, creates tailored pitch, and appends to Sheet
 */
function prospectAndAddDomain(rawDomain, isSpanish) {
  const domain = validateAndNormalizeDomain(rawDomain);

  const ss = getTargetSpreadsheet();
  const tabName = isSpanish ? OUTREACH_TAB_ES : OUTREACH_TAB_EN;

  // Prevent duplicates across both Spanish and English tabs before any sheet mutation or HTTP call
  if (isDomainDuplicateAcrossTabs(ss, domain)) {
    return { success: false, duplicate: true, domain: domain };
  }

  let sheet = ss.getSheetByName(tabName);
  if (!sheet) {
    if (isSpanish) setupSpanishOutreachTab();
    else setupEnglishOutreachTab();
    sheet = ss.getSheetByName(tabName);
    if (isDomainDuplicateAcrossTabs(ss, domain)) {
      return { success: false, duplicate: true, domain: domain };
    }
  }

  // 1. Fetch Homepage (following bounded same-site redirects with followRedirects: false)
  let html = '';
  let canonicalBaseUrl = 'https://' + domain;
  const homeHeaders = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' };
  try {
    const homeFetch = fetchWithBoundedSameSiteRedirects(canonicalBaseUrl, domain, {
      headers: homeHeaders,
    });
    if (homeFetch.baseUrl) {
      canonicalBaseUrl = homeFetch.baseUrl;
    }
    if (homeFetch.response && homeFetch.statusCode === 200) {
      html = homeFetch.response.getContentText() || '';
    }
  } catch (e) {
    try {
      const httpHomeFetch = fetchWithBoundedSameSiteRedirects('http://' + domain, domain, {});
      if (httpHomeFetch.baseUrl) {
        canonicalBaseUrl = httpHomeFetch.baseUrl;
      }
      if (httpHomeFetch.response && httpHomeFetch.statusCode === 200) {
        html = httpHomeFetch.response.getContentText() || '';
      }
    } catch (e2) {}
  }

  // Extract Company Name / Title
  let company = domain.split('.')[0];
  company = company.charAt(0).toUpperCase() + company.slice(1);
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleMatch && titleMatch[1]) {
    const rawTitle = titleMatch[1].split(/[-–|:•]/)[0].trim();
    if (rawTitle.length >= 2 && rawTitle.length <= 40) {
      company = rawTitle;
    }
  }

  // Extract Emails
  const emailRegex = /[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+/g;
  let foundEmails = html.match(emailRegex) || [];
  let cleanEmails = [];
  foundEmails.forEach((e) => {
    const em = e.toLowerCase().trim();
    if (
      !em.match(/\.(png|jpg|jpeg|gif|svg|webp|css|js)$/i) &&
      !em.includes('example.com') &&
      !em.includes('wixpress') &&
      !em.includes('sentry') &&
      !cleanEmails.includes(em)
    ) {
      cleanEmails.push(em);
    }
  });

  // 2. Fetch Contact subpage if needed (reusing resolved canonical base URL)
  let fallbackFormUrl = '';
  const subpages = isSpanish
    ? ['contacto', 'contact', 'acerca', 'about', 'publicidad', 'aviso-legal']
    : ['contact', 'contact-us', 'about', 'about-us', 'advertise'];

  for (let s = 0; s < subpages.length; s++) {
    const subUrl = canonicalBaseUrl + '/' + subpages[s];
    try {
      const subFetch = fetchWithBoundedSameSiteRedirects(subUrl, domain, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      if (subFetch.response && subFetch.statusCode === 200) {
        fallbackFormUrl = subFetch.finalUrl || subUrl;
        const subHtml = subFetch.response.getContentText() || '';
        const subMatches = subHtml.match(emailRegex) || [];
        subMatches.forEach((e) => {
          const em = e.toLowerCase().trim();
          if (!em.match(/\.(png|jpg|jpeg|gif|svg|webp)$/i) && !cleanEmails.includes(em)) {
            cleanEmails.push(em);
          }
        });
        if (cleanEmails.length > 0) break;
      }
    } catch (e) {}
  }

  // 3. Extract Social handles
  let twitterHandle = '';
  let linkedinUrl = '';
  const twMatch = html.match(/(?:twitter\.com|x\.com)\/([a-zA-Z0-9_]{1,30})/i);
  if (twMatch && !twMatch[1].match(/(share|intent|home|search)/i)) {
    twitterHandle = '@' + twMatch[1];
  }
  const liMatch = html.match(/linkedin\.com\/(?:company|in)\/([a-zA-Z0-9_-]+)/i);
  if (liMatch) {
    linkedinUrl = 'https://linkedin.com/company/' + liMatch[1];
  }

  // Primary Email selection (prefer contact/info/sales/partnerships or first)
  let primaryEmail = '';
  if (cleanEmails.length > 0) {
    const preferred = cleanEmails.find(
      (e) =>
        e.includes('contact') ||
        e.includes('info') ||
        e.includes('partner') ||
        e.includes('sales') ||
        e.includes('redaccion')
    );
    primaryEmail = preferred || cleanEmails[0];
  }

  // Build Fallback Details
  let fallbackChannel = 'Web Form / Direct';
  let fallbackUrl = fallbackFormUrl || canonicalBaseUrl;
  if (twitterHandle) {
    fallbackUrl += ' (Twitter: ' + twitterHandle + ')';
    fallbackChannel = fallbackFormUrl ? 'Web Form / Twitter DM' : 'Twitter DM';
  } else if (linkedinUrl) {
    fallbackUrl += ' (LinkedIn: ' + linkedinUrl + ')';
    fallbackChannel = fallbackFormUrl ? 'Web Form / LinkedIn' : 'LinkedIn';
  }

  // Detect partner category & build category-aware live-link pitch
  const detectedCategory = detectProspectCategory(domain, company, html, isSpanish);
  const pitch = buildDynamicOutreachPitch({
    company: company,
    domain: domain,
    categoryKey: detectedCategory.key,
    isSpanish: isSpanish,
  });
  const subject = pitch.subject;
  const body = pitch.body;

  const initialStatus = primaryEmail ? 'PENDING_REVIEW' : 'NEEDS_FALLBACK';
  const notesLog = primaryEmail
    ? 'Auto-prospectado desde ' + domain + ' (Pendiente de revisión)'
    : 'Auto-prospectado desde ' +
      domain +
      ' — Sin email público detectado. Requiere contacto manual (Fallback Channel)';

  sheet.appendRow(
    sanitizeRow([
      initialStatus,
      company,
      detectedCategory.label,
      primaryEmail,
      fallbackChannel,
      fallbackUrl,
      subject,
      body,
      '',
      notesLog,
    ])
  );

  // Apply status dropdown validation to newly appended row
  const lastRow = sheet.getLastRow();
  const statusRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(STATUS_OPTIONS, true)
    .build();
  sheet.getRange(lastRow, 1).setDataValidation(statusRule);

  return { success: true, company: company, email: primaryEmail, domain: domain };
}

/**
 * Reads an integer configuration value from Script Properties with bounds validation.
 */
function getConfiguredIntProperty(propertyName, defaultValue, minValue) {
  try {
    const props = PropertiesService.getScriptProperties();
    const raw = props ? props.getProperty(propertyName) : null;
    if (raw === null || raw === undefined || String(raw).trim() === '') {
      return defaultValue;
    }
    const parsed = parseInt(String(raw).trim(), 10);
    if (!Number.isFinite(parsed) || parsed < minValue) {
      return defaultValue;
    }
    return parsed;
  } catch (err) {
    return defaultValue;
  }
}

/**
 * Computes a jittered pause duration between MIN_SEND_DELAY_MS and MAX_SEND_DELAY_MS (inclusive).
 */
function getRandomSendDelayMs() {
  return (
    MIN_SEND_DELAY_MS + Math.floor(Math.random() * (MAX_SEND_DELAY_MS - MIN_SEND_DELAY_MS + 1))
  );
}

/**
 * Scans both Spanish and English outreach tabs and builds a Map of normalized lowercase
 * recipient emails that already have a suppressed status (SENT, BOUNCED, FALLBACK_SENT, UNSUBSCRIBED).
 */
function buildSuppressedRecipientsMap(ss) {
  const suppressed = new Map();
  const tabs = [OUTREACH_TAB_ES, OUTREACH_TAB_EN];

  for (let t = 0; t < tabs.length; t++) {
    const tabName = tabs[t];
    const tabSheet = ss.getSheetByName(tabName);
    if (!tabSheet) continue;

    const data = tabSheet.getDataRange().getValues();
    for (let r = 1; r < data.length; r++) {
      const rowStatus = String(data[r][0] || '')
        .trim()
        .toUpperCase();
      if (SUPPRESSED_SEND_STATUSES.indexOf(rowStatus) === -1) continue;

      const email = String(data[r][3] || '')
        .trim()
        .toLowerCase();
      if (email && !suppressed.has(email)) {
        suppressed.set(email, { status: rowStatus, tab: tabName });
      }
    }
  }

  return suppressed;
}

/**
 * Sends pending emails for the currently selected active tab (or Spanish by default)
 * with concurrency locking, Gmail quota reserve checks, per-run send cap,
 * cross-tab/same-run deduplication, jittered pacing, and execution-time budgeting.
 */
function batchSendActiveTabOutreach() {
  const lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(LOCK_WAIT_MS)) {
    Logger.log('Batch send skipped: another send run is already active (script lock unavailable).');
    return {
      sent: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'locked',
      remainingQuota: null,
    };
  }

  const startTimeMs = Date.now();

  try {
    const ss = getTargetSpreadsheet();
    let sheet = ss.getActiveSheet();

    if (!sheet || (sheet.getName() !== OUTREACH_TAB_ES && sheet.getName() !== OUTREACH_TAB_EN)) {
      sheet = ss.getSheetByName(OUTREACH_TAB_ES);
    }

    if (!sheet) {
      throw new Error('No se encontró la pestaña de outreach. Ejecuta la inicialización primero.');
    }

    const batchSendCap = getConfiguredIntProperty(
      BATCH_SEND_CAP_PROPERTY,
      DEFAULT_BATCH_SEND_CAP,
      1
    );
    const quotaReserve = getConfiguredIntProperty(QUOTA_RESERVE_PROPERTY, DEFAULT_QUOTA_RESERVE, 0);

    let remainingQuota = MailApp.getRemainingDailyQuota();
    if (remainingQuota <= quotaReserve) {
      Logger.log(
        'Batch send stopped before starting on ' +
          sheet.getName() +
          ': remaining Gmail quota (' +
          remainingQuota +
          ') is at or below reserve (' +
          quotaReserve +
          ').'
      );
      return {
        sent: 0,
        skipped: 0,
        errors: 0,
        stoppedReason: 'quota_reserve',
        remainingQuota: remainingQuota,
      };
    }

    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) {
      return {
        sent: 0,
        skipped: 0,
        errors: 0,
        stoppedReason: 'completed',
        remainingQuota: remainingQuota,
      };
    }

    const suppressedRecipients = buildSuppressedRecipientsMap(ss);

    let sentCount = 0;
    let skippedCount = 0;
    let errorCount = 0;
    let stoppedReason = 'completed';

    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const status = String(row[0] || '')
        .trim()
        .toUpperCase();
      const company = row[1];
      const recipient = String(row[3] || '').trim();
      const subject = row[6];
      const body = row[7];
      const rowIndex = i + 1;

      if (status !== 'READY' || !recipient || !recipient.includes('@')) {
        continue;
      }

      if (Date.now() - startTimeMs >= MAX_EXECUTION_MS) {
        stoppedReason = 'time_limit';
        break;
      }

      if (sentCount >= batchSendCap) {
        stoppedReason = 'batch_cap';
        break;
      }

      const normalizedRecipient = recipient.toLowerCase();
      if (suppressedRecipients.has(normalizedRecipient)) {
        const matchInfo = suppressedRecipients.get(normalizedRecipient);
        const dedupeNote =
          'Skipped duplicate recipient: already marked ' +
          matchInfo.status +
          ' in ' +
          matchInfo.tab;
        sheet.getRange(rowIndex, 1).setValue('SKIP');
        sheet.getRange(rowIndex, 10).setValue(sanitizeCellValue(dedupeNote));
        skippedCount++;
        Logger.log('Skipped duplicate email: ' + recipient + ' (' + dedupeNote + ')');
        continue;
      }

      remainingQuota = MailApp.getRemainingDailyQuota();
      if (remainingQuota <= quotaReserve) {
        stoppedReason = 'quota_reserve';
        break;
      }

      try {
        GmailApp.sendEmail(recipient, subject, body, {
          name: SENDER_NAME,
        });

        sheet.getRange(rowIndex, 1).setValue('SENT');
        sheet.getRange(rowIndex, 9).setValue(new Date().toISOString());
        sheet.getRange(rowIndex, 10).setValue('Successfully dispatched via Gmail');
        sentCount++;
        suppressedRecipients.set(normalizedRecipient, { status: 'SENT', tab: 'current run' });
        Logger.log('Sent email to: ' + recipient + ' (' + company + ')');

        if (Date.now() - startTimeMs < MAX_EXECUTION_MS) {
          Utilities.sleep(getRandomSendDelayMs());
        }
      } catch (err) {
        errorCount++;
        sheet.getRange(rowIndex, 1).setValue('ERROR');
        sheet.getRange(rowIndex, 10).setValue(sanitizeCellValue(err.message || String(err)));
        Logger.log('Error sending to ' + recipient + ': ' + err);
      }
    }

    remainingQuota = MailApp.getRemainingDailyQuota();

    Logger.log(
      'Batch complete on ' +
        sheet.getName() +
        '. Sent: ' +
        sentCount +
        ', Skipped: ' +
        skippedCount +
        ', Errors: ' +
        errorCount +
        ', StoppedReason: ' +
        stoppedReason +
        ', RemainingQuota: ' +
        remainingQuota
    );
    return {
      sent: sentCount,
      skipped: skippedCount,
      errors: errorCount,
      stoppedReason: stoppedReason,
      remainingQuota: remainingQuota,
    };
  } finally {
    lock.releaseLock();
  }
}

const BOUNCE_EMAIL_TOKEN_REGEX =
  /[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+/gi;

/**
 * Extracts lowercase email tokens from bounce headers (Final-Recipient / X-Failed-Recipients)
 * and plain-text message bodies into a Set for exact matching.
 */
function extractBouncedEmailsFromMessage(msg) {
  const bouncedEmails = new Set();

  const collectEmails = (text) => {
    if (!text) return;
    const matches = String(text).match(BOUNCE_EMAIL_TOKEN_REGEX);
    if (!matches) return;
    for (let i = 0; i < matches.length; i++) {
      bouncedEmails.add(matches[i].toLowerCase());
    }
  };

  if (typeof msg.getHeader === 'function') {
    collectEmails(msg.getHeader('Final-Recipient'));
    collectEmails(msg.getHeader('X-Failed-Recipients'));
  }

  if (typeof msg.getRawContent === 'function') {
    const rawContent = String(msg.getRawContent() || '');
    const headerLines = rawContent.match(
      /^(?:Final-Recipient|X-Failed-Recipients)\s*:\s*[^\r\n]+/gim
    );
    if (headerLines) {
      headerLines.forEach(collectEmails);
    }
  }

  collectEmails(typeof msg.getPlainBody === 'function' ? msg.getPlainBody() : '');
  return bouncedEmails;
}

/**
 * 🔍 AUTOMATED BOUNCE DETECTION:
 * Scans user's Gmail inbox for Delivery Status Notifications (Failure),
 * identifies the bounced recipient, and automatically updates the Sheet status to 'BOUNCED'!
 */
function detectAndMarkBounces() {
  const ss = getTargetSpreadsheet();
  const tabs = [OUTREACH_TAB_ES, OUTREACH_TAB_EN];
  let totalBouncedFound = 0;

  // Search recent English & Spanish failure notices in Gmail (past 14 days)
  const query =
    '(from:mailer-daemon OR from:postmaster) ' +
    'subject:("Delivery Status Notification (Failure)" OR "Undelivered Mail Returned to Sender" OR "Mail delivery failed" OR "Address not found" OR "No se ha podido entregar" OR "No se pudo entregar" OR "Error en la entrega" OR "Fallo en la entrega") ' +
    'newer_than:14d';
  const threads = GmailApp.search(query, 0, 40);

  if (threads.length === 0) {
    Logger.log('No delivery failure emails found in Gmail.');
    return { bounced: 0 };
  }

  const parsedMessages = [];
  threads.forEach((thread) => {
    const messages = thread.getMessages();
    messages.forEach((msg) => {
      parsedMessages.push({
        bouncedEmails: extractBouncedEmailsFromMessage(msg),
        rawBody: typeof msg.getPlainBody === 'function' ? String(msg.getPlainBody() || '') : '',
      });
    });
  });

  tabs.forEach((tabName) => {
    const sheet = ss.getSheetByName(tabName);
    if (!sheet) return;

    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return;

    // Map email -> list of 1-based row indices so duplicate rows are all updated
    const emailToRows = Object.create(null);
    for (let r = 1; r < data.length; r++) {
      const email = String(data[r][3] || '')
        .trim()
        .toLowerCase();
      if (!email) continue;
      if (!emailToRows[email]) emailToRows[email] = [];
      emailToRows[email].push(r + 1);
    }

    parsedMessages.forEach(({ bouncedEmails, rawBody }) => {
      for (const targetEmail in emailToRows) {
        if (!bouncedEmails.has(targetEmail)) continue;

        const rowIndices = emailToRows[targetEmail];
        for (let i = 0; i < rowIndices.length; i++) {
          const rowIndex = rowIndices[i];
          const currentStatus = String(data[rowIndex - 1][0] || '')
            .trim()
            .toUpperCase();

          if (currentStatus !== 'BOUNCED') {
            sheet.getRange(rowIndex, 1).setValue('BOUNCED');
            data[rowIndex - 1][0] = 'BOUNCED';

            // Extract snippet of why it failed (preserve fallback for localized notices)
            let failureReason = 'Address rejected / mailbox not found by server';
            const match =
              rawBody.match(/The response from the remote server was:\s*([^\n\r]+)/i) ||
              rawBody.match(/La respuesta del servidor remoto fue:\s*([^\n\r]+)/i) ||
              rawBody.match(/because the address couldn't be found/i);
            if (match && match[1]) {
              failureReason = match[1].trim().substring(0, 140);
            }

            sheet
              .getRange(rowIndex, 10)
              .setValue(sanitizeCellValue('BOUNCED: ' + failureReason + ' (Use Fallback Channel)'));
            totalBouncedFound++;
            Logger.log('Marked BOUNCED in ' + tabName + ' for: ' + targetEmail);
          }
        }
      }
    });
  });

  Logger.log('Bounce detection complete. Total bounced emails marked: ' + totalBouncedFound);
  return { bounced: totalBouncedFound };
}

/**
 * Safely resets ONLY 'ERROR' rows in the active outreach tab back to 'READY',
 * preserving SENT, BOUNCED, FALLBACK_SENT, UNSUBSCRIBED, SKIP, PENDING_REVIEW,
 * NEEDS_FALLBACK, and all timestamps/notes.
 */
function resetErrorsToReady() {
  const ss = getTargetSpreadsheet();
  let sheet = ss.getActiveSheet();
  if (!sheet || (sheet.getName() !== OUTREACH_TAB_ES && sheet.getName() !== OUTREACH_TAB_EN)) {
    sheet = ss.getSheetByName(OUTREACH_TAB_ES);
  }
  if (!sheet) return { reset: 0, cancelled: false };

  let ui = null;
  try {
    if (typeof SpreadsheetApp.getUi === 'function') {
      ui = SpreadsheetApp.getUi();
    }
  } catch (err) {
    ui = null;
  }

  if (ui && typeof ui.alert === 'function' && ui.ButtonSet && ui.Button) {
    const response = ui.alert(
      'Confirmar reseteo de errores',
      "¿Resetear únicamente las filas con estado 'ERROR' a 'READY' en '" +
        sheet.getName() +
        "'?\n\nLas filas en estado SENT, BOUNCED, FALLBACK_SENT, UNSUBSCRIBED, SKIP, PENDING_REVIEW y NEEDS_FALLBACK permanecerán intactas.",
      ui.ButtonSet.YES_NO
    );
    if (response !== ui.Button.YES) {
      Logger.log('resetErrorsToReady cancelled by operator on ' + sheet.getName());
      return { reset: 0, cancelled: true };
    }
  }

  let resetCount = 0;
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    for (let r = 2; r <= lastRow; r++) {
      const current = String(sheet.getRange(r, 1).getValue() || '')
        .trim()
        .toUpperCase();
      if (current === 'ERROR') {
        sheet.getRange(r, 1).setValue('READY');
        resetCount++;
      }
    }
  }

  Logger.log('resetErrorsToReady complete on ' + sheet.getName() + '. Reset: ' + resetCount);
  return { reset: resetCount, cancelled: false };
}

/**
 * Dispatches authenticated read/setup actions shared by doGet and doPost.
 */
function dispatchGetAction(action) {
  if (action === 'bounces') {
    const res = detectAndMarkBounces();
    return ContentService.createTextOutput(
      JSON.stringify({ status: 'ok', action: 'bounces', result: res })
    ).setMimeType(ContentService.MimeType.JSON);
  }

  if (action === 'setup_es') {
    const res = setupSpanishOutreachTab();
    return ContentService.createTextOutput(
      JSON.stringify({ status: 'ok', action: 'setup_es', result: res })
    ).setMimeType(ContentService.MimeType.JSON);
  }

  if (action === 'setup_en') {
    const res = setupEnglishOutreachTab();
    return ContentService.createTextOutput(
      JSON.stringify({ status: 'ok', action: 'setup_en', result: res })
    ).setMimeType(ContentService.MimeType.JSON);
  }

  return ContentService.createTextOutput(
    JSON.stringify({ status: 'unknown_action', action: action })
  ).setMimeType(ContentService.MimeType.JSON);
}

/**
 * HTTP Web App Endpoints
 */
function doGet(e) {
  return unauthorizedResponse();
}

function doPost(e) {
  let payload = {};
  if (e && e.postData && e.postData.contents) {
    try {
      const parsed = JSON.parse(e.postData.contents);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        payload = parsed;
      }
    } catch (err) {}
  }

  if (!isAuthorizedRequest(e, payload)) {
    return unauthorizedResponse();
  }

  try {
    const action = payload.action || (e && e.parameter && e.parameter.action) || 'bounces';

    if (action === 'prospect_domain') {
      const domain =
        payload.domain !== undefined ? payload.domain : e && e.parameter && e.parameter.domain;
      const isSpanish =
        payload.isSpanish !== undefined
          ? payload.isSpanish
          : e && e.parameter && e.parameter.isSpanish !== 'false';
      const res = prospectAndAddDomain(domain, isSpanish);
      return ContentService.createTextOutput(
        JSON.stringify({ status: 'ok', result: res })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    return dispatchGetAction(action);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ status: 'error', message: err.message })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}
