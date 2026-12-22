/**
 * Playmaker - Multi-Language Outreach Automation & Bounce Monitor
 * Bound to Google Spreadsheet: 1ZNJ57i7kVUYrdW4q4S3lRe4NqYUM7-lL4RQtSzX0_8Q
 */

const OUTREACH_TAB_ES = 'Outreach - Spanish';
const OUTREACH_TAB_EN = 'Outreach - English';
const SENDER_NAME_PROPERTY = 'OUTREACH_SENDER_NAME';
const REPLY_TO_PROPERTY = 'OUTREACH_REPLY_TO';
const POSTAL_ADDRESS_PROPERTY = 'OUTREACH_POSTAL_ADDRESS';
const SPREADSHEET_ID = '1ZNJ57i7kVUYrdW4q4S3lRe4NqYUM7-lL4RQtSzX0_8Q';
const OUTREACH_API_TOKEN_PROPERTY = 'OUTREACH_API_TOKEN';
const BATCH_SEND_CAP_PROPERTY = 'OUTREACH_BATCH_SEND_CAP';
const QUOTA_RESERVE_PROPERTY = 'OUTREACH_QUOTA_RESERVE';
const AUTO_RESUME_ENABLED_PROPERTY = 'OUTREACH_AUTO_RESUME_ENABLED';
const AUTO_RESUME_BATCH_CAP_PROPERTY = 'OUTREACH_AUTO_RESUME_BATCH_CAP';
const RESUME_TAB_PROPERTY = 'OUTREACH_RESUME_TAB';
const RESUME_TRIGGER_HANDLER = 'resumeBatchSendOutreach';
const DEFAULT_BATCH_SEND_CAP = 25;
const DEFAULT_QUOTA_RESERVE = 15;
const MIN_SEND_DELAY_MS = 1500;
const MAX_SEND_DELAY_MS = 3000;
const MAX_EXECUTION_MS = 270000;
const TIME_LIMIT_RESUME_DELAY_MS = 2 * 60 * 1000;
const BATCH_CAP_RESUME_DELAY_MS = 24 * 60 * 60 * 1000;
const LOCK_WAIT_MS = 0;
const STATUS_OPTIONS = [
  'PENDING_REVIEW',
  'NEEDS_FALLBACK',
  'READY',
  'SENT',
  'REPLIED',
  'BOUNCED',
  'FALLBACK_SENT',
  'UNSUBSCRIBED',
  'SKIP',
  'ERROR',
];
const SUPPRESSED_SEND_STATUSES = ['SENT', 'REPLIED', 'BOUNCED', 'FALLBACK_SENT', 'UNSUBSCRIBED'];
const EMAIL_DISPATCHED_STATUSES = ['SENT', 'REPLIED', 'BOUNCED', 'UNSUBSCRIBED'];
const REFRESHABLE_SETUP_STATUSES = ['READY', 'PENDING_REVIEW'];
const BOUNCE_PROTECTED_STATUSES = ['UNSUBSCRIBED', 'FALLBACK_SENT', 'REPLIED', 'BOUNCED'];
const REPLY_ELIGIBLE_STATUSES = ['SENT', 'FALLBACK_SENT'];
const OUTREACH_UNSUBSCRIBABLE_STATUSES = ['SENT', 'FALLBACK_SENT', 'REPLIED'];
const GMAIL_SEARCH_PAGE_SIZE = 50;
const GMAIL_SEARCH_MAX_THREADS = 500;
const DAILY_MONITOR_HANDLER = 'runDailyOutreachMonitor';
const DAILY_PIPELINE_HANDLER = 'runDailyOutreachPipeline';
const DAILY_OUTREACH_TRIGGER_HANDLERS = [DAILY_MONITOR_HANDLER, DAILY_PIPELINE_HANDLER];
const AUTO_SEND_ENABLED_PROPERTY = 'OUTREACH_AUTO_SEND_ENABLED';
const FOLLOWUP_ENABLED_PROPERTY = 'OUTREACH_FOLLOWUP_ENABLED';
const FOLLOWUP_DELAY_DAYS = 7;
const MAX_FOLLOWUP_STAGE = 2;
const FOLLOWUP_BLOCKED_STATUSES = ['REPLIED', 'BOUNCED', 'UNSUBSCRIBED', 'FALLBACK_SENT', 'SKIP'];
const WEEKLY_FALLBACK_DIGEST_HANDLER = 'sendWeeklyFallbackDigest';
const FALLBACK_QUEUE_TAB = 'Fallback Queue';
const COL_THREAD_ID = 11;
const COL_FOLLOWUP_STAGE = 12;
const COL_NEXT_ACTION_DATE = 13;
const DAILY_SEND_CAP_PROPERTY = 'OUTREACH_DAILY_SEND_CAP';
const PER_TAB_SHARE_PROPERTY = 'OUTREACH_PER_TAB_SHARE';
const BOUNCE_RATE_MAX_PCT_PROPERTY = 'OUTREACH_BOUNCE_RATE_MAX_PCT';
const BOUNCE_MIN_SAMPLE_PROPERTY = 'OUTREACH_BOUNCE_MIN_SAMPLE';
const BOUNCE_RUN_MAX_PROPERTY = 'OUTREACH_BOUNCE_RUN_MAX';
const BOUNCE_WINDOW_DAYS_PROPERTY = 'OUTREACH_BOUNCE_WINDOW_DAYS';
const BOUNCE_WINDOW_MAX_ROWS_PROPERTY = 'OUTREACH_BOUNCE_WINDOW_MAX_ROWS';
const DEFAULT_DAILY_SEND_CAP = 20;
const DEFAULT_PER_TAB_SHARE_PCT = 50;
const DEFAULT_BOUNCE_RATE_MAX_PCT = 10;
const DEFAULT_BOUNCE_MIN_SAMPLE = 10;
const DEFAULT_BOUNCE_RUN_MAX = 5;
const DEFAULT_BOUNCE_WINDOW_DAYS = 14;
const DEFAULT_BOUNCE_WINDOW_MAX_ROWS = 100;
const MIN_READY_RELEVANCE_SCORE = 2;
const MAX_INGEST_BATCH_SIZE = 100;
const BLOCKED_PRIMARY_EMAIL_PREFIXES = [
  'support',
  'soporte',
  'api',
  'noreply',
  'no-reply',
  'donotreply',
  'do-not-reply',
];
const KNOWN_PARKED_DOMAINS = ['mundomaldini.com', 'rubenmartin.es'];
const STRICT_EMAIL_SYNTAX_REGEX =
  /^[a-zA-Z0-9_.+-]+@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;
const ALLOWED_CATEGORY_KEYS = ['creator', 'fantasy', 'enterprise_scores', 'editorial'];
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
const OUTREACH_PRIVACY_EN =
  'You are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.';
const OUTREACH_PRIVACY_ES =
  'Recibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.';
const OUTREACH_OPTOUT_EN =
  'If you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.';
const OUTREACH_OPTOUT_ES =
  'Si prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.';

/**
 * Reads a trimmed string configuration value from Script Properties.
 */
function getConfiguredStringProperty(propertyName) {
  try {
    if (
      typeof PropertiesService === 'undefined' ||
      !PropertiesService ||
      typeof PropertiesService.getScriptProperties !== 'function'
    ) {
      return '';
    }
    const props = PropertiesService.getScriptProperties();
    const raw = props ? props.getProperty(propertyName) : null;
    return raw === null || raw === undefined ? '' : String(raw).trim();
  } catch (err) {
    return '';
  }
}

/**
 * Loads and validates CAN-SPAM / GDPR sender identity and physical postal address
 * from Script Properties (OUTREACH_SENDER_NAME, OUTREACH_REPLY_TO, OUTREACH_POSTAL_ADDRESS).
 */
function getOutreachComplianceConfig() {
  const senderName = getConfiguredStringProperty(SENDER_NAME_PROPERTY);
  const replyTo = getConfiguredStringProperty(REPLY_TO_PROPERTY);
  const postalAddress = getConfiguredStringProperty(POSTAL_ADDRESS_PROPERTY);

  const missing = [];
  if (!senderName) {
    missing.push(SENDER_NAME_PROPERTY);
  }
  if (!replyTo || !STRICT_EMAIL_SYNTAX_REGEX.test(replyTo)) {
    missing.push(REPLY_TO_PROPERTY);
  }
  if (!postalAddress) {
    missing.push(POSTAL_ADDRESS_PROPERTY);
  }

  return {
    senderName: senderName,
    replyTo: replyTo,
    postalAddress: postalAddress,
    missing: missing,
    isValid: missing.length === 0,
  };
}

/**
 * Builds the localized CAN-SPAM & GDPR compliance footer containing the physical postal
 * address (when configured), legitimate-interest privacy notice, and opt-out instruction.
 * Ends with OUTREACH_OPTOUT_EN / OUTREACH_OPTOUT_ES for template validator parity.
 */
function buildOutreachComplianceFooter(isSpanish, postalAddressOverride) {
  const privacyNotice = isSpanish ? OUTREACH_PRIVACY_ES : OUTREACH_PRIVACY_EN;
  const optOutNotice = isSpanish ? OUTREACH_OPTOUT_ES : OUTREACH_OPTOUT_EN;
  const resolvedAddress = String(
    postalAddressOverride !== undefined && postalAddressOverride !== null
      ? postalAddressOverride
      : getConfiguredStringProperty(POSTAL_ADDRESS_PROPERTY)
  ).trim();

  const lines = [];
  if (resolvedAddress) {
    lines.push((isSpanish ? 'Dirección postal: ' : 'Mailing address: ') + resolvedAddress);
  }
  lines.push(privacyNotice);
  lines.push(optOutNotice);
  return lines.join('\n');
}

/**
 * Ensures an outbound email body includes the configured physical postal address,
 * localized GDPR privacy notice, and localized opt-out instruction right before dispatch.
 */
function ensureOutboundBodyCompliance(body, isSpanish, complianceConfig) {
  let finalBody = String(body || '').trimEnd();
  const privacyNotice = isSpanish ? OUTREACH_PRIVACY_ES : OUTREACH_PRIVACY_EN;
  const optOutNotice = isSpanish ? OUTREACH_OPTOUT_ES : OUTREACH_OPTOUT_EN;
  const postalAddress = String((complianceConfig && complianceConfig.postalAddress) || '').trim();
  const addressLine = postalAddress
    ? (isSpanish ? 'Dirección postal: ' : 'Mailing address: ') + postalAddress
    : '';

  const hasAddress = !postalAddress || finalBody.indexOf(postalAddress) !== -1;
  const hasPrivacy = finalBody.indexOf(privacyNotice) !== -1;
  const hasOptOut = finalBody.indexOf(optOutNotice) !== -1;

  if (hasAddress && hasPrivacy && hasOptOut) {
    return finalBody;
  }

  const missingPrefixLines = [];
  if (!hasAddress && addressLine) {
    missingPrefixLines.push(addressLine);
  }
  if (!hasPrivacy) {
    missingPrefixLines.push(privacyNotice);
  }

  if (hasOptOut) {
    if (missingPrefixLines.length > 0) {
      const optOutIdx = finalBody.lastIndexOf(optOutNotice);
      const before = finalBody.slice(0, optOutIdx).trimEnd();
      const after = finalBody.slice(optOutIdx);
      finalBody = before + '\n\n' + missingPrefixLines.join('\n') + '\n' + after;
    }
    return finalBody;
  }

  const suffixLines = missingPrefixLines.concat([optOutNotice]);
  return finalBody + '\n\n' + suffixLines.join('\n');
}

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

  const domain = trimmed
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
  'Thread ID',
  'Follow-Up Stage',
  'Next Action Date',
];

const OUTREACH_ATTRIBUTION_HEADERS = [
  'Cookieless Landings',
  'Consented Visits',
  'Game Starts',
  'Press Kit Downloads',
  'Last Referral At',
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
function buildPlaymakerUtmUrl(routePath, utmSource, utmCampaign, utmContent) {
  let normalizedPath = String(routePath || '/').trim();
  if (!normalizedPath.startsWith('/')) {
    normalizedPath = '/' + normalizedPath;
  }
  const source = encodeURIComponent(sanitizeUtmSlug(utmSource));
  const campaign = encodeURIComponent(sanitizeUtmSlug(utmCampaign));
  let url =
    PLAYMAKER_BASE_URL +
    normalizedPath +
    '?utm_source=' +
    source +
    '&utm_medium=' +
    encodeURIComponent(OUTREACH_UTM_MEDIUM) +
    '&utm_campaign=' +
    campaign;

  const rawContent = String(utmContent || '').trim();
  if (/[a-z0-9]/i.test(rawContent)) {
    url += '&utm_content=' + encodeURIComponent(sanitizeUtmSlug(rawContent));
  }

  return url;
}

/**
 * Extracts visible text, <title>, and meta description from HTML after stripping
 * <head>, <script>, and <style> blocks so CSS classes and icons do not skew classification.
 */
function extractVisibleClassificationText(rawHtml) {
  const html = String(rawHtml || '');
  if (!html) return '';

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = titleMatch && titleMatch[1] ? titleMatch[1] : '';

  const metaDescriptions = [];
  const metaTagRegex = /<meta\b[^>]*>/gi;
  let metaTagMatch;
  while ((metaTagMatch = metaTagRegex.exec(html)) !== null) {
    const tag = metaTagMatch[0];
    if (
      /(?:name|property)\s*=\s*["'](?:description|og:description|twitter:description)["']/i.test(
        tag
      )
    ) {
      const contentMatch = tag.match(/content\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      if (contentMatch) {
        metaDescriptions.push(contentMatch[1] || contentMatch[2] || '');
      }
    }
  }

  const bodyText = html
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 6000);

  return (titleText + ' ' + metaDescriptions.join(' ') + ' ' + bodyText)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Classifies a newly prospected domain into a pitch archetype based on domain,
 * company title, and visible homepage text/title/meta signals.
 */
function detectProspectCategory(domain, company, html, isSpanish) {
  const visibleContent = extractVisibleClassificationText(html);
  const haystack = (
    String(domain || '') +
    ' ' +
    String(company || '') +
    ' ' +
    visibleContent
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
  const senderDisplayName =
    String((opts && opts.senderName) || getConfiguredStringProperty(SENDER_NAME_PROPERTY)).trim() ||
    'Playmaker Partnerships';
  const complianceFooter = buildOutreachComplianceFooter(
    isSpanish,
    opts && opts.postalAddress !== undefined ? opts.postalAddress : undefined
  );

  if (isSpanish) {
    const campaign = OUTREACH_UTM_CAMPAIGN_ES;
    const heroUrl = buildPlaymakerUtmUrl('/es/', utmSource, campaign, 'hero');
    const ctaUrl = buildPlaymakerUtmUrl('/es/', utmSource, campaign, 'cta');
    const signatureUrl = buildPlaymakerUtmUrl('/es/', utmSource, campaign, 'signature');

    if (categoryKey === 'creator') {
      const challengeUrl = buildPlaymakerUtmUrl(
        '/es/games/teammates.html',
        utmSource,
        campaign,
        'game_link'
      );
      const lineupUrl = buildPlaymakerUtmUrl(
        '/es/games/linem_up.html',
        utmSource,
        campaign,
        'game_link'
      );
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
          heroUrl +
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
          ctaUrl +
          '\n\n' +
          '¿Les gustaría que coordinemos un reto diario conjunto para su comunidad?\n\n' +
          'Un saludo cordial,\n\n' +
          senderDisplayName +
          '\n' +
          signatureUrl +
          '\n\n' +
          complianceFooter,
      };
    }

    if (categoryKey === 'fantasy') {
      const hubUrl = buildPlaymakerUtmUrl('/es/ligas/la-liga/', utmSource, campaign, 'league_hub');
      const lineupUrl = buildPlaymakerUtmUrl(
        '/es/games/linem_up.html',
        utmSource,
        campaign,
        'game_link'
      );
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
          heroUrl +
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
          ctaUrl +
          '\n\n' +
          '¿Tendrían 5 minutos esta semana para explorar una mención editorial o reto diario en su newsletter?\n\n' +
          'Un saludo cordial,\n\n' +
          senderDisplayName +
          '\n' +
          signatureUrl +
          '\n\n' +
          complianceFooter,
      };
    }

    if (categoryKey === 'enterprise_scores') {
      const hubUrl = buildPlaymakerUtmUrl(
        '/es/ligas/champions-league/',
        utmSource,
        campaign,
        'league_hub'
      );
      const scorersUrl = buildPlaymakerUtmUrl(
        '/es/games/top_scorers.html',
        utmSource,
        campaign,
        'game_link'
      );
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
          heroUrl +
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
          ctaUrl +
          '\n\n' +
          '¿Podríamos conversar 10 minutos con su equipo editorial o de alianzas?\n\n' +
          'Un saludo cordial,\n\n' +
          senderDisplayName +
          '\n' +
          signatureUrl +
          '\n\n' +
          complianceFooter,
      };
    }

    const hubUrl = buildPlaymakerUtmUrl('/es/ligas/la-liga/', utmSource, campaign, 'league_hub');
    const transfersUrl = buildPlaymakerUtmUrl(
      '/es/games/top_transfers.html',
      utmSource,
      campaign,
      'game_link'
    );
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
        heroUrl +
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
        ctaUrl +
        '\n\n' +
        '¿Tendrían 5 minutos esta semana para explorar una mención editorial o colaboración en su boletín?\n\n' +
        'Un saludo cordial,\n\n' +
        senderDisplayName +
        '\n' +
        signatureUrl +
        '\n\n' +
        complianceFooter,
    };
  }

  // English dynamic pitches
  const campaignEn = OUTREACH_UTM_CAMPAIGN_EN;
  const heroUrlEn = buildPlaymakerUtmUrl('/', utmSource, campaignEn, 'hero');
  const ctaUrlEn = buildPlaymakerUtmUrl('/', utmSource, campaignEn, 'cta');
  const signatureUrlEn = buildPlaymakerUtmUrl('/', utmSource, campaignEn, 'signature');

  if (categoryKey === 'creator') {
    const teammatesUrl = buildPlaymakerUtmUrl(
      '/games/teammates.html',
      utmSource,
      campaignEn,
      'game_link'
    );
    const linemUpUrl = buildPlaymakerUtmUrl(
      '/games/linem_up.html',
      utmSource,
      campaignEn,
      'game_link'
    );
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
        heroUrlEn +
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
        ctaUrlEn +
        '\n\n' +
        'Would you be open to trying a "Beat My Score" shoutout or daily challenge with your audience?\n\n' +
        'Best regards,\n\n' +
        senderDisplayName +
        '\n' +
        signatureUrlEn +
        '\n\n' +
        complianceFooter,
    };
  }

  if (categoryKey === 'fantasy') {
    const plHubUrl = buildPlaymakerUtmUrl(
      '/leagues/premier-league/',
      utmSource,
      campaignEn,
      'league_hub'
    );
    const linemUpUrl = buildPlaymakerUtmUrl(
      '/games/linem_up.html',
      utmSource,
      campaignEn,
      'game_link'
    );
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
        heroUrlEn +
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
        ctaUrlEn +
        '\n\n' +
        'Would you be open to featuring a daily challenge link in an upcoming article or newsletter?\n\n' +
        'Best regards,\n\n' +
        senderDisplayName +
        '\n' +
        signatureUrlEn +
        '\n\n' +
        complianceFooter,
    };
  }

  if (categoryKey === 'enterprise_scores') {
    const uclHubUrl = buildPlaymakerUtmUrl(
      '/leagues/champions-league/',
      utmSource,
      campaignEn,
      'league_hub'
    );
    const scorersUrl = buildPlaymakerUtmUrl(
      '/games/top_scorers.html',
      utmSource,
      campaignEn,
      'game_link'
    );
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
        heroUrlEn +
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
        ctaUrlEn +
        '\n\n' +
        'Would someone on your editorial or partnerships team be open to a quick 10-minute chat?\n\n' +
        'Best regards,\n\n' +
        senderDisplayName +
        '\n' +
        signatureUrlEn +
        '\n\n' +
        complianceFooter,
    };
  }

  const plHubUrl = buildPlaymakerUtmUrl(
    '/leagues/premier-league/',
    utmSource,
    campaignEn,
    'league_hub'
  );
  const transfersUrl = buildPlaymakerUtmUrl(
    '/games/top_transfers.html',
    utmSource,
    campaignEn,
    'game_link'
  );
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
      heroUrlEn +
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
      ctaUrlEn +
      '\n\n' +
      'Would you have 5 minutes to discuss featuring a daily challenge link in your articles or newsletter?\n\n' +
      'Best regards,\n\n' +
      senderDisplayName +
      '\n' +
      signatureUrlEn +
      '\n\n' +
      complianceFooter,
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
    body: 'Hola equipo de Biwenger,\n\nEn Biwenger tienen la mayor comunidad fantasy de LaLiga en España, y sabemos que mantener a los managers activos de lunes a jueves entre jornadas es todo un reto.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=biwenger_diario_as&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos reales de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nPara activar a sus managers hoy mismo sin ninguna carga de desarrollo, pueden compartir enlaces directos de "El Reto del Día" en su newsletter, artículos o redes:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=biwenger_diario_as&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Once Inicial (perfecto para managers que siguen alineaciones): https://playmaker.best/es/games/linem_up.html?utm_source=biwenger_diario_as&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Top Fichajes y Compañeros: retos rápidos de 2 minutos que se renuevan solos cada día a las 00:00 UTC.\n\nSi más adelante el equipo de Biwenger o Diario AS quisiera valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial.\n\nPueden probar los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=biwenger_diario_as&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían 5 minutos esta semana para explorar una mención editorial o reto semanal para su comunidad?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=biwenger_diario_as&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Mister Fantasy (Champion Games)',
    category: 'Fantasy Football',
    email: 'marc@championgames.com',
    fallbackChannel: 'Help Center / Twitter DM',
    fallbackUrl: 'https://mister.mundodeportivo.com (Twitter: @mister_fantasy)',
    subject: 'Reto diario de fútbol para la comunidad de Mister Fantasy (cero carga técnica)',
    body: 'Hola Marc,\n\nTe escribo porque sigo el desarrollo de Mister Fantasy y la experiencia tan cuidada que han creado para los managers de fútbol.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=mister_fantasy_champion_games&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), un arcade gratuito de 12 juegos diarios de fútbol basados en datos reales de mercado y carreras de futbolistas: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nEl usuario de Mister Fantasy disfruta recordando traspasos, alineaciones y compañeros de equipo. Sin necesidad de desarrollo técnico, pueden lanzar una dinámica diaria en su boletín, blog o redes sociales con enlaces en vivo:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=mister_fantasy_champion_games&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Once Inicial: https://playmaker.best/es/games/linem_up.html?utm_source=mister_fantasy_champion_games&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Jugó Con: https://playmaker.best/es/games/played_with.html?utm_source=mister_fantasy_champion_games&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nLos retos se actualizan solos cada mañana y generan tarjetas de resultado sin spoilers ideales para que los managers se piquen entre jornadas.\n\nPueden probar todos los modos directamente en https://playmaker.best/es/?utm_source=mister_fantasy_champion_games&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Te interesaría que charlemos 10 minutos sobre una colaboración en su newsletter o redes?\n\nUn saludo,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=mister_fantasy_champion_games&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'FútbolFantasy',
    category: 'Alineaciones & Fantasy',
    email: 'futbolfantasy@gmail.com',
    fallbackChannel: 'Twitter DM / Web',
    fallbackUrl: 'https://x.com/futbolfantasy (Web: https://www.futbolfantasy.com)',
    subject: 'Reto diario de alineaciones y fútbol listo para enlazar en FútbolFantasy',
    body: 'Hola equipo de FútbolFantasy,\n\nFútbolFantasy es la web de referencia absoluta para quienes seguimos LaLiga y el fantasy a diario. Sus lectores pasan mucho tiempo analizando previas y posibles alineaciones.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=futbolfantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una colección gratuita de 12 juegos diarios de fútbol basados en datos verificados: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nAl final de sus previas o en su boletín diario, añadir un enlace directo a un reto en vivo funciona de inmediato y sin ningún mantenimiento:\n- Once Inicial (reconstruir alineaciones reales): https://playmaker.best/es/games/linem_up.html?utm_source=futbolfantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=futbolfantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Máximos Goleadores y Compañeros, con nuevos puzzles automáticos cada día a las 00:00 UTC.\n\nPueden ver los 12 modos en funcionamiento aquí: https://playmaker.best/es/?utm_source=futbolfantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría probar una mención editorial o enlace diario para ver cómo responde su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=futbolfantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Jornada Perfecta',
    category: 'Fantasy & Noticias',
    email: 'jornadaperfecta@gmail.com',
    fallbackChannel: 'Web Form',
    fallbackUrl: 'https://www.jornadaperfecta.com/blog/contacto/',
    subject: 'Colaboración editorial para Jornada Perfecta: Reto diario de fútbol en vivo',
    body: 'Hola equipo de Jornada Perfecta,\n\nSeguimos de cerca sus análisis, guías fantasy y podcasts para managers en España.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=jornada_perfecta&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una suite gratuita de 12 juegos diarios de fútbol basados en datos reales: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCreemos que recomendar un enlace diario de "El Reto del Día" en sus artículos, boletín o podcast encajaría de maravilla con sus seguidores sin ningún trabajo técnico:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=jornada_perfecta&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Más o Menos (comparación rápida de estadísticas): https://playmaker.best/es/games/more_or_less.html?utm_source=jornada_perfecta&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Once Inicial y Top Fichajes para debatir entre jornadas.\n\nPueden probar todos los modos aquí: https://playmaker.best/es/?utm_source=jornada_perfecta&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o reto conjunto en su newsletter?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=jornada_perfecta&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Comunio España',
    category: 'Fantasy Football',
    email: 'info@comunio.es',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://twitter.com/comunioEs',
    subject: 'Reto diario "Supera mi puntuación" para las comunidades de Comunio',
    body: 'Hola equipo de Comunio,\n\nComunio es la plataforma histórica por excelencia para ligas de amigos en el fútbol español.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=comunio_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 retos diarios de memoria y lógica futbolera: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nPara fomentar el pique sano entre jornadas de lunes a viernes sin ningún desarrollo técnico, pueden compartir un enlace directo en su blog, newsletter o cuenta de X retando a sus comunidades a superar la puntuación del día:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=comunio_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Cualquiera Menos y Compañeros: https://playmaker.best/es/games/anyone_but.html?utm_source=comunio_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nPueden ver los 12 modos en directo en https://playmaker.best/es/?utm_source=comunio_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Sería posible coordinar unos minutos para comentarlo?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=comunio_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'BeSoccer / Resultados de Fútbol',
    category: 'Scores & Datos (España)',
    email: 'sponsoring@besoccer.com',
    fallbackChannel: 'Twitter DM / Ads Email',
    fallbackUrl: 'https://x.com/besoccer_ES (salesteam@besoccer.com)',
    subject: 'Retos diarios de datos futbolísticos listos para enlazar en BeSoccer',
    body: 'Hola equipo de BeSoccer,\n\nConocemos el ecosistema de BeSoccer y la enorme base de datos con la que alimentan a millones de aficionados tanto en España como en Latinoamérica.\n\nHemos desarrollado Playmaker (https://playmaker.best/es/?utm_source=besoccer_resultados_de_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 retos diarios de conocimiento futbolístico basados en datos históricos verificados: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nPara activar a sus lectores más estadísticos hoy mismo sin carga de ingeniería, su equipo editorial o de redes puede enlazar directamente nuestros retos diarios y hubs de competición:\n- Máximos Goleadores: https://playmaker.best/es/games/top_scorers.html?utm_source=besoccer_resultados_de_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Más o Menos (duelo diario de cifras): https://playmaker.best/es/games/more_or_less.html?utm_source=besoccer_resultados_de_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Hub de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=besoccer_resultados_de_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nSi más adelante su equipo quisiera valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial.\n\nPueden ver los 12 modos en funcionamiento aquí: https://playmaker.best/es/?utm_source=besoccer_resultados_de_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Con quién de su equipo editorial o de alianzas podríamos conversar unos minutos?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=besoccer_resultados_de_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Promiedos',
    category: 'Scores & Tablas (Argentina)',
    email: 'contact@promiedos.com.ar',
    fallbackChannel: 'Twitter DM / Instagram',
    fallbackUrl: 'https://twitter.com/Promiedos (@promiedosok)',
    subject: 'El Juego del Día para la comunidad de Promiedos (enlace directo y cero vueltas)',
    body: 'Hola gente de Promiedos,\n\nTodos los que amamos el fútbol entramos a Promiedos a mirar las tablas, los historiales y los resultados al minuto.\n\nCreamos Playmaker (https://playmaker.best/es/?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una web gratuita, liviana y sin rodeos con 12 desafíos diarios de fútbol pensados para verdaderos fanáticos: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSabemos que la comunidad de Promiedos es la más futbolera de todas y discute cada dato en los comentarios. Sin tocar nada de código, pueden compartir un enlace directo diario en sus redes o portada como "El Juego del Día":\n- Hub del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Cadena de Jugadores: https://playmaker.best/es/games/player_chain.html?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Jugó Con: https://playmaker.best/es/games/played_with.html?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nPueden probar los 12 juegos acá: https://playmaker.best/es/?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\nSi les copa la idea, avísennos y charlamos cómo armar el enlace diario para su comunidad.\n\nAbrazo grande,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Relevo (Vocento)',
    category: 'Medio Deportivo (España)',
    email: 'publi@relevo.com',
    fallbackChannel: 'Web / Redacción Email / Twitter DM',
    fallbackUrl: 'https://www.relevo.com/publicidad/ (redaccion@relevo.com, Twitter: @relevo)',
    subject: 'Propuesta editorial para Relevo: Pasatiempos diarios de fútbol listos para enlazar',
    body: 'Hola equipo de Relevo,\n\nNos encanta el tono fresco y la forma visual con la que conectan con los aficionados en Relevo.\n\nPor eso queríamos presentarles Playmaker (https://playmaker.best/es/?utm_source=relevo_vocento&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero): un arcade gratuito de 12 pasatiempos diarios de fútbol con estética moderna y datos reales: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden enlazar hoy mismo "El Pasatiempo del Día" en artículos, boletines o hilos de X para abrir conversación cada mañana:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=relevo_vocento&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Esto y Aquello (intersecciones de clubes y títulos): https://playmaker.best/es/games/this_and_that.html?utm_source=relevo_vocento&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Once Inicial y Cualquiera Menos, con resultados compartibles sin spoilers.\n\nSi más adelante su equipo quisiera valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial.\n\nPueden probar los 12 juegos en directo aquí: https://playmaker.best/es/?utm_source=relevo_vocento&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos esta semana para ver si encaja en su sección digital, newsletter o redes?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=relevo_vocento&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Revista Panenka',
    category: 'Cultura & Revista (España)',
    email: 'publicidad@panenka.org',
    fallbackChannel: 'Twitter DM / Editorial',
    fallbackUrl: 'https://twitter.com/RevistaPanenka (redaccion@panenka.org)',
    subject:
      'Colaboración editorial para Panenka: Pasatiempos diarios de cultura y memoria futbolera',
    body: 'Hola equipo de Panenka,\n\nPanenka es el hogar de la memoria y la cultura futbolera en nuestro idioma.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=revista_panenka&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 retos diarios donde el valor no está en adivinar marcadores, sino en recordar la historia del juego: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCreemos que recomendar un enlace diario en su web o newsletter encajaría con el paladar del lector de Panenka, ofreciendo un pasatiempo diario limpio y sin fricción técnica:\n- Pasaporte FC (sellos progresivos de nacionalidades por club): https://playmaker.best/es/games/passport_fc.html?utm_source=revista_panenka&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Destino de Fichaje (trayectorias paso a paso): https://playmaker.best/es/games/transfer_destination.html?utm_source=revista_panenka&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Cadena de Jugadores y Jugó Con.\n\nPueden ver los 12 modos en https://playmaker.best/es/?utm_source=revista_panenka&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría que intercambiemos impresiones sobre una recomendación editorial o en su newsletter?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=revista_panenka&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'ElDesmarque (Mediaset)',
    category: 'Medio Deportivo (España)',
    email: 'redaccion@eldesmarque.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://twitter.com/eldesmarque',
    subject: 'Enlaces diarios de trivia futbolera para la cobertura club a club de ElDesmarque',
    body: 'Hola equipo de ElDesmarque,\n\nNos ponemos en contacto para presentarles una propuesta editorial sin carga técnica orientada a enriquecer la cobertura diaria de sus lectores en ElDesmarque.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=eldesmarque_mediaset&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una suite gratuita de 12 juegos diarios de fútbol basados en datos oficiales: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nPara un medio con el volumen y la cobertura club a club de ElDesmarque, enlazar retos diarios en artículos, boletines o redes ofrece ventajas inmediatas sin tocar su infraestructura:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=eldesmarque_mediaset&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Conexión de Clubes: https://playmaker.best/es/games/club_connect.html?utm_source=eldesmarque_mediaset&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Top Fichajes y Compañeros, con renovación diaria automática a las 00:00 UTC.\n\nSi más adelante su equipo quisiera valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial.\n\nPueden probar los 12 juegos en directo aquí: https://playmaker.best/es/?utm_source=eldesmarque_mediaset&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Con qué persona de su equipo editorial o digital podríamos comentarlo?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=eldesmarque_mediaset&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Futbol Sites / Bolavip',
    category: 'Red de Medios (LatAm)',
    email: 'contact@futbolsites.net',
    fallbackChannel: 'Web Form / Twitter DM',
    fallbackUrl: 'https://www.futbolsites.net/contacto (Twitter: @bolavipcom)',
    subject:
      'Retos diarios de fútbol listos para enlazar en la red de Futbol Sites (Bolavip, RedGol)',
    body: 'Hola equipo de Futbol Sites,\n\nConocemos el alcance de su red de medios deportivos en América Latina y el mercado hispano de Estados Unidos (Bolavip, RedGol, DaleAlbo, etc.).\n\nHemos desarrollado Playmaker (https://playmaker.best/es/?utm_source=futbol_sites_bolavip&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de trivia y lógica futbolera basados en datos reales: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nLos retos diarios son una herramienta directa para fomentar hábitos de regreso y debate en redes y newsletters sin sobrecargar a sus equipos de ingeniería:\n- Hub de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=futbol_sites_bolavip&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Hub del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=futbol_sites_bolavip&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Máximos Goleadores y Más o Menos listos para enlazar desde sus portales regionales.\n\nSi más adelante su equipo quisiera valorar una integración co-brandeada a medida para su red, evaluamos pilotos dedicados únicamente tras una llamada inicial.\n\nPueden ver la plataforma en vivo aquí: https://playmaker.best/es/?utm_source=futbol_sites_bolavip&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Podríamos coordinar una breve llamada de 10 minutos con su equipo editorial o de alianzas?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=futbol_sites_bolavip&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Somos Invictos',
    category: 'Comunidad & Medios (México/LatAm)',
    email: 'contacto@somosinvictos.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/SomosInvictos',
    subject: 'Dinámica diaria "Supera mi puntuación" para la comunidad de Somos Invictos',
    body: 'Hola equipo de Somos Invictos,\n\nSeguimos a diario el contenido y los debates que generan con la comunidad futbolera más apasionada de redes.\n\nCreamos Playmaker (https://playmaker.best/es/?utm_source=somos_invictos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), un arcade gratuito con 12 retos diarios donde los aficionados ponen a prueba cuánto saben de fútbol internacional: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCreemos que lanzar una dinámica de "Supera mi puntuación" en sus redes o sitio con enlaces directos y cero configuración encendería los comentarios cada mañana:\n- Compañeros: https://playmaker.best/es/games/teammates.html?utm_source=somos_invictos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Esto y Aquello: https://playmaker.best/es/games/this_and_that.html?utm_source=somos_invictos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Hub de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=somos_invictos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nPueden probar los 12 retos en vivo acá: https://playmaker.best/es/?utm_source=somos_invictos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Qué les parece si armamos un reto diario sencillo para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=somos_invictos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'JuanFutbol',
    category: 'Medio Joven (México)',
    email: 'hey@juanfutbol.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://twitter.com/juanfutbol',
    subject: 'Reto diario "Supera mi puntuación" para la comunidad de JuanFutbol',
    body: 'Hola compas de JuanFutbol,\n\nUstedes tienen la vibra más entretenida y cercana del fútbol digital en México y Latinoamérica.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=juanfutbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 mini-juegos diarios con sabor futbolero puro: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCreemos que armar un "Desafío del Día" en sus redes, newsletter o notas con un enlace directo sería un hitazo para su comunidad: engancha en 2 minutos, no requiere nada de desarrollo y arma piques buenísimos en comentarios:\n- Cualquiera Menos: https://playmaker.best/es/games/anyone_but.html?utm_source=juanfutbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Más o Menos: https://playmaker.best/es/games/more_or_less.html?utm_source=juanfutbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Compañeros y Once Inicial listos para retar a la banda.\n\nPueden echarle un ojo a los 12 juegos aquí: https://playmaker.best/es/?utm_source=juanfutbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les late que platiquemos 5 minutos para armar una dinámica juntos?\n\nUn saludo,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=juanfutbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'La Media Inglesa',
    category: 'Comunidad & YouTube (España)',
    email: 'info@lamediainglesa.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://twitter.com/LaMediaInglesa',
    subject: 'Reto diario "Supera mi puntuación" de Premier League para La Media Inglesa',
    body: 'Hola equipo de La Media Inglesa,\n\nSabemos lo mucho que disfruta su comunidad con los debates de historia, fichajes y anécdotas de jugadores en cada directo, podcast y video.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=la_media_inglesa&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 desafíos diarios de memoria futbolera basados en datos reales: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nPensamos que un segmento rápido de "Supera mi puntuación" en sus directos, podcast o descripción de YouTube encajaría al instante con sus seguidores, sin ninguna configuración:\n- Hub diario de Premier League: https://playmaker.best/es/ligas/premier-league/?utm_source=la_media_inglesa&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Compañeros: https://playmaker.best/es/games/teammates.html?utm_source=la_media_inglesa&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Once Inicial y Jugó Con: https://playmaker.best/es/games/linem_up.html?utm_source=la_media_inglesa&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nPueden probar los 12 juegos en directo aquí: https://playmaker.best/es/?utm_source=la_media_inglesa&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría que conversemos brevemente sobre un reto diario para su comunidad?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=la_media_inglesa&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Play Fútbol (Cadena SER)',
    category: 'Podcast de Fútbol',
    email: 'playfutbol@prisaradio.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/PlayFutbolSER',
    subject:
      'Idea de sección de 2 minutos para Play Fútbol (Cadena SER): reto diario de fútbol en directo',
    body: 'Hola equipo de Play Fútbol,\n\nPlay Fútbol es una referencia imprescindible para quienes disfrutan del fútbol internacional, sus historias y sus datos.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=play_futbol_cadena_ser&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), un arcade gratuito con 12 juegos diarios de conocimiento futbolístico basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nFunciona genial como cierre rápido de 2 minutos en un episodio o directo: resuelven un tablero al aire y dejan el enlace en las notas del programa para que la audiencia intente superar la puntuación del equipo:\n- Hub diario de Premier League: https://playmaker.best/es/ligas/premier-league/?utm_source=play_futbol_cadena_ser&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Jugó Con (deducción por compañeros): https://playmaker.best/es/games/played_with.html?utm_source=play_futbol_cadena_ser&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Conexión de Clubes (adivina el club con 5 fichajes): https://playmaker.best/es/games/club_connect.html?utm_source=play_futbol_cadena_ser&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se renuevan solos a las 00:00 UTC y no requieren registro. Pueden probar los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=play_futbol_cadena_ser&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o directo?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=play_futbol_cadena_ser&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'El Partidazo de COPE',
    category: 'Podcast de Fútbol',
    email: 'elpartidazo@cope.es',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/partidazocope',
    subject:
      'Idea de sección de 2 minutos para El Partidazo de COPE: reto diario de fútbol en directo',
    body: 'Hola equipo de El Partidazo de COPE,\n\nEl Partidazo de COPE reúne cada noche a una de las audiencias futboleras más fieles y participativas en español.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=el_partidazo_de_cope&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), un arcade gratuito con 12 juegos diarios de conocimiento futbolístico basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nFunciona genial como cierre rápido de 2 minutos en un episodio o directo: resuelven un tablero al aire y dejan el enlace en las notas del programa para que la audiencia intente superar la puntuación del equipo:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=el_partidazo_de_cope&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Jugó Con (deducción por compañeros): https://playmaker.best/es/games/played_with.html?utm_source=el_partidazo_de_cope&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Conexión de Clubes (adivina el club con 5 fichajes): https://playmaker.best/es/games/club_connect.html?utm_source=el_partidazo_de_cope&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se renuevan solos a las 00:00 UTC y no requieren registro. Pueden probar los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=el_partidazo_de_cope&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o directo?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=el_partidazo_de_cope&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Radioestadio (Onda Cero)',
    category: 'Podcast de Fútbol',
    email: 'radioestadio@ondacero.es',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/Radioestadio',
    subject:
      'Idea de sección de 2 minutos para Radioestadio (Onda Cero): reto diario de fútbol en directo',
    body: 'Hola equipo de Radioestadio,\n\nRadioestadio conecta a diario con miles de oyentes apasionados por los datos, las alineaciones y el debate futbolero.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=radioestadio_onda_cero&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), un arcade gratuito con 12 juegos diarios de conocimiento futbolístico basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nFunciona genial como cierre rápido de 2 minutos en un episodio o directo: resuelven un tablero al aire y dejan el enlace en las notas del programa para que la audiencia intente superar la puntuación del equipo:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=radioestadio_onda_cero&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Jugó Con (deducción por compañeros): https://playmaker.best/es/games/played_with.html?utm_source=radioestadio_onda_cero&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Conexión de Clubes (adivina el club con 5 fichajes): https://playmaker.best/es/games/club_connect.html?utm_source=radioestadio_onda_cero&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se renuevan solos a las 00:00 UTC y no requieren registro. Pueden probar los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=radioestadio_onda_cero&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o directo?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=radioestadio_onda_cero&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'La Pizarra de Quintana (Radio MARCA)',
    category: 'Podcast de Fútbol',
    email: 'radiomarca@marca.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/LaPizarraQM',
    subject:
      'Idea de sección de 2 minutos para La Pizarra de Quintana (Radio MARCA): reto diario de fútbol en directo',
    body: 'Hola equipo de La Pizarra de Quintana,\n\nLa Pizarra de Quintana destaca por su enfoque táctico y por una comunidad muy futbolera que disfruta poniendo a prueba su memoria.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=la_pizarra_de_quintana_radio_marca&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), un arcade gratuito con 12 juegos diarios de conocimiento futbolístico basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nFunciona genial como cierre rápido de 2 minutos en un episodio o directo: resuelven un tablero al aire y dejan el enlace en las notas del programa para que la audiencia intente superar la puntuación del equipo:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=la_pizarra_de_quintana_radio_marca&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Jugó Con (deducción por compañeros): https://playmaker.best/es/games/played_with.html?utm_source=la_pizarra_de_quintana_radio_marca&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Conexión de Clubes (adivina el club con 5 fichajes): https://playmaker.best/es/games/club_connect.html?utm_source=la_pizarra_de_quintana_radio_marca&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se renuevan solos a las 00:00 UTC y no requieren registro. Pueden probar los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=la_pizarra_de_quintana_radio_marca&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o directo?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=la_pizarra_de_quintana_radio_marca&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Olé Podcast (Argentina)',
    category: 'Podcast de Fútbol',
    email: 'redaccion@ole.com.ar',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/DiarioOle',
    subject:
      'Idea de sección de 2 minutos para Olé Podcast (Argentina): reto diario de fútbol en directo',
    body: 'Hola equipo de Olé,\n\nOlé acompaña a los fanáticos del fútbol argentino y sudamericano con el mejor ritmo informativo y debate diario.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=ole_podcast_argentina&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), un arcade gratuito con 12 juegos diarios de conocimiento futbolístico basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nFunciona genial como cierre rápido de 2 minutos en un episodio o directo: resuelven un tablero al aire y dejan el enlace en las notas del programa para que la audiencia intente superar la puntuación del equipo:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=ole_podcast_argentina&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Jugó Con (deducción por compañeros): https://playmaker.best/es/games/played_with.html?utm_source=ole_podcast_argentina&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Conexión de Clubes (adivina el club con 5 fichajes): https://playmaker.best/es/games/club_connect.html?utm_source=ole_podcast_argentina&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se renuevan solos a las 00:00 UTC y no requieren registro. Pueden probar los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=ole_podcast_argentina&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o directo?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=ole_podcast_argentina&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Apuntes de Rabona',
    category: 'Creador YouTube / Cultura',
    email: 'contacto@apuntesderabona.com',
    fallbackChannel: 'YouTube / Twitter',
    fallbackUrl: 'https://www.youtube.com/@ApuntesdeRabona',
    subject: 'Reto diario "Supera mi puntuación" para la audiencia de Apuntes de Rabona',
    body: 'Hola equipo de Apuntes de Rabona,\n\nApuntes de Rabona construye algunas de las mejores historias y crónicas culturales del fútbol en español.\n\nCreamos Playmaker (https://playmaker.best/es/?utm_source=apuntes_de_rabona&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una colección gratuita de 12 puzzles diarios de fútbol respaldados por historiales oficiales de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCada desafío dura menos de 2 minutos y genera una tarjeta de resultados sin spoilers, ideal para activar comentarios en YouTube, Shorts, TikTok, hilos de X o entregas de newsletter:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=apuntes_de_rabona&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Cadena de Jugadores (escalera diaria de clubes): https://playmaker.best/es/games/player_chain.html?utm_source=apuntes_de_rabona&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Destino de Fichaje (trayectoria paso a paso): https://playmaker.best/es/games/transfer_destination.html?utm_source=apuntes_de_rabona&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nNo requiere registro ni fricción técnica y se actualiza cada mañana a las 00:00 UTC. Pueden ver los 12 modos aquí: https://playmaker.best/es/?utm_source=apuntes_de_rabona&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les encajaría compartir un enlace de reto diario en un próximo vídeo, directo o boletín?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=apuntes_de_rabona&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'El Día Después (Movistar)',
    category: 'Creador YouTube / Video',
    email: 'contacto@movistarplus.es',
    fallbackChannel: 'YouTube / Twitter',
    fallbackUrl: 'https://www.youtube.com/@ElDiaDespues',
    subject: 'Reto diario "Supera mi puntuación" para la audiencia de El Día Después (Movistar)',
    body: 'Hola equipo de El Día Después,\n\nEl Día Después es un icono de la memoria futbolera en España y su audiencia en YouTube vive cada detalle histórico.\n\nCreamos Playmaker (https://playmaker.best/es/?utm_source=el_dia_despues_movistar&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una colección gratuita de 12 puzzles diarios de fútbol respaldados por historiales oficiales de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCada desafío dura menos de 2 minutos y genera una tarjeta de resultados sin spoilers, ideal para activar comentarios en YouTube, Shorts, TikTok, hilos de X o entregas de newsletter:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=el_dia_despues_movistar&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Cadena de Jugadores (escalera diaria de clubes): https://playmaker.best/es/games/player_chain.html?utm_source=el_dia_despues_movistar&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Destino de Fichaje (trayectoria paso a paso): https://playmaker.best/es/games/transfer_destination.html?utm_source=el_dia_despues_movistar&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nNo requiere registro ni fricción técnica y se actualiza cada mañana a las 00:00 UTC. Pueden ver los 12 modos aquí: https://playmaker.best/es/?utm_source=el_dia_despues_movistar&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les encajaría compartir un enlace de reto diario en un próximo vídeo, directo o boletín?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=el_dia_despues_movistar&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Ecos del Balón',
    category: 'Creador Newsletter / Análisis',
    email: 'contacto@ecosdelbalon.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/ecosdelbalon',
    subject: 'Reto diario "Supera mi puntuación" para la audiencia de Ecos del Balón',
    body: 'Hola equipo de Ecos del Balón,\n\nLa comunidad de Ecos del Balón valora el conocimiento profundo del juego, los nombres propios y la memoria táctica.\n\nCreamos Playmaker (https://playmaker.best/es/?utm_source=ecos_del_balon&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una colección gratuita de 12 puzzles diarios de fútbol respaldados por historiales oficiales de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCada desafío dura menos de 2 minutos y genera una tarjeta de resultados sin spoilers, ideal para activar comentarios en YouTube, Shorts, TikTok, hilos de X o entregas de newsletter:\n- Hub diario de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=ecos_del_balon&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Cadena de Jugadores (escalera diaria de clubes): https://playmaker.best/es/games/player_chain.html?utm_source=ecos_del_balon&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Destino de Fichaje (trayectoria paso a paso): https://playmaker.best/es/games/transfer_destination.html?utm_source=ecos_del_balon&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nNo requiere registro ni fricción técnica y se actualiza cada mañana a las 00:00 UTC. Pueden ver los 12 modos aquí: https://playmaker.best/es/?utm_source=ecos_del_balon&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les encajaría compartir un enlace de reto diario en un próximo vídeo, directo o boletín?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=ecos_del_balon&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Sphera Sports',
    category: 'Creador Newsletter / Medios',
    email: 'redaccion@spherasports.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/SpheraSports',
    subject: 'Reto diario "Supera mi puntuación" para la audiencia de Sphera Sports',
    body: 'Hola equipo de Sphera Sports,\n\nSphera Sports combina periodismo independiente y cultura futbolera para lectores muy exigentes.\n\nCreamos Playmaker (https://playmaker.best/es/?utm_source=sphera_sports&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una colección gratuita de 12 puzzles diarios de fútbol respaldados por historiales oficiales de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCada desafío dura menos de 2 minutos y genera una tarjeta de resultados sin spoilers, ideal para activar comentarios en YouTube, Shorts, TikTok, hilos de X o entregas de newsletter:\n- Hub diario de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=sphera_sports&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Cadena de Jugadores (escalera diaria de clubes): https://playmaker.best/es/games/player_chain.html?utm_source=sphera_sports&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Destino de Fichaje (trayectoria paso a paso): https://playmaker.best/es/games/transfer_destination.html?utm_source=sphera_sports&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nNo requiere registro ni fricción técnica y se actualiza cada mañana a las 00:00 UTC. Pueden ver los 12 modos aquí: https://playmaker.best/es/?utm_source=sphera_sports&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les encajaría compartir un enlace de reto diario en un próximo vídeo, directo o boletín?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=sphera_sports&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Líbero Revista',
    category: 'Creador Newsletter / Cultura',
    email: 'redaccion@revistalibero.com',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://revistalibero.com',
    subject: 'Reto diario "Supera mi puntuación" para la audiencia de Líbero Revista',
    body: 'Hola equipo de Revista Líbero,\n\nLíbero cuida la cultura y la historia del fútbol como pocos medios en nuestro idioma.\n\nCreamos Playmaker (https://playmaker.best/es/?utm_source=libero_revista&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una colección gratuita de 12 puzzles diarios de fútbol respaldados por historiales oficiales de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCada desafío dura menos de 2 minutos y genera una tarjeta de resultados sin spoilers, ideal para activar comentarios en YouTube, Shorts, TikTok, hilos de X o entregas de newsletter:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=libero_revista&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Cadena de Jugadores (escalera diaria de clubes): https://playmaker.best/es/games/player_chain.html?utm_source=libero_revista&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Destino de Fichaje (trayectoria paso a paso): https://playmaker.best/es/games/transfer_destination.html?utm_source=libero_revista&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nNo requiere registro ni fricción técnica y se actualiza cada mañana a las 00:00 UTC. Pueden ver los 12 modos aquí: https://playmaker.best/es/?utm_source=libero_revista&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les encajaría compartir un enlace de reto diario en un próximo vídeo, directo o boletín?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=libero_revista&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Comuniate',
    category: 'Comunidad Fantasy LaLiga',
    email: 'contacto@comuniate.com',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://www.comuniate.com',
    subject: 'Reto diario entre jornadas para los managers de Comuniate',
    body: 'Hola equipo de Comuniate,\n\nComuniate es una parada obligada cada semana para miles de managers que preparan sus alineaciones fantasy en LaLiga.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=comuniate&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita de 12 juegos diarios de memoria y estadísticas futboleras basada en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nEntre jornadas o en parones de selecciones, compartir un enlace directo al reto del día en sus artículos, newsletter o comunidad mantiene el pique activo sin ningún esfuerzo técnico:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=comuniate&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Once Inicial (reconstruir alineaciones reales): https://playmaker.best/es/games/linem_up.html?utm_source=comuniate&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Más o Menos (duelo diario de cifras): https://playmaker.best/es/games/more_or_less.html?utm_source=comuniate&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nLos 12 juegos se renuevan automáticamente a las 00:00 UTC y generan resultados compartibles sin spoilers para ligas de amigos. Pueden probarlos en directo aquí: https://playmaker.best/es/?utm_source=comuniate&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Podríamos explorar una recomendación o enlace diario para su comunidad fantasy entre jornadas?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=comuniate&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Futmondo',
    category: 'Comunidad Fantasy LaLiga',
    email: 'info@futmondo.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/futmondo',
    subject: 'Reto diario entre jornadas para los managers de Futmondo',
    body: 'Hola equipo de Futmondo,\n\nFutmondo ofrece uno de los ecosistemas fantasy más completos para ligas de amigos que viven el fútbol toda la semana.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=futmondo&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita de 12 juegos diarios de memoria y estadísticas futboleras basada en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nEntre jornadas o en parones de selecciones, compartir un enlace directo al reto del día en sus artículos, newsletter o comunidad mantiene el pique activo sin ningún esfuerzo técnico:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=futmondo&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Once Inicial (reconstruir alineaciones reales): https://playmaker.best/es/games/linem_up.html?utm_source=futmondo&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Más o Menos (duelo diario de cifras): https://playmaker.best/es/games/more_or_less.html?utm_source=futmondo&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nLos 12 juegos se renuevan automáticamente a las 00:00 UTC y generan resultados compartibles sin spoilers para ligas de amigos. Pueden probarlos en directo aquí: https://playmaker.best/es/?utm_source=futmondo&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Podríamos explorar una recomendación o enlace diario para su comunidad fantasy entre jornadas?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=futmondo&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Analítica Fantasy',
    category: 'Comunidad Fantasy LaLiga',
    email: 'info@analiticafantasy.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/AnaliticaFntsy',
    subject: 'Reto diario entre jornadas para los managers de Analítica Fantasy',
    body: 'Hola equipo de Analítica Fantasy,\n\nLos seguidores de Analítica Fantasy disfrutan comparando estadísticas, rachas y rendimientos jornada tras jornada.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=analitica_fantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita de 12 juegos diarios de memoria y estadísticas futboleras basada en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nEntre jornadas o en parones de selecciones, compartir un enlace directo al reto del día en sus artículos, newsletter o comunidad mantiene el pique activo sin ningún esfuerzo técnico:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=analitica_fantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Once Inicial (reconstruir alineaciones reales): https://playmaker.best/es/games/linem_up.html?utm_source=analitica_fantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Más o Menos (duelo diario de cifras): https://playmaker.best/es/games/more_or_less.html?utm_source=analitica_fantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nLos 12 juegos se renuevan automáticamente a las 00:00 UTC y generan resultados compartibles sin spoilers para ligas de amigos. Pueden probarlos en directo aquí: https://playmaker.best/es/?utm_source=analitica_fantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Podríamos explorar una recomendación o enlace diario para su comunidad fantasy entre jornadas?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=analitica_fantasy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Mediotiempo (Fantasy Liga MX)',
    category: 'Comunidad Fantasy LatAm',
    email: 'contacto@mediotiempo.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/mediotiempo',
    subject: 'Reto diario entre jornadas para los managers de Mediotiempo (Fantasy Liga MX)',
    body: 'Hola equipo de Mediotiempo,\n\nMediotiempo impulsa una de las mayores comunidades futboleras y fantasy de México y Latinoamérica.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=mediotiempo_fantasy_liga_mx&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita de 12 juegos diarios de memoria y estadísticas futboleras basada en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nEntre jornadas o en parones de selecciones, compartir un enlace directo al reto del día en sus artículos, newsletter o comunidad mantiene el pique activo sin ningún esfuerzo técnico:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=mediotiempo_fantasy_liga_mx&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Once Inicial (reconstruir alineaciones reales): https://playmaker.best/es/games/linem_up.html?utm_source=mediotiempo_fantasy_liga_mx&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Más o Menos (duelo diario de cifras): https://playmaker.best/es/games/more_or_less.html?utm_source=mediotiempo_fantasy_liga_mx&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nLos 12 juegos se renuevan automáticamente a las 00:00 UTC y generan resultados compartibles sin spoilers para ligas de amigos. Pueden probarlos en directo aquí: https://playmaker.best/es/?utm_source=mediotiempo_fantasy_liga_mx&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Podríamos explorar una recomendación o enlace diario para su comunidad fantasy entre jornadas?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=mediotiempo_fantasy_liga_mx&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Xataka',
    category: 'Blog de Juegos Diarios y Wordle',
    email: 'editores@xataka.com',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://www.xataka.com',
    subject: 'Propuesta para Xataka: Arcade gratuito de 12 juegos diarios estilo Wordle de fútbol',
    body: 'Hola equipo editorial de Xataka,\n\nEn Xataka publican algunas de las mejores guías y recopilatorios de juegos diarios de navegador y alternativas a Wordle en español.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=xataka&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), un arcade web gratuito y sin registro con 12 juegos diarios de trivia y deducción futbolera al estilo Wordle, basado en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSi actualizan recopilatorios de los mejores juegos diarios de navegador, alternativas a Wordle o pasatiempos deportivos gratis, Playmaker encaja de lleno para lectores futboleros:\n- 12 modos diarios en español con reinicio a las 00:00 UTC, rachas locales y archivo jugable de 7 días\n- Top Fichajes (ranking de traspasos récord): https://playmaker.best/es/games/top_transfers.html?utm_source=xataka&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Pasaporte FC (sellos progresivos por nacionalidad): https://playmaker.best/es/games/passport_fc.html?utm_source=xataka&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=xataka&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nPueden probar los 12 juegos directamente aquí: https://playmaker.best/es/?utm_source=xataka&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Valorarían incluir Playmaker en su próximo recopilatorio de juegos diarios o alternativas a Wordle?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=xataka&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: '3DJuegos',
    category: 'Blog de Juegos Diarios y Wordle',
    email: 'redaccion@3djuegos.com',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://www.3djuegos.com',
    subject:
      'Propuesta para 3DJuegos: Arcade gratuito de 12 juegos diarios estilo Wordle de fútbol',
    body: 'Hola redacción de 3DJuegos,\n\n3DJuegos es un referente para descubrir juegos gratuitos de navegador, retos diarios y pasatiempos rápidos en español.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=3djuegos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), un arcade web gratuito y sin registro con 12 juegos diarios de trivia y deducción futbolera al estilo Wordle, basado en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSi actualizan recopilatorios de los mejores juegos diarios de navegador, alternativas a Wordle o pasatiempos deportivos gratis, Playmaker encaja de lleno para lectores futboleros:\n- 12 modos diarios en español con reinicio a las 00:00 UTC, rachas locales y archivo jugable de 7 días\n- Top Fichajes (ranking de traspasos récord): https://playmaker.best/es/games/top_transfers.html?utm_source=3djuegos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Pasaporte FC (sellos progresivos por nacionalidad): https://playmaker.best/es/games/passport_fc.html?utm_source=3djuegos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Hub diario de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=3djuegos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nPueden probar los 12 juegos directamente aquí: https://playmaker.best/es/?utm_source=3djuegos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Valorarían incluir Playmaker en su próximo recopilatorio de juegos diarios o alternativas a Wordle?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=3djuegos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Vandal (El Español)',
    category: 'Blog de Juegos Diarios y Wordle',
    email: 'contacto@vandal.net',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://vandal.elespanol.com',
    subject:
      'Propuesta para Vandal (El Español): Arcade gratuito de 12 juegos diarios estilo Wordle de fútbol',
    body: 'Hola redacción de Vandal,\n\nVandal acerca cada semana a sus lectores los mejores juegos gratuitos, curiosidades y desafíos diarios online.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=vandal_el_espanol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), un arcade web gratuito y sin registro con 12 juegos diarios de trivia y deducción futbolera al estilo Wordle, basado en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSi actualizan recopilatorios de los mejores juegos diarios de navegador, alternativas a Wordle o pasatiempos deportivos gratis, Playmaker encaja de lleno para lectores futboleros:\n- 12 modos diarios en español con reinicio a las 00:00 UTC, rachas locales y archivo jugable de 7 días\n- Top Fichajes (ranking de traspasos récord): https://playmaker.best/es/games/top_transfers.html?utm_source=vandal_el_espanol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Pasaporte FC (sellos progresivos por nacionalidad): https://playmaker.best/es/games/passport_fc.html?utm_source=vandal_el_espanol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=vandal_el_espanol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nPueden probar los 12 juegos directamente aquí: https://playmaker.best/es/?utm_source=vandal_el_espanol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Valorarían incluir Playmaker en su próximo recopilatorio de juegos diarios o alternativas a Wordle?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=vandal_el_espanol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'VidaExtra',
    category: 'Blog de Juegos Diarios y Wordle',
    email: 'editores@vidaextra.com',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://www.vidaextra.com',
    subject:
      'Propuesta para VidaExtra: Arcade gratuito de 12 juegos diarios estilo Wordle de fútbol',
    body: 'Hola equipo de VidaExtra,\n\nVidaExtra suele destacar propuestas frescas de juegos web diarios y versiones temáticas de Wordle que enganchan al instante.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=vidaextra&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), un arcade web gratuito y sin registro con 12 juegos diarios de trivia y deducción futbolera al estilo Wordle, basado en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSi actualizan recopilatorios de los mejores juegos diarios de navegador, alternativas a Wordle o pasatiempos deportivos gratis, Playmaker encaja de lleno para lectores futboleros:\n- 12 modos diarios en español con reinicio a las 00:00 UTC, rachas locales y archivo jugable de 7 días\n- Top Fichajes (ranking de traspasos récord): https://playmaker.best/es/games/top_transfers.html?utm_source=vidaextra&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Pasaporte FC (sellos progresivos por nacionalidad): https://playmaker.best/es/games/passport_fc.html?utm_source=vidaextra&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Hub diario de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=vidaextra&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nPueden probar los 12 juegos directamente aquí: https://playmaker.best/es/?utm_source=vidaextra&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Valorarían incluir Playmaker en su próximo recopilatorio de juegos diarios o alternativas a Wordle?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=vidaextra&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'HobbyConsolas',
    category: 'Blog de Juegos Diarios y Wordle',
    email: 'redaccion@hobbyconsolas.com',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://www.hobbyconsolas.com',
    subject:
      'Propuesta para HobbyConsolas: Arcade gratuito de 12 juegos diarios estilo Wordle de fútbol',
    body: 'Hola redacción de HobbyConsolas,\n\nHobbyConsolas cuenta con guías muy visitadas sobre juegos diarios gratuitos, trivials y retos de navegador.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=hobbyconsolas&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), un arcade web gratuito y sin registro con 12 juegos diarios de trivia y deducción futbolera al estilo Wordle, basado en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSi actualizan recopilatorios de los mejores juegos diarios de navegador, alternativas a Wordle o pasatiempos deportivos gratis, Playmaker encaja de lleno para lectores futboleros:\n- 12 modos diarios en español con reinicio a las 00:00 UTC, rachas locales y archivo jugable de 7 días\n- Top Fichajes (ranking de traspasos récord): https://playmaker.best/es/games/top_transfers.html?utm_source=hobbyconsolas&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Pasaporte FC (sellos progresivos por nacionalidad): https://playmaker.best/es/games/passport_fc.html?utm_source=hobbyconsolas&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=hobbyconsolas&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nPueden probar los 12 juegos directamente aquí: https://playmaker.best/es/?utm_source=hobbyconsolas&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Valorarían incluir Playmaker en su próximo recopilatorio de juegos diarios o alternativas a Wordle?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=hobbyconsolas&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'La Palabra del Día',
    category: 'Directorio de Juegos Diarios y Wordle',
    email: 'contacto@lapalabradeldia.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://lapalabradeldia.com/contacto/',
    subject:
      'Arcade gratuito de 12 juegos diarios de fútbol para la comunidad de La Palabra del Día',
    body: 'Hola equipo de La Palabra del Día,\n\nLa Palabra del Día es una referencia para los jugadores hispanohablantes que disfrutan cada mañana de retos diarios tipo Wordle.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=la_palabra_del_dia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nA los aficionados de los juegos diarios tipo Wordle les encantan los retos rápidos de fútbol sin registro que se renuevan solos cada mañana a las 00:00 UTC:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=la_palabra_del_dia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Cadena de Jugadores: https://playmaker.best/es/games/player_chain.html?utm_source=la_palabra_del_dia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Conexión de Clubes: https://playmaker.best/es/games/club_connect.html?utm_source=la_palabra_del_dia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los juegos son gratuitos, rápidos en móvil y generan tarjetas de resultado sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=la_palabra_del_dia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría incluir o recomendar Playmaker en su directorio de juegos diarios o en una próxima guía?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=la_palabra_del_dia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: '3DJuegos LATAM',
    category: 'Directorio de Juegos Diarios y Trivia (LatAm)',
    email: 'contacto-mx@webedia-group.com',
    fallbackChannel: 'Web / Quiénes Somos',
    fallbackUrl: 'https://www.3djuegos.lat/quienes-somos',
    subject: '12 pasatiempos diarios de fútbol tipo Wordle para lectores de 3DJuegos LATAM',
    body: 'Hola equipo de 3DJuegos LATAM,\n\n3DJuegos LATAM conecta a millones de jugadores en México y Latinoamérica con guías y recomendaciones de juegos gratuitos.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=3djuegos_latam&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nA los aficionados de los juegos diarios tipo Wordle les encantan los retos rápidos de fútbol sin registro que se renuevan solos cada mañana a las 00:00 UTC:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=3djuegos_latam&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Más o Menos: https://playmaker.best/es/games/more_or_less.html?utm_source=3djuegos_latam&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Once Inicial: https://playmaker.best/es/games/linem_up.html?utm_source=3djuegos_latam&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los juegos son gratuitos, rápidos en móvil y generan tarjetas de resultado sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=3djuegos_latam&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría incluir o recomendar Playmaker en su directorio de juegos diarios o en una próxima guía?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=3djuegos_latam&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'LevelUp',
    category: 'Blog y Directorio de Juegos (LatAm)',
    email: 'fernando.salinas@levelup.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.levelup.com/contacto/',
    subject: 'Recomendación de pasatiempos diarios de fútbol gratuitos para LevelUp',
    body: 'Hola equipo de LevelUp,\n\nLevelUp es uno de los medios de videojuegos y entretenimiento digital más leídos en México y Latinoamérica.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=levelup&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nA los aficionados de los juegos diarios tipo Wordle les encantan los retos rápidos de fútbol sin registro que se renuevan solos cada mañana a las 00:00 UTC:\n- Hub diario de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=levelup&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Cualquiera Menos: https://playmaker.best/es/games/anyone_but.html?utm_source=levelup&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Máximos Goleadores: https://playmaker.best/es/games/top_scorers.html?utm_source=levelup&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los juegos son gratuitos, rápidos en móvil y generan tarjetas de resultado sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=levelup&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría incluir o recomendar Playmaker en su directorio de juegos diarios o en una próxima guía?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=levelup&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Balón Dividido',
    category: 'Creador TikTok / Shorts / Fútbol',
    email: 'balondivididoes@gmail.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://balondividido.com/contacto/',
    subject: 'Reto diario "Supera mi puntuación" para vídeos cortos y comunidad de Balón Dividido',
    body: 'Hola equipo de Balón Dividido,\n\nSeguimos su cobertura futbolera y el formato ágil con el que activan debates diarios entre aficionados.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=balon_dividido&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCada reto dura menos de 2 minutos y genera una tarjeta sin spoilers, ideal como dinámica de "Supera mi puntuación" para TikTok, YouTube Shorts, comentarios fijados o redes:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=balon_dividido&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Jugó Con: https://playmaker.best/es/games/played_with.html?utm_source=balon_dividido&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Destino de Fichaje: https://playmaker.best/es/games/transfer_destination.html?utm_source=balon_dividido&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nNo requiere registro y se actualiza cada día a las 00:00 UTC. Pueden ver los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=balon_dividido&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les encajaría probar un reto diario rápido en un próximo vídeo corto o publicación?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=balon_dividido&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'La Pelotona',
    category: 'Creador TikTok / Shorts / Cultura Futbolera',
    email: 'info@lapelotona.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.lapelotona.com/contacto/',
    subject: 'Dinámica rápida de trivia diaria para la comunidad y Shorts de La Pelotona',
    body: 'Hola equipo de La Pelotona,\n\nLa Pelotona conecta con futboleros de España y Latinoamérica con contenido fresco, historia y debate diario.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=la_pelotona&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCada reto dura menos de 2 minutos y genera una tarjeta sin spoilers, ideal como dinámica de "Supera mi puntuación" para TikTok, YouTube Shorts, comentarios fijados o redes:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=la_pelotona&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Pasaporte FC: https://playmaker.best/es/games/passport_fc.html?utm_source=la_pelotona&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Compañeros: https://playmaker.best/es/games/teammates.html?utm_source=la_pelotona&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nNo requiere registro y se actualiza cada día a las 00:00 UTC. Pueden ver los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=la_pelotona&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les encajaría probar un reto diario rápido en un próximo vídeo corto o publicación?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=la_pelotona&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Somos Fútbol',
    category: 'Creador TikTok / Shorts / Comunidad',
    email: 'contacto@somosfutbol.es',
    fallbackChannel: 'Web Oficial',
    fallbackUrl: 'https://www.somosfutbol.es/',
    subject: 'Reto diario de 2 minutos para los vídeos cortos y redes de Somos Fútbol',
    body: 'Hola equipo de Somos Fútbol,\n\nSomos Fútbol reúne a una comunidad apasionada por la actualidad, los datos y los retos diarios del balón.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=somos_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCada reto dura menos de 2 minutos y genera una tarjeta sin spoilers, ideal como dinámica de "Supera mi puntuación" para TikTok, YouTube Shorts, comentarios fijados o redes:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=somos_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Más o Menos: https://playmaker.best/es/games/more_or_less.html?utm_source=somos_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Once Inicial: https://playmaker.best/es/games/linem_up.html?utm_source=somos_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nNo requiere registro y se actualiza cada día a las 00:00 UTC. Pueden ver los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=somos_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les encajaría probar un reto diario rápido en un próximo vídeo corto o publicación?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=somos_futbol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'MarcadorInt',
    category: 'Podcast y Newsletter de Fútbol Internacional',
    email: 'redaccion@marcadorint.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.marcadorint.com/contacto/',
    subject: 'Idea de sección de 2 minutos para MarcadorInt: reto diario de fútbol internacional',
    body: 'Hola equipo de MarcadorInt,\n\nMarcadorInt es un referente imprescindible del análisis, la historia y el fútbol internacional en español.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=marcadorint&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nFunciona genial como cierre rápido de 2 minutos en un episodio o directo: resuelven un tablero al aire y dejan el enlace en las notas del programa para que la audiencia intente superar la puntuación:\n- Hub diario de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=marcadorint&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Jugó Con: https://playmaker.best/es/games/played_with.html?utm_source=marcadorint&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Conexión de Clubes: https://playmaker.best/es/games/club_connect.html?utm_source=marcadorint&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se renuevan solos a las 00:00 UTC y no requieren registro. Pueden probar los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=marcadorint&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o entrega?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=marcadorint&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Podimo España',
    category: 'Red de Podcasts (España / LatAm)',
    email: 'press@podimo.com',
    fallbackChannel: 'Web / Acerca',
    fallbackUrl: 'https://podimo.com/en/about',
    subject: 'Sección interactiva diaria de fútbol para los podcasts deportivos de Podimo',
    body: 'Hola equipo de Podimo,\n\nPodimo impulsa algunos de los podcasts deportivos y de entretenimiento más escuchados en español.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=podimo_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nFunciona genial como cierre rápido de 2 minutos en un episodio o directo: resuelven un tablero al aire y dejan el enlace en las notas del programa para que la audiencia intente superar la puntuación:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=podimo_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Cadena de Jugadores: https://playmaker.best/es/games/player_chain.html?utm_source=podimo_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Top Fichajes: https://playmaker.best/es/games/top_transfers.html?utm_source=podimo_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se renuevan solos a las 00:00 UTC y no requieren registro. Pueden probar los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=podimo_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o entrega?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=podimo_espana&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Grada3',
    category: 'Newsletter y Medio Deportivo (España)',
    email: 'info@grada3.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.grada3.com/contacto/',
    subject: 'Pasatiempos diarios de fútbol listos para enlazar en Grada3',
    body: 'Hola equipo de Grada3,\n\nGrada3 ofrece una cobertura diaria muy cercana del fútbol español e internacional con una comunidad fiel.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=grada3&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden compartir enlaces directos a nuestros pasatiempos diarios en artículos, newsletters o redes entre jornadas:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=grada3&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Once Inicial: https://playmaker.best/es/games/linem_up.html?utm_source=grada3&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Esto y Aquello: https://playmaker.best/es/games/this_and_that.html?utm_source=grada3&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC. Pueden probar los 12 juegos aquí: https://playmaker.best/es/?utm_source=grada3&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=grada3&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'VIP Deportivo',
    category: 'Newsletter y Medio Deportivo (España)',
    email: 'comunicacion@vipdeportivo.es',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://vipdeportivo.es/contacto-vip-deportivo/',
    subject: 'Enlaces diarios de trivia futbolera para lectores de VIP Deportivo',
    body: 'Hola equipo de VIP Deportivo,\n\nSeguimos el crecimiento de VIP Deportivo cubriendo LaLiga, Champions y fútbol europeo cada día.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=vip_deportivo&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden compartir enlaces directos a nuestros pasatiempos diarios en artículos, newsletters o redes entre jornadas:\n- Hub diario de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=vip_deportivo&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Máximos Goleadores: https://playmaker.best/es/games/top_scorers.html?utm_source=vip_deportivo&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Compañeros: https://playmaker.best/es/games/teammates.html?utm_source=vip_deportivo&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC. Pueden probar los 12 juegos aquí: https://playmaker.best/es/?utm_source=vip_deportivo&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=vip_deportivo&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'El Gol Digital',
    category: 'Medio Deportivo Digital (España)',
    email: 'info@elgoldigital.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.elgoldigital.com/contacto/',
    subject: 'Retos diarios de fichajes y fútbol listos para enlazar en El Gol Digital',
    body: 'Hola equipo de El Gol Digital,\n\nLos lectores de El Gol Digital siguen cada rumor de fichajes y movimiento de mercado en España y Europa.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=el_gol_digital&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden compartir enlaces directos a nuestros pasatiempos diarios en artículos, newsletters o redes entre jornadas:\n- Hub diario de LaLiga: https://playmaker.best/es/ligas/la-liga/?utm_source=el_gol_digital&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Top Fichajes: https://playmaker.best/es/games/top_transfers.html?utm_source=el_gol_digital&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Destino de Fichaje: https://playmaker.best/es/games/transfer_destination.html?utm_source=el_gol_digital&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC. Pueden probar los 12 juegos aquí: https://playmaker.best/es/?utm_source=el_gol_digital&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=el_gol_digital&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'FutbolArgentino.com',
    category: 'Medio Deportivo (Argentina / LatAm)',
    email: 'publicidad@interlatin.com',
    fallbackChannel: 'Web Publicidad',
    fallbackUrl: 'https://www.futbolargentino.com/publicidad/',
    subject:
      'El Juego del Día: 12 retos diarios de fútbol para la comunidad de FutbolArgentino.com',
    body: 'Hola equipo de FutbolArgentino.com,\n\nFutbolArgentino.com acompaña cada jornada a miles de fanáticos del fútbol argentino y sudamericano.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=futbolargentino_com&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden compartir enlaces directos a nuestros pasatiempos diarios en artículos, newsletters o redes entre jornadas:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=futbolargentino_com&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Jugó Con: https://playmaker.best/es/games/played_with.html?utm_source=futbolargentino_com&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Cadena de Jugadores: https://playmaker.best/es/games/player_chain.html?utm_source=futbolargentino_com&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC. Pueden probar los 12 juegos aquí: https://playmaker.best/es/?utm_source=futbolargentino_com&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=futbolargentino_com&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'RedGol (Chile)',
    category: 'Medio Deportivo (Chile / LatAm)',
    email: 'contacto@redgol.cl',
    fallbackChannel: 'Web / Quiénes Somos',
    fallbackUrl: 'https://redgol.cl/quienes-somos',
    subject: 'Retos diarios de fútbol listos para enlazar en RedGol',
    body: 'Hola equipo de RedGol,\n\nRedGol es el portal deportivo digital líder en Chile, con una audiencia súper activa en redes y boletines.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=redgol_chile&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden compartir enlaces directos a nuestros pasatiempos diarios en artículos, newsletters o redes entre jornadas:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=redgol_chile&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Más o Menos: https://playmaker.best/es/games/more_or_less.html?utm_source=redgol_chile&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Máximos Goleadores: https://playmaker.best/es/games/top_scorers.html?utm_source=redgol_chile&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC. Pueden probar los 12 juegos aquí: https://playmaker.best/es/?utm_source=redgol_chile&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=redgol_chile&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'DaleAlbo (Chile)',
    category: 'Comunidad y Medio Futbolero (Chile)',
    email: 'contacto@dalealbo.cl',
    fallbackChannel: 'Web / Quiénes Somos',
    fallbackUrl: 'https://dalealbo.cl/quienes-somos',
    subject: 'Dinámica diaria "Supera mi puntuación" para la comunidad de DaleAlbo',
    body: 'Hola equipo de DaleAlbo,\n\nDaleAlbo reúne a una de las hinchadas más participativas de Sudamérica con cobertura y debate diario.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=dalealbo_chile&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden compartir enlaces directos a nuestros pasatiempos diarios en artículos, newsletters o redes entre jornadas:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=dalealbo_chile&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Conexión de Clubes: https://playmaker.best/es/games/club_connect.html?utm_source=dalealbo_chile&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Compañeros: https://playmaker.best/es/games/teammates.html?utm_source=dalealbo_chile&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC. Pueden probar los 12 juegos aquí: https://playmaker.best/es/?utm_source=dalealbo_chile&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=dalealbo_chile&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Infobae Deportes',
    category: 'Medio Deportivo (LatAm / US Hispanic)',
    email: 'redaccion@infobae.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.infobae.com/contacto/',
    subject: 'Pasatiempos diarios de fútbol listos para enlazar en Infobae Deportes',
    body: 'Hola equipo de Infobae Deportes,\n\nInfobae Deportes alcanza a millones de lectores futboleros en Argentina, México, Colombia y Estados Unidos.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=infobae_deportes&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden compartir enlaces directos a nuestros pasatiempos diarios en artículos, newsletters o redes entre jornadas:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=infobae_deportes&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Pasaporte FC: https://playmaker.best/es/games/passport_fc.html?utm_source=infobae_deportes&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Máximos Goleadores: https://playmaker.best/es/games/top_scorers.html?utm_source=infobae_deportes&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC. Pueden probar los 12 juegos aquí: https://playmaker.best/es/?utm_source=infobae_deportes&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=infobae_deportes&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'La Opinión (US Hispanic)',
    category: 'Medio Deportivo (US Hispanic)',
    email: 'advertise@impremedia.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://laopinion.com/contacto/',
    subject: 'Retos diarios de fútbol en español para la audiencia de La Opinión',
    body: 'Hola equipo de La Opinión,\n\nLa Opinión es el diario en español de referencia en Estados Unidos, con una comunidad apasionada por el fútbol internacional y el Mundial.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=la_opinion_us_hispanic&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden compartir enlaces directos a nuestros pasatiempos diarios en artículos, newsletters o redes entre jornadas:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=la_opinion_us_hispanic&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Más o Menos: https://playmaker.best/es/games/more_or_less.html?utm_source=la_opinion_us_hispanic&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Cualquiera Menos: https://playmaker.best/es/games/anyone_but.html?utm_source=la_opinion_us_hispanic&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC. Pueden probar los 12 juegos aquí: https://playmaker.best/es/?utm_source=la_opinion_us_hispanic&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=la_opinion_us_hispanic&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Deporte Total USA',
    category: 'Medio y Podcast de Fútbol (US Hispanic)',
    email: 'info@deportetotalusa.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://deportetotalusa.com/contacto/',
    subject: 'Sección diaria de trivia futbolera para la audiencia de Deporte Total USA',
    body: 'Hola equipo de Deporte Total USA,\n\nDeporte Total USA cubre con gran cercanía la MLS, la Liga MX y el fútbol internacional para la audiencia hispana en EE. UU.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=deporte_total_usa&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nFunciona genial como cierre rápido de 2 minutos en un episodio o directo: resuelven un tablero al aire y dejan el enlace en las notas del programa para que la audiencia intente superar la puntuación:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=deporte_total_usa&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Jugó Con: https://playmaker.best/es/games/played_with.html?utm_source=deporte_total_usa&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Once Inicial: https://playmaker.best/es/games/linem_up.html?utm_source=deporte_total_usa&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se renuevan solos a las 00:00 UTC y no requieren registro. Pueden probar los 12 modos en vivo aquí: https://playmaker.best/es/?utm_source=deporte_total_usa&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o entrega?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=deporte_total_usa&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Futbolete (Colombia)',
    category: 'Medio Deportivo (Colombia / LatAm)',
    email: 'contacto@futbolete.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.futbolete.com/contacto/',
    subject: '12 retos diarios de fútbol listos para enlazar en Futbolete',
    body: 'Hola equipo de Futbolete,\n\nFutbolete es uno de los medios digitales de fútbol más leídos en Colombia, con lectores que debaten cada dato e historial.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=futbolete_colombia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden compartir enlaces directos a nuestros pasatiempos diarios en artículos, newsletters o redes entre jornadas:\n- Hub diario de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=futbolete_colombia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Destino de Fichaje: https://playmaker.best/es/games/transfer_destination.html?utm_source=futbolete_colombia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Compañeros: https://playmaker.best/es/games/teammates.html?utm_source=futbolete_colombia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC. Pueden probar los 12 juegos aquí: https://playmaker.best/es/?utm_source=futbolete_colombia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=futbolete_colombia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Tenfield (Uruguay)',
    category: 'Medio Deportivo (Uruguay / LatAm)',
    email: 'comunicaciones@tenfield.com',
    fallbackChannel: 'Web Oficial',
    fallbackUrl: 'https://www.tenfield.com.uy/',
    subject: 'Retos diarios de historia y memoria futbolera para la audiencia de Tenfield',
    body: 'Hola equipo de Tenfield,\n\nTenfield es la casa del fútbol uruguayo, con una audiencia que vive la historia mundialista y sudamericana con pasión.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=tenfield_uruguay&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden compartir enlaces directos a nuestros pasatiempos diarios en artículos, newsletters o redes entre jornadas:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=tenfield_uruguay&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Pasaporte FC: https://playmaker.best/es/games/passport_fc.html?utm_source=tenfield_uruguay&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Cadena de Jugadores: https://playmaker.best/es/games/player_chain.html?utm_source=tenfield_uruguay&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC. Pueden probar los 12 juegos aquí: https://playmaker.best/es/?utm_source=tenfield_uruguay&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=tenfield_uruguay&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Historias de Fútbol (México)',
    category: 'Podcast de Historia y Trivia de Fútbol (México / LatAm)',
    email: 'gerazcanizales@gmail.com',
    fallbackChannel: 'Spotify Podcast',
    fallbackUrl: 'https://open.spotify.com/show/3JOivqlbYrCb4rJc3acbZ9',
    subject: 'Sección de 2 minutos de trivia diaria para Historias de Fútbol',
    body: 'Hola equipo de Historias de Fútbol,\n\nHistorias de Fútbol conecta con una audiencia en México y Latinoamérica apasionada por las anécdotas, datos y memoria del balón.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=historias_de_futbol_mexico&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nFunciona genial como cierre rápido de 2 minutos en un episodio o en las notas del programa para que los oyentes intenten superar tu puntuación:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=historias_de_futbol_mexico&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Pasaporte FC: https://playmaker.best/es/games/passport_fc.html?utm_source=historias_de_futbol_mexico&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Cadena de Jugadores: https://playmaker.best/es/games/player_chain.html?utm_source=historias_de_futbol_mexico&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=historias_de_futbol_mexico&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría probar un reto diario rápido de Playmaker en un próximo episodio?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=historias_de_futbol_mexico&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Fan Fútbol Podcast',
    category: 'Podcast de Fútbol (México / LatAm)',
    email: 'fanfutbolpodcast@gmail.com',
    fallbackChannel: 'Spotify Podcast',
    fallbackUrl: 'https://open.spotify.com/show/1JqJwcJ6Utf1iceX9VLcvz',
    subject: 'Idea de reto diario de fútbol para la comunidad de Fan Fútbol Podcast',
    body: 'Hola equipo de Fan Fútbol Podcast,\n\nFan Fútbol Podcast reúne a aficionados en México y Latinoamérica que disfrutan debatiendo cada jornada de Liga MX, Europa y selecciones.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=fan_futbol_podcast&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin carga técnica, pueden lanzar un reto diario de 2 minutos al aire y dejar el enlace en las notas del episodio o redes:\n- Hub diario de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=fan_futbol_podcast&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Jugó Con: https://playmaker.best/es/games/played_with.html?utm_source=fan_futbol_podcast&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Top Fichajes: https://playmaker.best/es/games/top_transfers.html?utm_source=fan_futbol_podcast&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=fan_futbol_podcast&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Se animarían a probar un tablero diario en vivo en un próximo episodio?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=fan_futbol_podcast&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Expedientes X de la Liga MX',
    category: 'Podcast de Fútbol Liga MX (México / LatAm)',
    email: 'jesusalejandro.po92@gmail.com',
    fallbackChannel: 'Spotify Podcast',
    fallbackUrl: 'https://creators.spotify.com/pod/show/jesus-patino',
    subject: 'Reto diario de datos e historia futbolera para Expedientes X de la Liga MX',
    body: 'Hola equipo de Expedientes X de la Liga MX,\n\nExpedientes X de la Liga MX destaca por su enfoque en historias curiosas, datos y memoria futbolera en México.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=expedientes_x_de_la_liga_mx&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nNuestros retos diarios encajan de maravilla como dinámica rápida en episodios o publicaciones entre jornadas:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=expedientes_x_de_la_liga_mx&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Destino de Fichaje: https://playmaker.best/es/games/transfer_destination.html?utm_source=expedientes_x_de_la_liga_mx&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Cualquiera Menos: https://playmaker.best/es/games/anyone_but.html?utm_source=expedientes_x_de_la_liga_mx&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=expedientes_x_de_la_liga_mx&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les interesaría compartir un reto diario de Playmaker con su comunidad?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=expedientes_x_de_la_liga_mx&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'El Fútbol y sus Vecinos',
    category: 'Podcast de Fútbol (Argentina / LatAm)',
    email: 'podcastelfutbolysusvecinos@gmail.com',
    fallbackChannel: 'Spotify Podcast',
    fallbackUrl: 'https://podcasters.spotify.com/pod/show/podcastfutbolysusvecinos',
    subject: 'Dinámica diaria de 2 minutos para El Fútbol y sus Vecinos',
    body: 'Hola equipo de El Fútbol y sus Vecinos,\n\nEl Fútbol y sus Vecinos combina pasión futbolera argentina con charla amena y debate sobre jugadores e historia del deporte.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=el_futbol_y_sus_vecinos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nFunciona excelente como juego de cierre en el podcast: resuelven un tablero al aire y desafían a los oyentes desde las notas del programa:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=el_futbol_y_sus_vecinos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Compañeros: https://playmaker.best/es/games/teammates.html?utm_source=el_futbol_y_sus_vecinos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Once Inicial: https://playmaker.best/es/games/linem_up.html?utm_source=el_futbol_y_sus_vecinos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=el_futbol_y_sus_vecinos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría sumar una breve sección de reto diario en un próximo episodio?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=el_futbol_y_sus_vecinos&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'La Número 12',
    category: 'Medio y Comunidad Futbolera (Argentina / LatAm)',
    email: 'lanumero12comar@gmail.com',
    fallbackChannel: 'Web Publicidad',
    fallbackUrl: 'https://lanumero12.com.ar/publicidad/',
    subject: '12 juegos diarios de fútbol listos para compartir en La Número 12',
    body: 'Hola equipo de La Número 12,\n\nLa Número 12 mueve a una de las comunidades futboleras más activas de Argentina con cobertura diaria y debate constante.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=la_numero_12&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ningún desarrollo técnico, pueden compartir enlaces directos a retos diarios de 2 minutos en notas, newsletters o redes entre partidos:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=la_numero_12&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Máximos Goleadores: https://playmaker.best/es/games/top_scorers.html?utm_source=la_numero_12&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Más o Menos: https://playmaker.best/es/games/more_or_less.html?utm_source=la_numero_12&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=la_numero_12&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o reto diario para sus lectores?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=la_numero_12&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'El Destape Deportes',
    category: 'Medio Deportivo Digital (Argentina / LatAm)',
    email: 'redaccion@eldestapeweb.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.eldestapeweb.com/contacto',
    subject: 'Pasatiempos diarios de fútbol gratuitos para lectores de El Destape Deportes',
    body: 'Hola equipo de El Destape Deportes,\n\nEl Destape Deportes informa cada día a millones de lectores en Argentina sobre fútbol local, selección y torneos internacionales.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=el_destape_deportes&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nPueden enlazar directamente nuestros juegos diarios en artículos deportivos, newsletters o redes sin ninguna carga técnica para la redacción:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=el_destape_deportes&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Conexión de Clubes: https://playmaker.best/es/games/club_connect.html?utm_source=el_destape_deportes&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Esto y Aquello: https://playmaker.best/es/games/this_and_that.html?utm_source=el_destape_deportes&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=el_destape_deportes&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría explorar una mención editorial o enlace diario para su audiencia deportiva?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=el_destape_deportes&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Blu Radio Deportes (Colombia)',
    category: 'Radio y Medio Deportivo (Colombia / LatAm)',
    email: 'contacto@bluradio.com',
    fallbackChannel: 'Web Deportes',
    fallbackUrl: 'https://www.bluradio.com/deportes',
    subject: 'Retos diarios de memoria futbolera para la audiencia de Blu Radio Deportes',
    body: 'Hola equipo de Blu Radio Deportes,\n\nBlu Radio Deportes es un referente informativo del fútbol en Colombia, siguiendo de cerca la Liga BetPlay, la Selección y Europa.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=blu_radio_deportes_colombia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin carga técnica para su equipo digital, pueden compartir enlaces diarios de trivia futbolera en su portal, newsletters o redes:\n- Hub diario de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=blu_radio_deportes_colombia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Pasaporte FC: https://playmaker.best/es/games/passport_fc.html?utm_source=blu_radio_deportes_colombia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Top Fichajes: https://playmaker.best/es/games/top_transfers.html?utm_source=blu_radio_deportes_colombia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=blu_radio_deportes_colombia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les encajaría probar una mención o enlace de reto diario en su cobertura digital?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=blu_radio_deportes_colombia&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'ReVolver Podcasts (Fútbol Hoy)',
    category: 'Red de Podcasts de Fútbol (Colombia / LatAm)',
    email: 'revolverpodcasts@gmail.com',
    fallbackChannel: 'Web Oficial',
    fallbackUrl: 'https://revolverpodcasts.com',
    subject: 'Sección interactiva diaria de fútbol para los podcasts deportivos de ReVolver',
    body: 'Hola equipo de ReVolver Podcasts,\n\nReVolver Podcasts impulsa programas deportivos como Fútbol Hoy con gran alcance en Colombia, Latinoamérica y audiencia hispana.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=revolver_podcasts_futbol_hoy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nNuestros retos diarios de 2 minutos funcionan muy bien como cierre interactivo en episodios y notas del programa:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=revolver_podcasts_futbol_hoy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Jugó Con: https://playmaker.best/es/games/played_with.html?utm_source=revolver_podcasts_futbol_hoy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Cadena de Jugadores: https://playmaker.best/es/games/player_chain.html?utm_source=revolver_podcasts_futbol_hoy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=revolver_podcasts_futbol_hoy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría probar una dinámica breve de reto diario en un próximo episodio deportivo?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=revolver_podcasts_futbol_hoy&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Diario Depor (Perú)',
    category: 'Medio Deportivo Digital (Perú / LatAm)',
    email: 'depor@depor.pe',
    fallbackChannel: 'Web Oficial',
    fallbackUrl: 'https://depor.com/',
    subject: '12 juegos diarios de fútbol listos para enlazar en Diario Depor',
    body: 'Hola equipo de Diario Depor,\n\nDiario Depor es el medio deportivo digital líder en Perú, con una audiencia muy activa en fútbol peruano, sudamericano y europeo.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=diario_depor_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin ninguna carga técnica para su redacción, pueden enlazar pasatiempos diarios de fútbol en notas, secciones de entretenimiento o redes:\n- Hub diario de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=diario_depor_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Once Inicial: https://playmaker.best/es/games/linem_up.html?utm_source=diario_depor_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Máximos Goleadores: https://playmaker.best/es/games/top_scorers.html?utm_source=diario_depor_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=diario_depor_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario en Depor?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=diario_depor_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Diario Líbero (Perú)',
    category: 'Medio Deportivo Digital (Perú / LatAm)',
    email: 'carlos.salinas@glr.pe',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://libero.pe/contacto',
    subject: 'Pasatiempos diarios de trivia futbolera para lectores de Diario Líbero',
    body: 'Hola equipo de Diario Líbero,\n\nDiario Líbero acompaña cada día a los hinchas en Perú con actualidad de la Liga 1, Copa Libertadores y fútbol internacional.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=diario_libero_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nPueden compartir enlaces directos a retos diarios gratuitos de menos de 2 minutos para activar la conversación entre jornadas:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=diario_libero_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Destino de Fichaje: https://playmaker.best/es/games/transfer_destination.html?utm_source=diario_libero_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Compañeros: https://playmaker.best/es/games/teammates.html?utm_source=diario_libero_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=diario_libero_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría incluir un enlace diario de Playmaker en su cobertura digital o redes?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=diario_libero_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'RPP Deportes (Perú)',
    category: 'Radio y Portal de Fútbol (Perú / LatAm)',
    email: 'prensa@gruporpp.com.pe',
    fallbackChannel: 'Web Fútbol',
    fallbackUrl: 'https://rpp.pe/futbol',
    subject: 'Retos diarios de fútbol gratuitos para la comunidad de RPP Deportes',
    body: 'Hola equipo de RPP Deportes,\n\nRPP Deportes es una de las plataformas informativas más confiables de Perú para seguir la Selección y el fútbol internacional.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=rpp_deportes_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nSin desarrollo técnico, su equipo digital puede enlazar retos diarios de conocimiento futbolero en artículos, newsletters o redes:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=rpp_deportes_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Conexión de Clubes: https://playmaker.best/es/games/club_connect.html?utm_source=rpp_deportes_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Más o Menos: https://playmaker.best/es/games/more_or_less.html?utm_source=rpp_deportes_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=rpp_deportes_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Tendrían espacio para explorar una mención editorial o enlace diario para sus lectores?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=rpp_deportes_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'VAR del Fútbol (Perú)',
    category: 'Podcast de Fútbol (Perú / LatAm)',
    email: 'vardelfutbolpe@gmail.com',
    fallbackChannel: 'Spotify Podcast',
    fallbackUrl: 'https://podcasters.spotify.com/pod/show/var-del-futbol',
    subject: 'Reto diario de 2 minutos para el cierre de VAR del Fútbol',
    body: 'Hola equipo de VAR del Fútbol,\n\nVAR del Fútbol aporta análisis cercano y debate sobre el fútbol peruano e internacional para oyentes que disfrutan cada dato.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=var_del_futbol_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nFunciona genial como reto rápido de 2 minutos al cierre del episodio, dejando el enlace en las notas para que la comunidad compita:\n- Hub diario de Champions League: https://playmaker.best/es/ligas/champions-league/?utm_source=var_del_futbol_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Cualquiera Menos: https://playmaker.best/es/games/anyone_but.html?utm_source=var_del_futbol_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Esto y Aquello: https://playmaker.best/es/games/this_and_that.html?utm_source=var_del_futbol_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=var_del_futbol_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Se animarían a probar un tablero diario de Playmaker en un próximo programa?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=var_del_futbol_peru&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Emisor Podcasting (Expediente Bianchi)',
    category: 'Podcast de Fútbol (Chile / LatAm)',
    email: 'receptor@emisorpodcasting.cl',
    fallbackChannel: 'Web Oficial',
    fallbackUrl: 'https://www.emisorpodcasting.cl/',
    subject: 'Sección breve de trivia diaria de fútbol para Emisor Podcasting',
    body: 'Hola equipo de Emisor Podcasting,\n\nEmisor Podcasting produce programas deportivos de referencia en Chile como Expediente Bianchi, con una audiencia muy fiel al fútbol.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=emisor_podcasting_expediente_bianchi&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nNuestros tableros diarios de 2 minutos encajan muy bien como dinámica rápida en episodios o en las notas del programa:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=emisor_podcasting_expediente_bianchi&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Pasaporte FC: https://playmaker.best/es/games/passport_fc.html?utm_source=emisor_podcasting_expediente_bianchi&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Jugó Con: https://playmaker.best/es/games/played_with.html?utm_source=emisor_podcasting_expediente_bianchi&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=emisor_podcasting_expediente_bianchi&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría probar una sección corta de reto diario en alguno de sus podcasts deportivos?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=emisor_podcasting_expediente_bianchi&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Momentos Grandiosos del Fútbol Chileno',
    category: 'Podcast de Historia y Trivia de Fútbol (Chile / LatAm)',
    email: 'm.futbolchileno@gmail.com',
    fallbackChannel: 'Spotify Podcast',
    fallbackUrl: 'https://podcasters.spotify.com/pod/show/momentos-grandiosos-del-futbol-chileno',
    subject: 'Retos diarios de historia futbolera para Momentos Grandiosos del Fútbol Chileno',
    body: 'Hola equipo de Momentos Grandiosos del Fútbol Chileno,\n\nMomentos Grandiosos del Fútbol Chileno celebra la memoria, figuras y grandes partidos que apasionan a los aficionados en Chile.\n\nDesarrollamos Playmaker (https://playmaker.best/es/?utm_source=momentos_grandiosos_del_futbol_chileno&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero), una plataforma gratuita con 12 juegos diarios de fútbol basados en datos verificados de Transfermarkt: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.\n\nCada día nuestros juegos ponen a prueba trayectorias, selecciones y clubes históricos en menos de 2 minutos, ideal para episodios o redes:\n- Hub diario del Mundial: https://playmaker.best/es/ligas/mundial/?utm_source=momentos_grandiosos_del_futbol_chileno&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub\n- Cadena de Jugadores: https://playmaker.best/es/games/player_chain.html?utm_source=momentos_grandiosos_del_futbol_chileno&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n- Top Fichajes: https://playmaker.best/es/games/top_transfers.html?utm_source=momentos_grandiosos_del_futbol_chileno&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=game_link\n\nTodos los retos se actualizan automáticamente cada mañana a las 00:00 UTC sin registro y con tarjetas sin spoilers. Pueden probar los 12 modos aquí: https://playmaker.best/es/?utm_source=momentos_grandiosos_del_futbol_chileno&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta\n\n¿Les gustaría compartir un reto diario de Playmaker con su comunidad de oyentes?\n\nUn saludo cordial,\n\nPlaymaker Team\nhttps://playmaker.best/es/?utm_source=momentos_grandiosos_del_futbol_chileno&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=signature\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
];

// ENGLISH PROSPECTS WITH VERIFIED FALLBACKS
const ENGLISH_LEADS = [
  {
    company: 'FotMob',
    category: 'Scores & Stats App (Global)',
    email: 'sales@fotmob.com',
    fallbackChannel: 'Advertise Page / LinkedIn',
    fallbackUrl: 'https://www.fotmob.com/aboutUs/advertise',
    subject: 'Daily Football Challenges Ready to Link for FotMob (Mid-Week Fan Engagement)',
    body: 'Hi FotMob Partnerships Team,\n\nFotMob provides the cleanest match stats experience in world football, and we know sports apps always look for compelling mid-week hooks between major fixtures.\n\nWe built Playmaker (https://playmaker.best/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can share direct daily links to live modes and competition hubs:\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Top Scorers: https://playmaker.best/games/top_scorers.html?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Played With & Teammates: fast 2-minute challenges that reset automatically every day at 00:00 UTC.\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call.\n\nYou can test all 12 live puzzles here: https://playmaker.best/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould someone on your partnerships or editorial team be open to a quick 10-minute chat?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Football365 (Planet Sport)',
    category: 'Digital Football Media (UK)',
    email: 'theeditor@football365.com',
    fallbackChannel: 'Commercial Email / Web Form',
    fallbackUrl: 'info@planetsport.com / https://www.planetsport.com/contact',
    subject: 'Ready-to-Link Daily Football Puzzles for Football365 & Mailbox Readers',
    body: 'Hi Football365 Editorial Team,\n\nFootball365 has long been home to the sharpest debate and opinion in football journalism.\n\nWe built Playmaker (https://playmaker.best/?utm_source=football365_planet_sport&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a fast, mobile-first arcade of 12 daily football puzzles powered by verified historical data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero editorial or engineering burden, you can link directly to a daily challenge inside Mediawatch, Mailbox, or newsletters to spark instant reader debate:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=football365_planet_sport&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- This & That (football overlap trivia): https://playmaker.best/games/this_and_that.html?utm_source=football365_planet_sport&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Anyone But & Player Chain, resetting automatically every day at 00:00 UTC.\n\nIf the Planet Sport team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call.\n\nYou can test all 12 puzzles live here: https://playmaker.best/?utm_source=football365_planet_sport&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you have 5 minutes to discuss featuring a daily editorial link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=football365_planet_sport&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'This Is Anfield',
    category: 'Club Fan Media (Liverpool FC)',
    email: 'thisisanfield@thisisanfield.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://twitter.com/thisisanfield',
    subject: 'Daily "Beat My Score" Football Challenges for This Is Anfield Readers',
    body: 'Hi This Is Anfield Team,\n\nThis Is Anfield is the premier independent community for Liverpool supporters worldwide.\n\nWe developed Playmaker (https://playmaker.best/?utm_source=this_is_anfield&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free suite of 12 daily football challenges powered by verified career and transfer records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nBetween matchdays, you can drop a zero-setup "Beat My Score" daily challenge link into articles, newsletters, or podcast show notes to spark debate among Reds fans:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=this_is_anfield&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Teammates & Played With: https://playmaker.best/games/teammates.html?utm_source=this_is_anfield&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Lin\'em Up & Passport FC: https://playmaker.best/games/linem_up.html?utm_source=this_is_anfield&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nYou can try all 12 live challenges at: https://playmaker.best/?utm_source=this_is_anfield&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to featuring a daily challenge link in an upcoming newsletter or podcast episode?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=this_is_anfield&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Sofascore',
    category: 'Live Scores & Ratings (Global)',
    email: 'partnerships@sofascore.com',
    fallbackChannel: 'Corporate Form / Advertising',
    fallbackUrl: 'advertising@sofascore.com / https://corporate.sofascore.com/contact',
    subject: 'Daily Football Challenges Ready to Link for Sofascore (Non-Matchday Engagement)',
    body: 'Hi Sofascore Partnerships Team,\n\nSofascore is the global leader in player ratings and statistical depth.\n\nWe built Playmaker (https://playmaker.best/?utm_source=sofascore&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games backed by verified Transfermarkt records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can link fans directly to live daily puzzles on non-match days:\n- More or Less (daily stat comparisons): https://playmaker.best/games/more_or_less.html?utm_source=sofascore&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Top Scorers: https://playmaker.best/games/top_scorers.html?utm_source=sofascore&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Champions League Hub: https://playmaker.best/leagues/champions-league/?utm_source=sofascore&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call.\n\nPreview all 12 live modes here: https://playmaker.best/?utm_source=sofascore&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould someone on your editorial or partnerships team be open to a quick 10-minute chat?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=sofascore&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: '365Scores',
    category: 'Live Scores & Alerts',
    email: 'Partners@365scores.com',
    fallbackChannel: 'Web / Advertisers Email',
    fallbackUrl: 'https://www.365scores.com/about-us (Advertisers@365scores.com)',
    subject: 'Daily Football Puzzles Ready to Link for 365Scores Fans',
    body: 'Hi 365Scores Partnerships Team,\n\n365Scores commands one of the most engaged sports notification audiences in the world.\n\nWe developed Playmaker (https://playmaker.best/?utm_source=365scores&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified career and transfer data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nBetween matchdays, your editorial or social team can share direct daily challenge links with zero setup required:\n- Champions League Hub: https://playmaker.best/leagues/champions-league/?utm_source=365scores&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Player Chain: https://playmaker.best/games/player_chain.html?utm_source=365scores&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Anyone But & Top Transfers, resetting automatically daily at 00:00 UTC.\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call.\n\nYou can test all 12 live puzzles here: https://playmaker.best/?utm_source=365scores&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nCould we schedule a brief introductory call with your editorial or partnerships team?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=365scores&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Livesport / Flashscore',
    category: 'Live Scores & Media',
    email: 'info@livesport.eu',
    fallbackChannel: 'Sales Portal',
    fallbackUrl: 'https://www.livesport.eu/sales',
    subject: 'Editorial Links: 12 Daily Football Trivia Puzzles for Flashscore News',
    body: 'Hi Livesport Team,\n\nAs the network powering Flashscore across global markets, you deliver real-time match data and news to millions of fans.\n\nWe built Playmaker (https://playmaker.best/?utm_source=livesport_flashscore&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a clean, fast suite of 12 daily football puzzles backed by verified Transfermarkt records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nFeaturing direct daily links inside Flashscore News articles or newsletters gives fans an engaging mid-week habit with zero engineering maintenance:\n- Champions League Hub: https://playmaker.best/leagues/champions-league/?utm_source=livesport_flashscore&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Club Connect: https://playmaker.best/games/club_connect.html?utm_source=livesport_flashscore&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination & Top Scorers, updated automatically every morning.\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call.\n\nYou can test all 12 puzzles directly at: https://playmaker.best/?utm_source=livesport_flashscore&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to connecting us with the relevant person on your editorial or business development team?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=livesport_flashscore&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Football Ramble',
    category: 'Football Podcast',
    email: 'show@footballramble.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/FootballRamble',
    subject: '2-Minute Listener Quiz Segment Idea for Football Ramble ("Beat the Hosts")',
    body: "Hi Football Ramble Team,\n\nFootball Ramble's blend of sharp humour and deep football nostalgia makes every episode a highlight of the week.\n\nWe built Playmaker (https://playmaker.best/?utm_source=football_ramble&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less.\n\nPodcast hosts use it as a fast 2-minute closing segment—run one daily board on air, then drop the link in your show notes so listeners can try to beat the hosts' score:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=football_ramble&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Played With (teammate deduction): https://playmaker.best/games/played_with.html?utm_source=football_ramble&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Club Connect (mystery club from 5 signings): https://playmaker.best/games/club_connect.html?utm_source=football_ramble&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with no signup or setup required. You can try all 12 modes live here: https://playmaker.best/?utm_source=football_ramble&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to testing a quick daily puzzle segment on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=football_ramble&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with \"unsubscribe\" and we will remove you immediately.",
  },
  {
    company: 'Arseblog (Arsecast)',
    category: 'Football Podcast',
    email: 'arseblog@arseblog.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/arseblog',
    subject: '2-Minute Listener Quiz Segment Idea for Arseblog (Arsecast) ("Beat the Hosts")',
    body: 'Hi Arseblog Team,\n\nArseblog and the Arsecast have set the gold standard for independent club journalism and supporter podcasts.\n\nWe built Playmaker (https://playmaker.best/?utm_source=arseblog_arsecast&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nPodcast hosts use it as a fast 2-minute closing segment—run one daily board on air, then drop the link in your show notes so listeners can try to beat the hosts\' score:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=arseblog_arsecast&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Played With (teammate deduction): https://playmaker.best/games/played_with.html?utm_source=arseblog_arsecast&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Club Connect (mystery club from 5 signings): https://playmaker.best/games/club_connect.html?utm_source=arseblog_arsecast&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with no signup or setup required. You can try all 12 modes live here: https://playmaker.best/?utm_source=arseblog_arsecast&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to testing a quick daily puzzle segment on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=arseblog_arsecast&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Anfield Wrap',
    category: 'Football Podcast',
    email: 'info@theanfieldwrap.com',
    fallbackChannel: 'Web Form',
    fallbackUrl: 'https://www.theanfieldwrap.com/contact/',
    subject: '2-Minute Listener Quiz Segment Idea for The Anfield Wrap ("Beat the Hosts")',
    body: 'Hi Anfield Wrap Team,\n\nThe Anfield Wrap brings unmatched passion and daily football conversation to Liverpool supporters around the world.\n\nWe built Playmaker (https://playmaker.best/?utm_source=the_anfield_wrap&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nPodcast hosts use it as a fast 2-minute closing segment—run one daily board on air, then drop the link in your show notes so listeners can try to beat the hosts\' score:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=the_anfield_wrap&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Played With (teammate deduction): https://playmaker.best/games/played_with.html?utm_source=the_anfield_wrap&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Club Connect (mystery club from 5 signings): https://playmaker.best/games/club_connect.html?utm_source=the_anfield_wrap&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with no signup or setup required. You can try all 12 modes live here: https://playmaker.best/?utm_source=the_anfield_wrap&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to testing a quick daily puzzle segment on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=the_anfield_wrap&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Rest Is Football',
    category: 'Football Podcast',
    email: 'info@goalhanger.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/RestIsFootball',
    subject: '2-Minute Listener Quiz Segment Idea for The Rest Is Football ("Beat the Hosts")',
    body: 'Hi Rest Is Football Production Team,\n\nThe Rest Is Football has quickly become essential listening for fans who love stories from inside the game.\n\nWe built Playmaker (https://playmaker.best/?utm_source=the_rest_is_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nPodcast hosts use it as a fast 2-minute closing segment—run one daily board on air, then drop the link in your show notes so listeners can try to beat the hosts\' score:\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=the_rest_is_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Played With (teammate deduction): https://playmaker.best/games/played_with.html?utm_source=the_rest_is_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Club Connect (mystery club from 5 signings): https://playmaker.best/games/club_connect.html?utm_source=the_rest_is_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with no signup or setup required. You can try all 12 modes live here: https://playmaker.best/?utm_source=the_rest_is_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to testing a quick daily puzzle segment on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=the_rest_is_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Guardian Football Weekly',
    category: 'Football Podcast',
    email: 'football.weekly@theguardian.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/guardian_sport',
    subject: '2-Minute Listener Quiz Segment Idea for Guardian Football Weekly ("Beat the Hosts")',
    body: 'Hi Football Weekly Team,\n\nGuardian Football Weekly is a staple for listeners who enjoy smart analysis mixed with quick-fire football trivia.\n\nWe built Playmaker (https://playmaker.best/?utm_source=guardian_football_weekly&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nPodcast hosts use it as a fast 2-minute closing segment—run one daily board on air, then drop the link in your show notes so listeners can try to beat the hosts\' score:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=guardian_football_weekly&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Played With (teammate deduction): https://playmaker.best/games/played_with.html?utm_source=guardian_football_weekly&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Club Connect (mystery club from 5 signings): https://playmaker.best/games/club_connect.html?utm_source=guardian_football_weekly&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with no signup or setup required. You can try all 12 modes live here: https://playmaker.best/?utm_source=guardian_football_weekly&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to testing a quick daily puzzle segment on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=guardian_football_weekly&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Men in Blazers',
    category: 'Football Podcast',
    email: 'info@meninblazers.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/MenInBlazers',
    subject: '2-Minute Listener Quiz Segment Idea for Men in Blazers ("Beat the Hosts")',
    body: 'Hi Men in Blazers Team,\n\nMen in Blazers has built one of the most loyal and playful football communities in North America and beyond.\n\nWe built Playmaker (https://playmaker.best/?utm_source=men_in_blazers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nPodcast hosts use it as a fast 2-minute closing segment—run one daily board on air, then drop the link in your show notes so listeners can try to beat the hosts\' score:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=men_in_blazers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Played With (teammate deduction): https://playmaker.best/games/played_with.html?utm_source=men_in_blazers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Club Connect (mystery club from 5 signings): https://playmaker.best/games/club_connect.html?utm_source=men_in_blazers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with no signup or setup required. You can try all 12 modes live here: https://playmaker.best/?utm_source=men_in_blazers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to testing a quick daily puzzle segment on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=men_in_blazers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Tifo Football',
    category: 'YouTube / Video Creator',
    email: 'business@theathletic.com',
    fallbackChannel: 'YouTube / Twitter',
    fallbackUrl: 'https://www.youtube.com/@Tifo',
    subject: '"Beat My Score" Daily Football Challenge Links for Tifo Football',
    body: 'Hi Tifo Football Team,\n\nTifo\'s tactical breakdowns and transfer histories attract fans who genuinely love testing their football knowledge.\n\nWe created Playmaker (https://playmaker.best/?utm_source=tifo_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free collection of 12 daily football puzzles powered by verified Transfermarkt career and transfer records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nEach puzzle takes under 2 minutes and generates a spoiler-free share grid—making it an easy "Beat My Score" hook for video descriptions, pinned comments, Shorts, or newsletter sign-offs:\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=tifo_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Player Chain (daily career ladder): https://playmaker.best/games/player_chain.html?utm_source=tifo_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination (reverse career path): https://playmaker.best/games/transfer_destination.html?utm_source=tifo_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nThere is zero login friction for your audience, and fresh boards drop automatically at 00:00 UTC. Preview all 12 live modes here: https://playmaker.best/?utm_source=tifo_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you like to feature a daily challenge link in an upcoming video, thread, or newsletter issue?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=tifo_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'FourFourTwo (YouTube & Editorial)',
    category: 'YouTube / Video Creator',
    email: 'fourfourtwo@futurenet.com',
    fallbackChannel: 'YouTube / Twitter',
    fallbackUrl: 'https://www.youtube.com/@FourFourTwo',
    subject: '"Beat My Score" Daily Football Challenge Links for FourFourTwo (YouTube & Editorial)',
    body: 'Hi FourFourTwo Team,\n\nFourFourTwo has always been famous for iconic football quizzes, lists, and YouTube debates that keep fans commenting.\n\nWe created Playmaker (https://playmaker.best/?utm_source=fourfourtwo_youtube_editorial&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free collection of 12 daily football puzzles powered by verified Transfermarkt career and transfer records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nEach puzzle takes under 2 minutes and generates a spoiler-free share grid—making it an easy "Beat My Score" hook for video descriptions, pinned comments, Shorts, or newsletter sign-offs:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=fourfourtwo_youtube_editorial&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Player Chain (daily career ladder): https://playmaker.best/games/player_chain.html?utm_source=fourfourtwo_youtube_editorial&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination (reverse career path): https://playmaker.best/games/transfer_destination.html?utm_source=fourfourtwo_youtube_editorial&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nThere is zero login friction for your audience, and fresh boards drop automatically at 00:00 UTC. Preview all 12 live modes here: https://playmaker.best/?utm_source=fourfourtwo_youtube_editorial&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you like to feature a daily challenge link in an upcoming video, thread, or newsletter issue?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=fourfourtwo_youtube_editorial&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Copa90',
    category: 'YouTube / Video Creator',
    email: 'hello@copa90.com',
    fallbackChannel: 'YouTube / Twitter',
    fallbackUrl: 'https://www.youtube.com/@COPA90',
    subject: '"Beat My Score" Daily Football Challenge Links for Copa90',
    body: 'Hi Copa90 Team,\n\nCopa90\'s storytelling around global football culture resonates with supporters who live and breathe the history of the sport.\n\nWe created Playmaker (https://playmaker.best/?utm_source=copa90&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free collection of 12 daily football puzzles powered by verified Transfermarkt career and transfer records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nEach puzzle takes under 2 minutes and generates a spoiler-free share grid—making it an easy "Beat My Score" hook for video descriptions, pinned comments, Shorts, or newsletter sign-offs:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=copa90&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Player Chain (daily career ladder): https://playmaker.best/games/player_chain.html?utm_source=copa90&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination (reverse career path): https://playmaker.best/games/transfer_destination.html?utm_source=copa90&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nThere is zero login friction for your audience, and fresh boards drop automatically at 00:00 UTC. Preview all 12 live modes here: https://playmaker.best/?utm_source=copa90&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you like to feature a daily challenge link in an upcoming video, thread, or newsletter issue?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=copa90&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Grace on Football (Substack)',
    category: 'Substack / Newsletter Creator',
    email: 'graceonfootball@gmail.com',
    fallbackChannel: 'Substack',
    fallbackUrl: 'https://www.graceonfootball.com',
    subject: '"Beat My Score" Daily Football Challenge Links for Grace on Football (Substack)',
    body: 'Hi Grace,\n\nYour analytical writing on Grace on Football consistently sparks thoughtful discussion among data-minded readers.\n\nWe created Playmaker (https://playmaker.best/?utm_source=grace_on_football_substack&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free collection of 12 daily football puzzles powered by verified Transfermarkt career and transfer records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nEach puzzle takes under 2 minutes and generates a spoiler-free share grid—making it an easy "Beat My Score" hook for video descriptions, pinned comments, Shorts, or newsletter sign-offs:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=grace_on_football_substack&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Player Chain (daily career ladder): https://playmaker.best/games/player_chain.html?utm_source=grace_on_football_substack&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination (reverse career path): https://playmaker.best/games/transfer_destination.html?utm_source=grace_on_football_substack&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nThere is zero login friction for your audience, and fresh boards drop automatically at 00:00 UTC. Preview all 12 live modes here: https://playmaker.best/?utm_source=grace_on_football_substack&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you like to feature a daily challenge link in an upcoming video, thread, or newsletter issue?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=grace_on_football_substack&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Sweeper',
    category: 'Substack / Podcast Creator',
    email: 'hello@sweeperpod.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/SweeperPod',
    subject: '"Beat My Score" Daily Football Challenge Links for The Sweeper',
    body: 'Hi The Sweeper Team,\n\nThe Sweeper\'s coverage of world football stories and hidden gems is a favorite among hardcore global football fans.\n\nWe created Playmaker (https://playmaker.best/?utm_source=the_sweeper&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free collection of 12 daily football puzzles powered by verified Transfermarkt career and transfer records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nEach puzzle takes under 2 minutes and generates a spoiler-free share grid—making it an easy "Beat My Score" hook for video descriptions, pinned comments, Shorts, or newsletter sign-offs:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=the_sweeper&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Player Chain (daily career ladder): https://playmaker.best/games/player_chain.html?utm_source=the_sweeper&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination (reverse career path): https://playmaker.best/games/transfer_destination.html?utm_source=the_sweeper&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nThere is zero login friction for your audience, and fresh boards drop automatically at 00:00 UTC. Preview all 12 live modes here: https://playmaker.best/?utm_source=the_sweeper&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you like to feature a daily challenge link in an upcoming video, thread, or newsletter issue?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=the_sweeper&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'These Football Times',
    category: 'Newsletter / Culture Creator',
    email: 'editorial@thesefootballtimes.co',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://thesefootballtimes.co',
    subject: '"Beat My Score" Daily Football Challenge Links for These Football Times',
    body: 'Hi These Football Times Team,\n\nThese Football Times celebrates the rich history and iconic careers that make football trivia so rewarding.\n\nWe created Playmaker (https://playmaker.best/?utm_source=these_football_times&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free collection of 12 daily football puzzles powered by verified Transfermarkt career and transfer records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nEach puzzle takes under 2 minutes and generates a spoiler-free share grid—making it an easy "Beat My Score" hook for video descriptions, pinned comments, Shorts, or newsletter sign-offs:\n- Serie A Daily Hub: https://playmaker.best/leagues/serie-a/?utm_source=these_football_times&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Player Chain (daily career ladder): https://playmaker.best/games/player_chain.html?utm_source=these_football_times&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination (reverse career path): https://playmaker.best/games/transfer_destination.html?utm_source=these_football_times&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nThere is zero login friction for your audience, and fresh boards drop automatically at 00:00 UTC. Preview all 12 live modes here: https://playmaker.best/?utm_source=these_football_times&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you like to feature a daily challenge link in an upcoming video, thread, or newsletter issue?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=these_football_times&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Fantasy Football Fix',
    category: 'Fantasy Premier League',
    email: 'info@fantasyfootballfix.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/FantasyFootyFix',
    subject: 'Mid-Week FPL & Football Trivia Challenge Links for Fantasy Football Fix Managers',
    body: 'Hi Fantasy Football Fix Team,\n\nFantasy Football Fix is a go-to toolkit for FPL managers obsessed with form, transfers, and squad data.\n\nWe built Playmaker (https://playmaker.best/?utm_source=fantasy_football_fix&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football trivia puzzles powered by verified Transfermarkt stats and histories: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nBetween gameweeks and during international breaks, dropping a direct daily challenge link into your articles, newsletter, or Discord keeps managers competing with zero engineering effort:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=fantasy_football_fix&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Lin\'em Up (daily starting XI recall): https://playmaker.best/games/linem_up.html?utm_source=fantasy_football_fix&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- More or Less (daily stat showdown): https://playmaker.best/games/more_or_less.html?utm_source=fantasy_football_fix&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 modes refresh automatically every day at 00:00 UTC and produce spoiler-free result cards for mini-league chats. Try them live here: https://playmaker.best/?utm_source=fantasy_football_fix&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nCould we explore featuring a daily challenge link for your fantasy community between gameweeks?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=fantasy_football_fix&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'LiveFPL',
    category: 'Fantasy Premier League',
    email: 'ragabolly@livefpl.net',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://www.livefpl.net',
    subject: 'Mid-Week FPL & Football Trivia Challenge Links for LiveFPL Managers',
    body: 'Hi LiveFPL Team,\n\nEvery serious FPL manager refreshes LiveFPL all weekend—and looks for something just as addictive between gameweeks.\n\nWe built Playmaker (https://playmaker.best/?utm_source=livefpl&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football trivia puzzles powered by verified Transfermarkt stats and histories: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nBetween gameweeks and during international breaks, dropping a direct daily challenge link into your articles, newsletter, or Discord keeps managers competing with zero engineering effort:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=livefpl&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Lin\'em Up (daily starting XI recall): https://playmaker.best/games/linem_up.html?utm_source=livefpl&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- More or Less (daily stat showdown): https://playmaker.best/games/more_or_less.html?utm_source=livefpl&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 modes refresh automatically every day at 00:00 UTC and produce spoiler-free result cards for mini-league chats. Try them live here: https://playmaker.best/?utm_source=livefpl&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nCould we explore featuring a daily challenge link for your fantasy community between gameweeks?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=livefpl&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'AllAboutFPL',
    category: 'Fantasy Premier League',
    email: 'contact@allaboutfpl.com',
    fallbackChannel: 'Web Form',
    fallbackUrl: 'https://allaboutfpl.com/contact/',
    subject: 'Mid-Week FPL & Football Trivia Challenge Links for AllAboutFPL Managers',
    body: "Hi AllAboutFPL Team,\n\nAllAboutFPL's weekly guides, blogs, and captaincy polls keep thousands of FPL managers engaged every gameweek.\n\nWe built Playmaker (https://playmaker.best/?utm_source=allaboutfpl&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football trivia puzzles powered by verified Transfermarkt stats and histories: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less.\n\nBetween gameweeks and during international breaks, dropping a direct daily challenge link into your articles, newsletter, or Discord keeps managers competing with zero engineering effort:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=allaboutfpl&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Lin'em Up (daily starting XI recall): https://playmaker.best/games/linem_up.html?utm_source=allaboutfpl&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- More or Less (daily stat showdown): https://playmaker.best/games/more_or_less.html?utm_source=allaboutfpl&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 modes refresh automatically every day at 00:00 UTC and produce spoiler-free result cards for mini-league chats. Try them live here: https://playmaker.best/?utm_source=allaboutfpl&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nCould we explore featuring a daily challenge link for your fantasy community between gameweeks?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=allaboutfpl&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with \"unsubscribe\" and we will remove you immediately.",
  },
  {
    company: 'Mashable Games',
    category: 'Daily Trivia & Wordle Blog',
    email: 'tips@mashable.com',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://mashable.com/category/wordle',
    subject:
      'Listing Idea for Mashable Games: Free Daily Football Wordle & Trivia Arcade (12 Modes)',
    body: 'Hi Mashable Games Editorial Team,\n\nMashable\'s daily coverage of Wordle and browser puzzle games is one of the first places readers look for fresh daily challenges.\n\nWe built Playmaker (https://playmaker.best/?utm_source=mashable_games&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free, no-signup browser arcade of 12 daily football trivia and Wordle-style deduction games backed by verified Transfermarkt records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nIf you maintain or update roundups of the best daily browser games, Wordle alternatives, or sports trivia puzzles, Playmaker is a strong fit for football fans:\n- 12 distinct daily modes resetting at 00:00 UTC with a 7-day playable archive and local streaks\n- Top Transfers (record signing leaderboard): https://playmaker.best/games/top_transfers.html?utm_source=mashable_games&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Passport FC (progressive nationality stamps): https://playmaker.best/games/passport_fc.html?utm_source=mashable_games&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=mashable_games&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n\nYou can test the full 12-game arcade directly here: https://playmaker.best/?utm_source=mashable_games&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you consider including Playmaker in your next daily games or sports trivia roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=mashable_games&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: "Tom's Guide",
    category: 'Daily Trivia & Wordle Blog',
    email: 'editorial@tomsguide.com',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://www.tomsguide.com',
    subject: "Listing Idea for Tom's Guide: Free Daily Football Wordle & Trivia Arcade (12 Modes)",
    body: "Hi Tom's Guide Games Team,\n\nTom's Guide regularly helps readers discover the best free daily puzzle and Wordle-style browser games.\n\nWe built Playmaker (https://playmaker.best/?utm_source=tom_s_guide&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free, no-signup browser arcade of 12 daily football trivia and Wordle-style deduction games backed by verified Transfermarkt records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less.\n\nIf you maintain or update roundups of the best daily browser games, Wordle alternatives, or sports trivia puzzles, Playmaker is a strong fit for football fans:\n- 12 distinct daily modes resetting at 00:00 UTC with a 7-day playable archive and local streaks\n- Top Transfers (record signing leaderboard): https://playmaker.best/games/top_transfers.html?utm_source=tom_s_guide&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Passport FC (progressive nationality stamps): https://playmaker.best/games/passport_fc.html?utm_source=tom_s_guide&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=tom_s_guide&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n\nYou can test the full 12-game arcade directly here: https://playmaker.best/?utm_source=tom_s_guide&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you consider including Playmaker in your next daily games or sports trivia roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=tom_s_guide&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with \"unsubscribe\" and we will remove you immediately.",
  },
  {
    company: 'PC Gamer',
    category: 'Daily Trivia & Wordle Blog',
    email: 'letters@pcgamer.com',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://www.pcgamer.com',
    subject: 'Listing Idea for PC Gamer: Free Daily Football Wordle & Trivia Arcade (12 Modes)',
    body: 'Hi PC Gamer Editorial Team,\n\nPC Gamer\'s browser-game and daily-puzzle roundups highlight clever web games that players can jump into in seconds.\n\nWe built Playmaker (https://playmaker.best/?utm_source=pc_gamer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free, no-signup browser arcade of 12 daily football trivia and Wordle-style deduction games backed by verified Transfermarkt records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nIf you maintain or update roundups of the best daily browser games, Wordle alternatives, or sports trivia puzzles, Playmaker is a strong fit for football fans:\n- 12 distinct daily modes resetting at 00:00 UTC with a 7-day playable archive and local streaks\n- Top Transfers (record signing leaderboard): https://playmaker.best/games/top_transfers.html?utm_source=pc_gamer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Passport FC (progressive nationality stamps): https://playmaker.best/games/passport_fc.html?utm_source=pc_gamer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=pc_gamer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n\nYou can test the full 12-game arcade directly here: https://playmaker.best/?utm_source=pc_gamer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you consider including Playmaker in your next daily games or sports trivia roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=pc_gamer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Lifehacker',
    category: 'Daily Trivia & Wordle Blog',
    email: 'tips@lifehacker.com',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://lifehacker.com',
    subject: 'Listing Idea for Lifehacker: Free Daily Football Wordle & Trivia Arcade (12 Modes)',
    body: 'Hi Lifehacker Editorial Team,\n\nLifehacker\'s readers love quick, free daily brain-teasers and Wordle alternatives they can play during a coffee break.\n\nWe built Playmaker (https://playmaker.best/?utm_source=lifehacker&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free, no-signup browser arcade of 12 daily football trivia and Wordle-style deduction games backed by verified Transfermarkt records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nIf you maintain or update roundups of the best daily browser games, Wordle alternatives, or sports trivia puzzles, Playmaker is a strong fit for football fans:\n- 12 distinct daily modes resetting at 00:00 UTC with a 7-day playable archive and local streaks\n- Top Transfers (record signing leaderboard): https://playmaker.best/games/top_transfers.html?utm_source=lifehacker&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Passport FC (progressive nationality stamps): https://playmaker.best/games/passport_fc.html?utm_source=lifehacker&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=lifehacker&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n\nYou can test the full 12-game arcade directly here: https://playmaker.best/?utm_source=lifehacker&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you consider including Playmaker in your next daily games or sports trivia roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=lifehacker&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Word.Tips',
    category: 'Daily Trivia & Wordle Blog',
    email: 'hello@word.tips',
    fallbackChannel: 'Web / Twitter',
    fallbackUrl: 'https://word.tips',
    subject: 'Listing Idea for Word.Tips: Free Daily Football Wordle & Trivia Arcade (12 Modes)',
    body: 'Hi Word.Tips Editorial Team,\n\nWord.Tips is a leading directory for daily word, logic, and themed Wordle-style games across the web.\n\nWe built Playmaker (https://playmaker.best/?utm_source=word_tips&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free, no-signup browser arcade of 12 daily football trivia and Wordle-style deduction games backed by verified Transfermarkt records: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nIf you maintain or update roundups of the best daily browser games, Wordle alternatives, or sports trivia puzzles, Playmaker is a strong fit for football fans:\n- 12 distinct daily modes resetting at 00:00 UTC with a 7-day playable archive and local streaks\n- Top Transfers (record signing leaderboard): https://playmaker.best/games/top_transfers.html?utm_source=word_tips&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Passport FC (progressive nationality stamps): https://playmaker.best/games/passport_fc.html?utm_source=word_tips&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=word_tips&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n\nYou can test the full 12-game arcade directly here: https://playmaker.best/?utm_source=word_tips&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you consider including Playmaker in your next daily games or sports trivia roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=word_tips&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'WordleGame.org',
    category: 'Daily Game & Wordle Directory',
    email: 'hello@wordlegame.org',
    fallbackChannel: 'Web Directory',
    fallbackUrl: 'https://wordlegame.org',
    subject: 'Daily Football Trivia Arcade to Feature on WordleGame.org (12 Free Modes)',
    body: 'Hi WordleGame.org Team,\n\nWordleGame.org is a favorite destination for players looking for smart daily browser puzzles beyond classic Wordle.\n\nWe built Playmaker (https://playmaker.best/?utm_source=wordlegame_org&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nDaily puzzle fans love discovering fresh, fast-loading football trivia games that require zero signup and reset automatically every day at 00:00 UTC:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=wordlegame_org&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Player Chain (daily career ladder): https://playmaker.best/games/player_chain.html?utm_source=wordlegame_org&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Club Connect (mystery club from 5 signings): https://playmaker.best/games/club_connect.html?utm_source=wordlegame_org&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 games are free, mobile-friendly, and generate spoiler-free share grids. You can test them live here: https://playmaker.best/?utm_source=wordlegame_org&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to listing or featuring Playmaker in your daily games directory or upcoming roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=wordlegame_org&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Poki',
    category: 'Daily Game & Browser Directory',
    email: 'hello@poki.com',
    fallbackChannel: 'Web Platform',
    fallbackUrl: 'https://poki.com',
    subject: '12 Daily Football Trivia Games for Poki Sports & Puzzle Players',
    body: 'Hi Poki Team,\n\nPoki connects millions of browser gamers every day with fast, zero-friction games.\n\nWe built Playmaker (https://playmaker.best/?utm_source=poki&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nDaily puzzle fans love discovering fresh, fast-loading football trivia games that require zero signup and reset automatically every day at 00:00 UTC:\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=poki&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- More or Less (daily football stat showdown): https://playmaker.best/games/more_or_less.html?utm_source=poki&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Lin\'em Up (daily starting XI recall): https://playmaker.best/games/linem_up.html?utm_source=poki&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 games are free, mobile-friendly, and generate spoiler-free share grids. You can test them live here: https://playmaker.best/?utm_source=poki&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to listing or featuring Playmaker in your daily games directory or upcoming roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=poki&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Gamedle',
    category: 'Daily Game & Trivia Directory',
    email: 'gamedleok@gmail.com',
    fallbackChannel: 'Web Directory',
    fallbackUrl: 'https://www.gamedle.wtf/',
    subject: 'Cross-Promo Idea: 12 Daily Football Trivia Puzzles for Gamedle Fans',
    body: 'Hi Gamedle Team,\n\nGamedle has built an awesome daily guessing habit for players who love fast trivia challenges.\n\nWe built Playmaker (https://playmaker.best/?utm_source=gamedle&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nDaily puzzle fans love discovering fresh, fast-loading football trivia games that require zero signup and reset automatically every day at 00:00 UTC:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=gamedle&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Passport FC (club nationality stamps): https://playmaker.best/games/passport_fc.html?utm_source=gamedle&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Played With (teammate deduction): https://playmaker.best/games/played_with.html?utm_source=gamedle&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 games are free, mobile-friendly, and generate spoiler-free share grids. You can test them live here: https://playmaker.best/?utm_source=gamedle&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to listing or featuring Playmaker in your daily games directory or upcoming roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=gamedle&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'TriviaQuestions4U',
    category: 'Daily Trivia Directory',
    email: 'info@triviaquestions4u.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://triviaquestions4u.com/contact-us/',
    subject: 'Free Daily Football Trivia Arcade to Feature on TriviaQuestions4U',
    body: 'Hi TriviaQuestions4U Team,\n\nTriviaQuestions4U is a great hub for quiz fans looking for fresh sports and trivia challenges.\n\nWe built Playmaker (https://playmaker.best/?utm_source=triviaquestions4u&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nDaily puzzle fans love discovering fresh, fast-loading football trivia games that require zero signup and reset automatically every day at 00:00 UTC:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=triviaquestions4u&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Top Scorers: https://playmaker.best/games/top_scorers.html?utm_source=triviaquestions4u&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- This & That (football overlap trivia): https://playmaker.best/games/this_and_that.html?utm_source=triviaquestions4u&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 games are free, mobile-friendly, and generate spoiler-free share grids. You can test them live here: https://playmaker.best/?utm_source=triviaquestions4u&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to listing or featuring Playmaker in your daily games directory or upcoming roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=triviaquestions4u&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'SpeedQuizzing',
    category: 'Trivia & Quiz Platform',
    email: 'info@speedquizzing.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.speedquizzing.com/contact/',
    subject: 'Daily Football Trivia Links for SpeedQuizzing Hosts & Sports Quiz Fans',
    body: 'Hi SpeedQuizzing Team,\n\nSpeedQuizzing brings fast-paced live trivia energy to sports fans and quiz nights across the UK.\n\nWe built Playmaker (https://playmaker.best/?utm_source=speedquizzing&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nDaily puzzle fans love discovering fresh, fast-loading football trivia games that require zero signup and reset automatically every day at 00:00 UTC:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=speedquizzing&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Anyone But: https://playmaker.best/games/anyone_but.html?utm_source=speedquizzing&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Teammates: https://playmaker.best/games/teammates.html?utm_source=speedquizzing&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 games are free, mobile-friendly, and generate spoiler-free share grids. You can test them live here: https://playmaker.best/?utm_source=speedquizzing&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to listing or featuring Playmaker in your daily games directory or upcoming roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=speedquizzing&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Gamezebo',
    category: 'Daily Games & Puzzle Media',
    email: 'advertising@gamezebo.com',
    fallbackChannel: 'Web / Advertise',
    fallbackUrl: 'https://www.gamezebo.com/advertise/',
    subject: 'Daily Football Wordle-Style Arcade to Feature on Gamezebo',
    body: 'Hi Gamezebo Editorial Team,\n\nGamezebo\'s daily puzzle guides and mobile game roundups help thousands of players discover new daily habits.\n\nWe built Playmaker (https://playmaker.best/?utm_source=gamezebo&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nDaily puzzle fans love discovering fresh, fast-loading football trivia games that require zero signup and reset automatically every day at 00:00 UTC:\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=gamezebo&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Player Chain: https://playmaker.best/games/player_chain.html?utm_source=gamezebo&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- More or Less: https://playmaker.best/games/more_or_less.html?utm_source=gamezebo&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 games are free, mobile-friendly, and generate spoiler-free share grids. You can test them live here: https://playmaker.best/?utm_source=gamezebo&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to listing or featuring Playmaker in your daily games directory or upcoming roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=gamezebo&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Eurogamer',
    category: 'Daily Games & Puzzle Media',
    email: 'contact@eurogamer.net',
    fallbackChannel: 'Web / About',
    fallbackUrl: 'https://www.eurogamer.net/about-us',
    subject: 'Daily Football Trivia Arcade for Eurogamer Daily Puzzle Readers',
    body: "Hi Eurogamer Editorial Team,\n\nEurogamer's daily puzzle coverage and UK football audience make a natural crossover for quick browser trivia.\n\nWe built Playmaker (https://playmaker.best/?utm_source=eurogamer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less.\n\nDaily puzzle fans love discovering fresh, fast-loading football trivia games that require zero signup and reset automatically every day at 00:00 UTC:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=eurogamer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Lin'em Up (daily starting XI recall): https://playmaker.best/games/linem_up.html?utm_source=eurogamer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Top Transfers: https://playmaker.best/games/top_transfers.html?utm_source=eurogamer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 games are free, mobile-friendly, and generate spoiler-free share grids. You can test them live here: https://playmaker.best/?utm_source=eurogamer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to listing or featuring Playmaker in your daily games directory or upcoming roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=eurogamer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with \"unsubscribe\" and we will remove you immediately.",
  },
  {
    company: 'VG247',
    category: 'Daily Games & Puzzle Media',
    email: 'contact@vg247.com',
    fallbackChannel: 'Web / About',
    fallbackUrl: 'https://www.vg247.com/about-us',
    subject: 'Daily Football Trivia Games to Feature in VG247 Puzzle Roundups',
    body: 'Hi VG247 Editorial Team,\n\nVG247\'s daily Wordle and Connections guides bring in readers who love quick morning browser challenges.\n\nWe built Playmaker (https://playmaker.best/?utm_source=vg247&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nDaily puzzle fans love discovering fresh, fast-loading football trivia games that require zero signup and reset automatically every day at 00:00 UTC:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=vg247&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Club Connect: https://playmaker.best/games/club_connect.html?utm_source=vg247&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination: https://playmaker.best/games/transfer_destination.html?utm_source=vg247&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 games are free, mobile-friendly, and generate spoiler-free share grids. You can test them live here: https://playmaker.best/?utm_source=vg247&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to listing or featuring Playmaker in your daily games directory or upcoming roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=vg247&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'SPORF',
    category: 'TikTok & YouTube Shorts Creator',
    email: 'contact@shoutloud.com',
    fallbackChannel: 'Web / Social',
    fallbackUrl: 'https://www.sporf.com/',
    subject: 'Short-Form "Beat My Score" Football Trivia Hook for SPORF TikTok & Shorts',
    body: 'Hi SPORF Team,\n\nSPORF\'s viral football clips and debates across TikTok, Instagram Reels, and YouTube Shorts keep millions of fans commenting daily.\n\nWe built Playmaker (https://playmaker.best/?utm_source=sporf&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nEach puzzle takes under 2 minutes and generates a spoiler-free share grid—making it an easy "Beat My Score" hook for TikTok clips, YouTube Shorts, pinned comments, or social threads:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=sporf&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- More or Less (daily stat showdown): https://playmaker.best/games/more_or_less.html?utm_source=sporf&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Player Chain (daily career ladder): https://playmaker.best/games/player_chain.html?utm_source=sporf&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nThere is zero login friction for your audience, and fresh boards drop automatically at 00:00 UTC. Preview all 12 live modes here: https://playmaker.best/?utm_source=sporf&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you like to test a quick daily challenge clip or pinned link with your audience?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=sporf&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'JOE.co.uk (FootballJOE)',
    category: 'TikTok & YouTube Shorts Creator',
    email: 'partnerships@joe.co.uk',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.joe.co.uk/contact',
    subject: '2-Minute Daily Football Quiz Segment for FootballJOE Shorts & TikTok',
    body: 'Hi FootballJOE Partnerships Team,\n\nFootballJOE\'s quizzes and short-form video debates are some of the most shareable football content in the UK.\n\nWe built Playmaker (https://playmaker.best/?utm_source=joe_co_uk_footballjoe&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nEach puzzle takes under 2 minutes and generates a spoiler-free share grid—making it an easy "Beat My Score" hook for TikTok clips, YouTube Shorts, pinned comments, or social threads:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=joe_co_uk_footballjoe&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Played With (teammate deduction): https://playmaker.best/games/played_with.html?utm_source=joe_co_uk_footballjoe&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Lin\'em Up (daily starting XI recall): https://playmaker.best/games/linem_up.html?utm_source=joe_co_uk_footballjoe&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nThere is zero login friction for your audience, and fresh boards drop automatically at 00:00 UTC. Preview all 12 live modes here: https://playmaker.best/?utm_source=joe_co_uk_footballjoe&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you like to test a quick daily challenge clip or pinned link with your audience?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=joe_co_uk_footballjoe&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Sidemen',
    category: 'TikTok & YouTube Shorts Creator',
    email: 'enquiries@sidemen-ent.com',
    fallbackChannel: 'Web / Enquiries',
    fallbackUrl: 'https://www.sidemen.com/',
    subject: 'Fast "Beat My Score" Football Trivia Challenge for Sidemen Shorts & Reacts',
    body: 'Hi Sidemen Team,\n\nFrom charity matches to football trivia debates, your audience loves quick competitive football challenges.\n\nWe built Playmaker (https://playmaker.best/?utm_source=sidemen&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nEach puzzle takes under 2 minutes and generates a spoiler-free share grid—making it an easy "Beat My Score" hook for TikTok clips, YouTube Shorts, pinned comments, or social threads:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=sidemen&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Anyone But: https://playmaker.best/games/anyone_but.html?utm_source=sidemen&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Top Scorers: https://playmaker.best/games/top_scorers.html?utm_source=sidemen&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nThere is zero login friction for your audience, and fresh boards drop automatically at 00:00 UTC. Preview all 12 live modes here: https://playmaker.best/?utm_source=sidemen&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you like to test a quick daily challenge clip or pinned link with your audience?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=sidemen&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'BenchWarmers',
    category: 'TikTok & YouTube Shorts Creator',
    email: 'advertising@fanatix.com',
    fallbackChannel: 'Web / Advertise',
    fallbackUrl: 'https://www.benchwarmers.ie/advertise-with-us/',
    subject: 'Daily Football Trivia Challenge Hook for BenchWarmers Social & Shorts',
    body: 'Hi BenchWarmers Team,\n\nBenchWarmers drives huge engagement with fast football clips, banter, and matchday debates.\n\nWe built Playmaker (https://playmaker.best/?utm_source=benchwarmers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nEach puzzle takes under 2 minutes and generates a spoiler-free share grid—making it an easy "Beat My Score" hook for TikTok clips, YouTube Shorts, pinned comments, or social threads:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=benchwarmers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Teammates: https://playmaker.best/games/teammates.html?utm_source=benchwarmers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Club Connect: https://playmaker.best/games/club_connect.html?utm_source=benchwarmers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nThere is zero login friction for your audience, and fresh boards drop automatically at 00:00 UTC. Preview all 12 live modes here: https://playmaker.best/?utm_source=benchwarmers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you like to test a quick daily challenge clip or pinned link with your audience?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=benchwarmers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Fan Banter',
    category: 'TikTok & YouTube Shorts Creator',
    email: 'info@fanbanter.co.uk',
    fallbackChannel: 'Web / About',
    fallbackUrl: 'https://fanbanter.co.uk/about-us/',
    subject: 'Daily "Beat My Score" Football Trivia Links for Fan Banter Followers',
    body: 'Hi Fan Banter Team,\n\nFan Banter\'s UK football community thrives on viral clips, EFL/Premier League nostalgia, and daily fan debate.\n\nWe built Playmaker (https://playmaker.best/?utm_source=fan_banter&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nEach puzzle takes under 2 minutes and generates a spoiler-free share grid—making it an easy "Beat My Score" hook for TikTok clips, YouTube Shorts, pinned comments, or social threads:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=fan_banter&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Transfer Destination: https://playmaker.best/games/transfer_destination.html?utm_source=fan_banter&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Passport FC: https://playmaker.best/games/passport_fc.html?utm_source=fan_banter&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nThere is zero login friction for your audience, and fresh boards drop automatically at 00:00 UTC. Preview all 12 live modes here: https://playmaker.best/?utm_source=fan_banter&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you like to test a quick daily challenge clip or pinned link with your audience?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=fan_banter&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Planet Football',
    category: 'Digital Football Media (UK)',
    email: 'contact@planetfootball.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.planetfootball.com/contact',
    subject: 'Ready-to-Link Daily Football Quizzes for Planet Football Readers',
    body: "Hi Planet Football Editorial Team,\n\nPlanet Football's nostalgia pieces and football quizzes are a daily ritual for fans who love testing their memory.\n\nWe built Playmaker (https://playmaker.best/?utm_source=planet_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can link readers directly to live daily puzzles between matchdays:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=planet_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Lin'em Up (daily starting XI recall): https://playmaker.best/games/linem_up.html?utm_source=planet_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Played With: https://playmaker.best/games/played_with.html?utm_source=planet_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 modes refresh automatically every day at 00:00 UTC with no signup required. You can try them live here: https://playmaker.best/?utm_source=planet_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=planet_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with \"unsubscribe\" and we will remove you immediately.",
  },
  {
    company: 'TEAMtalk',
    category: 'Digital Football Media (UK)',
    email: 'editor@teamtalk.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.teamtalk.com/contact-us',
    subject: 'Daily Transfer & Football Trivia Links for TEAMtalk Readers',
    body: 'Hi TEAMtalk Editorial Team,\n\nTEAMtalk\'s transfer coverage attracts fans who track every move, fee, and club history across Europe.\n\nWe built Playmaker (https://playmaker.best/?utm_source=teamtalk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can link readers directly to live daily puzzles between matchdays:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=teamtalk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Top Transfers: https://playmaker.best/games/top_transfers.html?utm_source=teamtalk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination: https://playmaker.best/games/transfer_destination.html?utm_source=teamtalk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 modes refresh automatically every day at 00:00 UTC with no signup required. You can try them live here: https://playmaker.best/?utm_source=teamtalk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=teamtalk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'GOAL (Footballco)',
    category: 'Digital Football Media (Global)',
    email: 'sales@footballco.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.goal.com/en-us/contact',
    subject: '12 Daily Football Trivia Puzzles Ready to Link for GOAL Readers',
    body: 'Hi GOAL Partnerships Team,\n\nGOAL reaches one of the largest global football audiences, and daily trivia is a proven habit builder between matchdays.\n\nWe built Playmaker (https://playmaker.best/?utm_source=goal_footballco&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can link readers directly to live daily puzzles between matchdays:\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=goal_footballco&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Top Scorers: https://playmaker.best/games/top_scorers.html?utm_source=goal_footballco&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- More or Less: https://playmaker.best/games/more_or_less.html?utm_source=goal_footballco&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 modes refresh automatically every day at 00:00 UTC with no signup required. You can try them live here: https://playmaker.best/?utm_source=goal_footballco&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=goal_footballco&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Breaking The Lines',
    category: 'Digital Football Media (Global)',
    email: 'hello@breakingthelines.com',
    fallbackChannel: 'Web / Social',
    fallbackUrl: 'https://breakingthelines.com',
    subject: 'Daily Football Knowledge Puzzles for Breaking The Lines Readers',
    body: 'Hi Breaking The Lines Team,\n\nBreaking The Lines delivers some of the sharpest tactical and scouting articles for hardcore football readers.\n\nWe built Playmaker (https://playmaker.best/?utm_source=breaking_the_lines&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can link readers directly to live daily puzzles between matchdays:\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=breaking_the_lines&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Passport FC: https://playmaker.best/games/passport_fc.html?utm_source=breaking_the_lines&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Player Chain: https://playmaker.best/games/player_chain.html?utm_source=breaking_the_lines&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 modes refresh automatically every day at 00:00 UTC with no signup required. You can try them live here: https://playmaker.best/?utm_source=breaking_the_lines&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=breaking_the_lines&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Get German Football News',
    category: 'Digital Football Media (Europe)',
    email: 'team@getgermanfootballnews.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.getfootballnewsgermany.com/contact-us/',
    subject: 'Daily Football Trivia Challenge Links for Get German Football News',
    body: 'Hi Get German Football News Team,\n\nYour daily Bundesliga coverage attracts deeply knowledgeable European football fans.\n\nWe built Playmaker (https://playmaker.best/?utm_source=get_german_football_news&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can link readers directly to live daily puzzles between matchdays:\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=get_german_football_news&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Club Connect: https://playmaker.best/games/club_connect.html?utm_source=get_german_football_news&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination: https://playmaker.best/games/transfer_destination.html?utm_source=get_german_football_news&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 modes refresh automatically every day at 00:00 UTC with no signup required. You can try them live here: https://playmaker.best/?utm_source=get_german_football_news&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=get_german_football_news&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Get Italian Football News',
    category: 'Digital Football Media (Europe)',
    email: 'team@getitalianfootballnews.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.getfootballnewsitaly.com/contact-us/',
    subject: 'Serie A Daily Football Trivia Links for Get Italian Football News',
    body: 'Hi Get Italian Football News Team,\n\nYour Serie A reporting connects with fans who love Italian football history, iconic squads, and transfer sagas.\n\nWe built Playmaker (https://playmaker.best/?utm_source=get_italian_football_news&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can link readers directly to live daily puzzles between matchdays:\n- Serie A Daily Hub: https://playmaker.best/leagues/serie-a/?utm_source=get_italian_football_news&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Played With: https://playmaker.best/games/played_with.html?utm_source=get_italian_football_news&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Lin\'em Up: https://playmaker.best/games/linem_up.html?utm_source=get_italian_football_news&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 modes refresh automatically every day at 00:00 UTC with no signup required. You can try them live here: https://playmaker.best/?utm_source=get_italian_football_news&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=get_italian_football_news&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Soccer America',
    category: 'Digital Football Media (US)',
    email: 'info@socceramerica.com',
    fallbackChannel: 'Web / Advertise',
    fallbackUrl: 'https://www.socceramerica.com/advertise/',
    subject: 'Daily World Cup & Global Football Trivia Links for Soccer America',
    body: 'Hi Soccer America Team,\n\nSoccer America has been a trusted voice for US soccer readers and newsletters for decades.\n\nWe built Playmaker (https://playmaker.best/?utm_source=soccer_america&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can link readers directly to live daily puzzles between matchdays:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=soccer_america&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Passport FC: https://playmaker.best/games/passport_fc.html?utm_source=soccer_america&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Top Scorers: https://playmaker.best/games/top_scorers.html?utm_source=soccer_america&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 modes refresh automatically every day at 00:00 UTC with no signup required. You can try them live here: https://playmaker.best/?utm_source=soccer_america&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=soccer_america&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'SoccerBible',
    category: 'Digital Football Media (Culture)',
    email: 'u2us@soccerbible.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.soccerbible.com/contact/',
    subject: 'Daily Football Culture & History Puzzles for SoccerBible Readers',
    body: 'Hi SoccerBible Team,\n\nSoccerBible celebrates football culture, iconic kits, and the unforgettable players behind the game.\n\nWe built Playmaker (https://playmaker.best/?utm_source=soccerbible&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can link readers directly to live daily puzzles between matchdays:\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=soccerbible&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Lin\'em Up: https://playmaker.best/games/linem_up.html?utm_source=soccerbible&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- This & That: https://playmaker.best/games/this_and_that.html?utm_source=soccerbible&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 modes refresh automatically every day at 00:00 UTC with no signup required. You can try them live here: https://playmaker.best/?utm_source=soccerbible&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=soccerbible&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Football Transfer Tavern',
    category: 'Digital Football Media (UK)',
    email: 'editorial@footballtransfertavern.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.footballtransfertavern.com/contact/',
    subject: 'Daily Transfer Trivia Links for Football Transfer Tavern Readers',
    body: 'Hi Football Transfer Tavern Editorial Team,\n\nYour transfer news and club coverage draw fans who live for transfer history and club debates.\n\nWe built Playmaker (https://playmaker.best/?utm_source=football_transfer_tavern&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work today, your editorial, newsletter, or social team can link readers directly to live daily puzzles between matchdays:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=football_transfer_tavern&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Top Transfers: https://playmaker.best/games/top_transfers.html?utm_source=football_transfer_tavern&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination: https://playmaker.best/games/transfer_destination.html?utm_source=football_transfer_tavern&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nAll 12 modes refresh automatically every day at 00:00 UTC with no signup required. You can try them live here: https://playmaker.best/?utm_source=football_transfer_tavern&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=football_transfer_tavern&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Football Writer (Substack)',
    category: 'Substack / Newsletter Creator',
    email: 'mpromptu@gmail.com',
    fallbackChannel: 'Substack',
    fallbackUrl: 'https://thefootballwriter.substack.com/about',
    subject: 'Daily Football Trivia Sign-Off Link for The Football Writer Substack',
    body: 'Hi Team at The Football Writer,\n\nYour Substack essays on football history and the modern game are a great fit for readers who enjoy daily football trivia.\n\nWe built Playmaker (https://playmaker.best/?utm_source=the_football_writer_substack&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nAdding a ready-to-play daily football challenge link to your newsletter sign-off or weekend edition takes zero setup and drives instant reader replies:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=the_football_writer_substack&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Player Chain: https://playmaker.best/games/player_chain.html?utm_source=the_football_writer_substack&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Played With: https://playmaker.best/games/played_with.html?utm_source=the_football_writer_substack&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids. Preview all 12 live modes here: https://playmaker.best/?utm_source=the_football_writer_substack&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to featuring a daily challenge link in an upcoming newsletter issue?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=the_football_writer_substack&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Set Pieces',
    category: 'Newsletter / Culture Creator',
    email: 'hello@thesetpieces.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://thesetpieces.com/contact-us/',
    subject: 'Daily Football Challenge Link for The Set Pieces Readers & Newsletter',
    body: 'Hi The Set Pieces Team,\n\nThe Set Pieces has always stood out for smart, witty football writing and nostalgic features.\n\nWe built Playmaker (https://playmaker.best/?utm_source=the_set_pieces&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nAdding a ready-to-play daily football challenge link to your newsletter sign-off or weekend edition takes zero setup and drives instant reader replies:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=the_set_pieces&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Lin\'em Up: https://playmaker.best/games/linem_up.html?utm_source=the_set_pieces&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Club Connect: https://playmaker.best/games/club_connect.html?utm_source=the_set_pieces&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids. Preview all 12 live modes here: https://playmaker.best/?utm_source=the_set_pieces&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to featuring a daily challenge link in an upcoming newsletter issue?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=the_set_pieces&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Front Office Sports',
    category: 'Sports Newsletter & Media',
    email: 'editors@frontofficesports.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://frontofficesports.com/contact-us/',
    subject: 'Daily Global Football Trivia Arcade for Front Office Sports Readers',
    body: 'Hi Front Office Sports Editorial Team,\n\nFront Office Sports reaches millions of sports-business and global football newsletter readers every morning.\n\nWe built Playmaker (https://playmaker.best/?utm_source=front_office_sports&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nAdding a ready-to-play daily football challenge link to your newsletter sign-off or weekend edition takes zero setup and drives instant reader replies:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=front_office_sports&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- More or Less: https://playmaker.best/games/more_or_less.html?utm_source=front_office_sports&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Top Transfers: https://playmaker.best/games/top_transfers.html?utm_source=front_office_sports&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids. Preview all 12 live modes here: https://playmaker.best/?utm_source=front_office_sports&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to featuring a daily challenge link in an upcoming newsletter issue?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=front_office_sports&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The FPL Wire',
    category: 'Fantasy Premier League',
    email: 'hello@fplwire.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.fplwire.com/contact/',
    subject: 'Mid-Week FPL & Football Trivia Challenge Links for The FPL Wire',
    body: 'Hi The FPL Wire Team,\n\nThe FPL Wire is essential listening and reading for FPL managers who obsess over Premier League stats and lineups.\n\nWe built Playmaker (https://playmaker.best/?utm_source=the_fpl_wire&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nAdding a ready-to-play daily football challenge link to your newsletter sign-off or weekend edition takes zero setup and drives instant reader replies:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=the_fpl_wire&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Lin\'em Up: https://playmaker.best/games/linem_up.html?utm_source=the_fpl_wire&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- More or Less: https://playmaker.best/games/more_or_less.html?utm_source=the_fpl_wire&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids. Preview all 12 live modes here: https://playmaker.best/?utm_source=the_fpl_wire&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to featuring a daily challenge link in an upcoming newsletter issue?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=the_fpl_wire&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'PlayFootball.Games',
    category: 'Football Trivia & Daily Football Game Directory',
    email: 'dan@playfootball.games',
    fallbackChannel: 'Web Official',
    fallbackUrl: 'https://playfootball.games/',
    subject: 'Listing & Cross-Link Idea: Playmaker (12 Daily Football Trivia Games)',
    body: 'Hi PlayFootball.Games Team,\n\nPlayFootball.Games has built one of the best daily football puzzle hubs on the web, from Missing 11 to daily grids.\n\nWe built Playmaker (https://playmaker.best/?utm_source=playfootball_games&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nSince your visitors come specifically looking for fresh daily football puzzles, we would love to be considered for a directory listing or cross-link alongside your daily games:\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=playfootball_games&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Passport FC: https://playmaker.best/games/passport_fc.html?utm_source=playfootball_games&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Lin\'em Up: https://playmaker.best/games/linem_up.html?utm_source=playfootball_games&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=playfootball_games&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to including Playmaker in your daily football games directory or swapping a featured link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=playfootball_games&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'FootballTrivia.co.uk',
    category: 'Football Trivia & Daily Football Game Directory',
    email: 'info@footballtrivia.co.uk',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.footballtrivia.co.uk/contact/',
    subject: '12 Free Daily Football Trivia Games to Feature on FootballTrivia.co.uk',
    body: 'Hi FootballTrivia.co.uk Team,\n\nFootballTrivia.co.uk is a dedicated destination for fans who love testing their football memory across eras and competitions.\n\nWe built Playmaker (https://playmaker.best/?utm_source=footballtrivia_co_uk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWe thought your quiz-loving audience would enjoy ready-to-play daily football challenges that refresh automatically every morning:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=footballtrivia_co_uk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Player Chain: https://playmaker.best/games/player_chain.html?utm_source=footballtrivia_co_uk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Club Connect: https://playmaker.best/games/club_connect.html?utm_source=footballtrivia_co_uk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=footballtrivia_co_uk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to featuring Playmaker in your football trivia links or daily quiz roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=footballtrivia_co_uk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Away Day Football Trivia',
    category: 'Football Trivia & Quiz Podcast',
    email: 'awaydayfootballtrivia@gmail.com',
    fallbackChannel: 'Spotify Podcast',
    fallbackUrl: 'https://open.spotify.com/show/2lHqwh8wiogErC4wVunvK0',
    subject: '2-Minute Daily Quiz Segment Idea for Away Day Football Trivia',
    body: 'Hi Away Day Football Trivia Team,\n\nAway Day Football Trivia nails the exact pub-quiz football energy that hardcore trivia fans love on matchdays and commutes.\n\nWe built Playmaker (https://playmaker.best/?utm_source=away_day_football_trivia&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nIt works great as a fast 2-minute bonus round on air or in show notes where listeners try to beat the hosts\' daily score:\n- Premier League Daily Hub: https://playmaker.best/leagues/premier-league/?utm_source=away_day_football_trivia&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Played With: https://playmaker.best/games/played_with.html?utm_source=away_day_football_trivia&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Anyone But: https://playmaker.best/games/anyone_but.html?utm_source=away_day_football_trivia&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=away_day_football_trivia&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you like to test a quick daily Playmaker board on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=away_day_football_trivia&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Armchair Football Quiz',
    category: 'Football Trivia & Quiz Podcast',
    email: 'thearmchairfootballquiz@gmail.com',
    fallbackChannel: 'SoundCloud Podcast',
    fallbackUrl: 'https://soundcloud.com/armchair-football-quiz',
    subject: 'Daily Football Quiz Boards for Armchair Football Quiz Listeners',
    body: 'Hi Armchair Football Quiz Team,\n\nArmchair Football Quiz brings together listeners who genuinely love deep-cut football trivia and career recall.\n\nWe built Playmaker (https://playmaker.best/?utm_source=armchair_football_quiz&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nBetween episodes, you can drop a ready-to-play daily challenge link in your show notes or social feeds so listeners can compare scores:\n- Champions League Daily Hub: https://playmaker.best/leagues/champions-league/?utm_source=armchair_football_quiz&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Top Scorers: https://playmaker.best/games/top_scorers.html?utm_source=armchair_football_quiz&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Teammates: https://playmaker.best/games/teammates.html?utm_source=armchair_football_quiz&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=armchair_football_quiz&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to trying a 2-minute Playmaker challenge in an upcoming quiz episode?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=armchair_football_quiz&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'World Class Football Quiz',
    category: 'Football Trivia & Quiz Podcast',
    email: 'info@robdaly.co.uk',
    fallbackChannel: 'SoundCloud Podcast',
    fallbackUrl: 'https://soundcloud.com/user-217862201',
    subject: 'Daily Football Trivia Segment Idea for World Class Football Quiz',
    body: 'Hi World Class Football Quiz Team,\n\nWorld Class Football Quiz pairs sharp football journalism with the exact kind of international trivia fans play every day.\n\nWe built Playmaker (https://playmaker.best/?utm_source=world_class_football_quiz&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nIt makes an easy 2-minute warm-up or tie-breaker round on air, with a direct link for listeners to beat the panel:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=world_class_football_quiz&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Passport FC: https://playmaker.best/games/passport_fc.html?utm_source=world_class_football_quiz&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination: https://playmaker.best/games/transfer_destination.html?utm_source=world_class_football_quiz&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=world_class_football_quiz&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be interested in trying a quick daily Playmaker round on an upcoming show?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=world_class_football_quiz&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'World Soccer Talk',
    category: 'Digital Football Media (US / North America)',
    email: 'contactweb@worldsoccertalk.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://worldsoccertalk.com/contact-epl-talk/',
    subject: 'World Cup 2026 & Daily Soccer Trivia Links for World Soccer Talk Readers',
    body: 'Hi World Soccer Talk Team,\n\nWorld Soccer Talk is a daily staple for US and North American soccer fans tracking Premier League, MLS, and World Cup 2026 coverage.\n\nWe built Playmaker (https://playmaker.best/?utm_source=world_soccer_talk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nWith zero engineering work, your editorial and newsletter team can link directly to fresh daily soccer puzzles between matchdays:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=world_soccer_talk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Top Transfers: https://playmaker.best/games/top_transfers.html?utm_source=world_soccer_talk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- This & That: https://playmaker.best/games/this_and_that.html?utm_source=world_soccer_talk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=world_soccer_talk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to featuring a daily Playmaker challenge link in an upcoming newsletter or matchday post?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=world_soccer_talk&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'American Soccer Analysis',
    category: 'Soccer Analytics & Newsletter (US / MLS)',
    email: 'media@americansocceranalysis.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.americansocceranalysis.com/contact-us',
    subject: 'Data-Backed Daily Soccer Puzzles for American Soccer Analysis Readers',
    body: 'Hi American Soccer Analysis Team,\n\nAmerican Soccer Analysis attracts data-minded US soccer fans who appreciate verified stats and smart matchday debates.\n\nWe built Playmaker (https://playmaker.best/?utm_source=american_soccer_analysis&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nAs North America builds toward World Cup 2026, a ready-to-link daily trivia board is an easy engagement add-on for articles or newsletters:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=american_soccer_analysis&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- More or Less: https://playmaker.best/games/more_or_less.html?utm_source=american_soccer_analysis&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Top Scorers: https://playmaker.best/games/top_scorers.html?utm_source=american_soccer_analysis&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=american_soccer_analysis&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to sharing a daily Playmaker challenge link in an upcoming ASA column or newsletter?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=american_soccer_analysis&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Backheeled',
    category: 'US Soccer & MLS Newsletter (US / North America)',
    email: 'admin@backheeled.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.backheeled.com/contact/',
    subject: 'Ready-to-Link Daily Soccer Trivia for Backheeled Readers',
    body: 'Hi Backheeled Team,\n\nBackheeled has become a must-read independent hub for MLS, USMNT, USL, and North American soccer storytelling ahead of World Cup 2026.\n\nWe built Playmaker (https://playmaker.best/?utm_source=backheeled&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nDropping a ready-to-play daily football challenge link into your newsletter sign-off or weekend roundup takes zero setup and sparks reader replies:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=backheeled&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Player Chain: https://playmaker.best/games/player_chain.html?utm_source=backheeled&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Lin\'em Up: https://playmaker.best/games/linem_up.html?utm_source=backheeled&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=backheeled&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to featuring a daily Playmaker challenge link in a future Backheeled newsletter?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=backheeled&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'US Soccer Players',
    category: 'USMNT & US Soccer Media (US / North America)',
    email: 'editor@usnstpa.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://ussoccerplayers.com/contact-us',
    subject: 'Daily World Cup & Global Soccer Trivia Links for US Soccer Players',
    body: 'Hi US Soccer Players Editorial Team,\n\nUS Soccer Players reaches dedicated USMNT supporters and American soccer readers who follow the game year-round.\n\nWe built Playmaker (https://playmaker.best/?utm_source=us_soccer_players&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nAhead of World Cup 2026 in North America, your readers can jump straight into free daily football puzzles with zero registration:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=us_soccer_players&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Passport FC: https://playmaker.best/games/passport_fc.html?utm_source=us_soccer_players&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Club Connect: https://playmaker.best/games/club_connect.html?utm_source=us_soccer_players&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=us_soccer_players&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to linking a daily World Cup trivia challenge in an upcoming newsletter or morning roundup?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=us_soccer_players&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Total Soccer Show',
    category: 'US Soccer & World Cup 2026 Podcast (US)',
    email: 'contact@totalsoccershow.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.totalsoccershow.com/contact',
    subject: '2-Minute Daily Trivia Segment Idea for Total Soccer Show',
    body: 'Hi Total Soccer Show Team,\n\nTotal Soccer Show is one of the most trusted voices in US soccer, USMNT, MLS, and World Cup 2026 podcasting.\n\nWe built Playmaker (https://playmaker.best/?utm_source=total_soccer_show&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nPlaymaker works seamlessly as a quick 2-minute quiz sign-off on an episode, with a direct link in show notes so listeners can try to beat the hosts:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=total_soccer_show&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Played With: https://playmaker.best/games/played_with.html?utm_source=total_soccer_show&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Transfer Destination: https://playmaker.best/games/transfer_destination.html?utm_source=total_soccer_show&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=total_soccer_show&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be up for testing a quick daily Playmaker challenge in an upcoming episode or bonus segment?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=total_soccer_show&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'OneSoccer',
    category: 'Canadian Soccer Media & Broadcast (Canada / North America)',
    email: 'info@onesoccer.ca',
    fallbackChannel: 'Web Official',
    fallbackUrl: 'https://onesoccer.ca/',
    subject: 'Daily World Cup 2026 & Football Trivia Links for OneSoccer Fans',
    body: 'Hi OneSoccer Team,\n\nOneSoccer is the home of Canadian soccer coverage, bringing together CPL, CanMNT, and North American World Cup 2026 fans.\n\nWe built Playmaker (https://playmaker.best/?utm_source=onesoccer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nBetween broadcasts and matchdays, you can share ready-to-play daily football trivia links across your site, newsletter, or social channels with zero setup:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=onesoccer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Anyone But: https://playmaker.best/games/anyone_but.html?utm_source=onesoccer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Top Transfers: https://playmaker.best/games/top_transfers.html?utm_source=onesoccer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=onesoccer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to featuring a daily Playmaker trivia link for OneSoccer readers and viewers?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=onesoccer&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Sounder at Heart',
    category: 'MLS Fan Media & Newsletter (US)',
    email: 'partners@pnwsoccermedia.com',
    fallbackChannel: 'Web Official',
    fallbackUrl: 'https://www.sounderatheart.com/',
    subject: 'Daily Soccer Trivia Challenge Links for Sounder at Heart Readers',
    body: 'Hi Sounder at Heart Team,\n\nSounder at Heart has built one of the most loyal independent MLS supporter communities in North America.\n\nWe built Playmaker (https://playmaker.best/?utm_source=sounder_at_heart&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nAdding a ready-to-play daily football puzzle link to your newsletter or open threads gives readers a fun 2-minute ritual between matchdays:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=sounder_at_heart&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Teammates: https://playmaker.best/games/teammates.html?utm_source=sounder_at_heart&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- This & That: https://playmaker.best/games/this_and_that.html?utm_source=sounder_at_heart&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=sounder_at_heart&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to sharing a daily Playmaker link in an upcoming Sounder at Heart newsletter or community thread?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=sounder_at_heart&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Urban Pitch',
    category: 'US Soccer Culture & World Cup 2026 Media (US)',
    email: 'info@urbanpitch.com',
    fallbackChannel: 'Web Official',
    fallbackUrl: 'https://urbanpitch.com/',
    subject: 'Daily Football Trivia Arcade for Urban Pitch Readers & Social Channels',
    body: 'Hi Urban Pitch Team,\n\nUrban Pitch captures US soccer culture, kits, street football, and the buildup to World Cup 2026 with a distinct voice.\n\nWe built Playmaker (https://playmaker.best/?utm_source=urban_pitch&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nEach daily Playmaker board takes under 2 minutes and generates a spoiler-free share card tailored for newsletters and social debates:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=urban_pitch&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Passport FC: https://playmaker.best/games/passport_fc.html?utm_source=urban_pitch&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- More or Less: https://playmaker.best/games/more_or_less.html?utm_source=urban_pitch&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=urban_pitch&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould you be open to featuring Playmaker in an upcoming Urban Pitch roundup or social post?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=urban_pitch&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'MLSsoccer.com',
    category: 'Major League Soccer Official Media (US / North America)',
    email: 'brandalliances@mlssoccer.com',
    fallbackChannel: 'Web Partnerships',
    fallbackUrl: 'https://www.mlssoccer.com/about/advertise-or-partner-with-us',
    subject: 'Daily Global & World Cup 2026 Football Trivia Links for MLS Fans',
    body: 'Hi MLSsoccer.com Partnerships Team,\n\nMLSsoccer.com reaches millions of North American soccer fans across MLS, Leagues Cup, and the road to World Cup 2026.\n\nWe built Playmaker (https://playmaker.best/?utm_source=mlssoccer_com&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero), a free arcade of 12 daily football knowledge games powered by verified Transfermarkt career and match data: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin\'em Up, Teammates, and More or Less.\n\nPlaymaker offers ready-to-link daily football knowledge challenges that require zero integration and refresh automatically every day:\n- World Cup Daily Hub: https://playmaker.best/leagues/world-cup/?utm_source=mlssoccer_com&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub\n- Top Scorers: https://playmaker.best/games/top_scorers.html?utm_source=mlssoccer_com&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n- Club Connect: https://playmaker.best/games/club_connect.html?utm_source=mlssoccer_com&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\nEvery game resets automatically at 00:00 UTC with spoiler-free share grids and zero sign-up. Preview all 12 live modes here: https://playmaker.best/?utm_source=mlssoccer_com&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta\n\nWould your digital editorial or partnerships team be open to exploring a featured daily trivia link?\n\nBest regards,\n\nPlaymaker Team\nhttps://playmaker.best/?utm_source=mlssoccer_com&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=signature\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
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
    .addItem('5. 📬 Escanear respuestas y bajas (Opt-outs) desde Gmail', 'scanRepliesAndOptOuts')
    .addItem('6. 🔍 Detectar rebotados (Bounces) desde Gmail', 'detectAndMarkBounces')
    .addSeparator()
    .addItem("7. 🔄 Reintentar solo filas con 'ERROR' (Pestaña Activa)", 'resetErrorsToReady')
    .addItem(
      '8. ⏰ Activar solo monitor diario (Respuestas + Bounces — reemplaza pipeline)',
      'installDailyOutreachMonitorTrigger'
    )
    .addItem(
      '9. 🚀 Activar pipeline diario completo (Monitor + Auto-Envío EN/ES — reemplaza monitor)',
      'installDailyOutreachPipelineTrigger'
    )
    .addSeparator()
    .addItem('10. 🔁 Enviar seguimientos pendientes (7 días — Manual)', 'runManualDueFollowUps')
    .addItem(
      '11. 📋 Generar resumen y copy de Fallback (BOUNCED / NEEDS_FALLBACK)',
      'openFallbackCopySummary'
    )
    .addItem(
      '12. 📅 Activar resumen semanal de Fallback (Digest)',
      'installWeeklyFallbackDigestTrigger'
    )
    .addToUi();
}

/**
 * Flushes pending Google Sheets mutations immediately when SpreadsheetApp.flush is available.
 */
function safeSpreadsheetFlush() {
  if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') {
    SpreadsheetApp.flush();
  }
}

/**
 * Displays a Sheets modal alert when running in an interactive UI context;
 * gracefully no-ops in trigger, headless, or Web App executions.
 */
function showUiAlertIfAvailable(title, message) {
  try {
    if (typeof SpreadsheetApp === 'undefined' || typeof SpreadsheetApp.getUi !== 'function') {
      return false;
    }
    const ui = SpreadsheetApp.getUi();
    if (!ui || typeof ui.alert !== 'function') {
      return false;
    }
    if (ui.ButtonSet && ui.ButtonSet.OK !== undefined) {
      ui.alert(title, message, ui.ButtonSet.OK);
    } else {
      ui.alert(title, message);
    }
    return true;
  } catch (err) {
    return false;
  }
}

/**
 * Builds a deterministic identity key for matching leads during idempotent sheet sync:
 * 1. Normalized lowercase recipient email (when present)
 * 2. Normalized domain extracted from fallback URL (when email is blank)
 * 3. Normalized lowercase company name (final fallback)
 */
function getLeadIdentityKey(email, fallbackUrl, company) {
  const cleanEmail = String(email || '')
    .replace(/^'/, '')
    .trim()
    .toLowerCase();
  if (cleanEmail) {
    return 'email:' + cleanEmail;
  }

  const rawUrl = String(fallbackUrl || '')
    .replace(/^'/, '')
    .trim();
  if (rawUrl) {
    const urlMatch = rawUrl.match(/https?:\/\/([^/\s?#)>"']+)/i);
    if (urlMatch && urlMatch[1]) {
      let host = urlMatch[1].replace(/[,.;:!]+$/, '');
      const atIdx = host.lastIndexOf('@');
      if (atIdx >= 0) host = host.slice(atIdx + 1);
      const colonIdx = host.indexOf(':');
      if (colonIdx >= 0) host = host.slice(0, colonIdx);
      const normalizedHost = normalizeHostForComparison(host);
      if (normalizedHost) {
        return 'domain:' + normalizedHost;
      }
    }
  }

  const cleanCompany = String(company || '')
    .replace(/^'/, '')
    .trim()
    .toLowerCase();
  return 'company:' + cleanCompany;
}

/**
 * Idempotently sets up or synchronizes a designated outreach sheet with leads & headers.
 * - Appends all missing leads in a single batched setValues() call.
 * - Refreshes Category, Fallback Channel, Fallback URL / Handle, Subject, and Email Body
 *   ONLY on rows whose status is READY or PENDING_REVIEW.
 * - Preserves all columns on terminal/non-refreshable rows (SENT, BOUNCED, UNSUBSCRIBED,
 *   FALLBACK_SENT, SKIP, NEEDS_FALLBACK, ERROR).
 */
function setupSheetTab(tabName, leads) {
  const ss = getTargetSpreadsheet();
  let sheet = ss.getSheetByName(tabName);

  if (!sheet) {
    sheet = ss.insertSheet(tabName);
  }

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  } else {
    const existingHeaderRow = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0] || [];
    const expectedTrailing = HEADERS.slice(10);
    let needsTrailingHeaders = false;
    for (let h = 0; h < expectedTrailing.length; h++) {
      if (String(existingHeaderRow[10 + h] || '').trim() !== expectedTrailing[h]) {
        needsTrailingHeaders = true;
        break;
      }
    }
    if (needsTrailingHeaders) {
      sheet.getRange(1, COL_THREAD_ID, 1, expectedTrailing.length).setValues([expectedTrailing]);
    }
  }

  const existingData = sheet.getDataRange().getValues();
  const existingByKey = new Map();
  for (let r = 1; r < existingData.length; r++) {
    const row = existingData[r];
    const key = getLeadIdentityKey(row[3], row[5], row[1]);
    if (key && !existingByKey.has(key)) {
      existingByKey.set(key, { rowIndex: r + 1, row: row });
    }
  }

  const rowsToAppend = [];
  let added = 0;
  let updated = 0;
  let preserved = 0;

  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];
    const key = getLeadIdentityKey(lead.email, lead.fallbackUrl, lead.company);
    const existing = existingByKey.get(key);

    if (!existing) {
      const sanitizedNewRow = sanitizeRow([
        'READY',
        lead.company || '',
        lead.category || '',
        lead.email || '',
        lead.fallbackChannel || '',
        lead.fallbackUrl || '',
        lead.subject || '',
        lead.body || '',
        '',
        '',
        '',
        '',
        '',
      ]);
      rowsToAppend.push(sanitizedNewRow);
      existingByKey.set(key, { rowIndex: -1, row: sanitizedNewRow });
      added++;
      continue;
    }

    const currentStatus = String(existing.row[0] || '')
      .trim()
      .toUpperCase();
    if (REFRESHABLE_SETUP_STATUSES.indexOf(currentStatus) === -1) {
      preserved++;
      continue;
    }

    const nextCategory = sanitizeCellValue(lead.category || '');
    const nextFallbackChannel = sanitizeCellValue(lead.fallbackChannel || '');
    const nextFallbackUrl = sanitizeCellValue(lead.fallbackUrl || '');
    const nextSubject = sanitizeCellValue(lead.subject || '');
    const nextBody = sanitizeCellValue(lead.body || '');

    const hasChanges =
      String(existing.row[2] || '') !== String(nextCategory) ||
      String(existing.row[4] || '') !== String(nextFallbackChannel) ||
      String(existing.row[5] || '') !== String(nextFallbackUrl) ||
      String(existing.row[6] || '') !== String(nextSubject) ||
      String(existing.row[7] || '') !== String(nextBody);

    if (hasChanges && existing.rowIndex > 1) {
      sheet.getRange(existing.rowIndex, 3).setValue(nextCategory);
      sheet
        .getRange(existing.rowIndex, 5, 1, 4)
        .setValues([[nextFallbackChannel, nextFallbackUrl, nextSubject, nextBody]]);
      existing.row[2] = nextCategory;
      existing.row[4] = nextFallbackChannel;
      existing.row[5] = nextFallbackUrl;
      existing.row[6] = nextSubject;
      existing.row[7] = nextBody;
      updated++;
    } else {
      preserved++;
    }
  }

  if (rowsToAppend.length > 0) {
    const startRow = Math.max(sheet.getLastRow(), 1) + 1;
    sheet.getRange(startRow, 1, rowsToAppend.length, HEADERS.length).setValues(rowsToAppend);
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
  sheet.setColumnWidth(COL_THREAD_ID, 180); // Thread ID
  sheet.setColumnWidth(COL_FOLLOWUP_STAGE, 120); // Follow-Up Stage
  sheet.setColumnWidth(COL_NEXT_ACTION_DATE, 140); // Next Action Date

  safeSpreadsheetFlush();

  const summaryLine =
    'Tab ' +
    tabName +
    ' synced: added=' +
    added +
    ', updated=' +
    updated +
    ', preserved=' +
    preserved +
    ' (total leads=' +
    leads.length +
    ').';
  Logger.log(summaryLine);

  showUiAlertIfAvailable(
    'Sync Complete — ' + tabName,
    'Added: ' +
      added +
      '\nUpdated (READY/PENDING_REVIEW): ' +
      updated +
      '\nPreserved: ' +
      preserved +
      '\nTotal leads in catalog: ' +
      leads.length
  );

  return {
    tabName: tabName,
    totalLeads: leads.length,
    added: added,
    updated: updated,
    preserved: preserved,
  };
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
  const duplicateDomains = [];
  const errors = [];

  rawDomains.forEach((raw) => {
    const d = raw.trim();
    if (d) {
      try {
        const res = prospectAndAddDomain(d, isSpanish);
        if (res && res.success) {
          addedCount++;
        } else if (res && res.duplicate) {
          duplicateDomains.push(res.domain || d);
        }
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
  if (duplicateDomains.length > 0) {
    summaryMsg +=
      '\n\nℹ️ Se omitieron ' +
      duplicateDomains.length +
      ' duplicados ya existentes:\n- ' +
      duplicateDomains.join('\n- ');
  }
  if (errors.length > 0) {
    summaryMsg += '\n\n⚠️ No se pudieron analizar:\n- ' + errors.join('\n- ');
  }
  ui.alert('Resultado de Auto-Prospección', summaryMsg, ui.ButtonSet.OK);
}

/**
 * Shared email filter for homepage and contact-subpage scraping.
 * Rejects asset filenames (.png/.jpg/.css/.js/etc.) and placeholder/telemetry domains.
 */
function isValidProspectEmail(rawEmail) {
  const em = String(rawEmail || '')
    .toLowerCase()
    .trim();
  if (!em) return false;
  return (
    !em.match(/\.(png|jpg|jpeg|gif|svg|webp|css|js)$/i) &&
    !em.includes('example.com') &&
    !em.includes('wixpress') &&
    !em.includes('sentry')
  );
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
  const foundEmails = html.match(emailRegex) || [];
  const cleanEmails = [];
  foundEmails.forEach((e) => {
    const em = e.toLowerCase().trim();
    if (isValidProspectEmail(em) && !cleanEmails.includes(em)) {
      cleanEmails.push(em);
    }
  });

  // 2. Fetch Contact subpage only if homepage scraping found no valid emails
  let fallbackFormUrl = '';
  const subpages = isSpanish
    ? ['contacto', 'contact', 'acerca', 'about', 'publicidad', 'aviso-legal']
    : ['contact', 'contact-us', 'about', 'about-us', 'advertise'];

  if (cleanEmails.length === 0) {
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
            if (isValidProspectEmail(em) && !cleanEmails.includes(em)) {
              cleanEmails.push(em);
            }
          });
          if (cleanEmails.length > 0) break;
        }
      } catch (e) {}
    }
  }

  // 3. Extract Social handles
  let twitterHandle = '';
  let linkedinUrl = '';
  const twMatch = html.match(/(?:twitter\.com|x\.com)\/([a-zA-Z0-9_]{1,30})/i);
  if (twMatch && !twMatch[1].match(/(share|intent|home|search)/i)) {
    twitterHandle = '@' + twMatch[1];
  }
  const liMatch = html.match(/linkedin\.com\/(company|in)\/([a-zA-Z0-9_-]+)/i);
  if (liMatch) {
    linkedinUrl = 'https://linkedin.com/' + liMatch[1].toLowerCase() + '/' + liMatch[2];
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
      '',
      '',
      '',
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
 * recipient emails that already have a suppressed status (SENT, REPLIED, BOUNCED, FALLBACK_SENT, UNSUBSCRIBED).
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
 * Reads a boolean configuration value from Script Properties with a fallback default.
 */
function getConfiguredBoolProperty(propertyName, defaultValue) {
  try {
    const props = PropertiesService.getScriptProperties();
    const raw = props ? props.getProperty(propertyName) : null;
    if (raw === null || raw === undefined || String(raw).trim() === '') {
      return defaultValue;
    }
    const normalized = String(raw).trim().toLowerCase();
    if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
      return true;
    }
    if (normalized === 'false' || normalized === '0' || normalized === 'no') {
      return false;
    }
    return defaultValue;
  } catch (err) {
    return defaultValue;
  }
}

/**
 * Deletes any existing ScriptApp triggers registered for handlerName so triggers never accumulate.
 */
function clearPendingResumeTriggers(handlerName) {
  if (typeof ScriptApp === 'undefined' || typeof ScriptApp.getProjectTriggers !== 'function') {
    return 0;
  }
  let deleted = 0;
  const triggers = ScriptApp.getProjectTriggers() || [];
  for (let i = 0; i < triggers.length; i++) {
    const trigger = triggers[i];
    if (
      trigger &&
      typeof trigger.getHandlerFunction === 'function' &&
      trigger.getHandlerFunction() === handlerName
    ) {
      ScriptApp.deleteTrigger(trigger);
      deleted++;
    }
  }
  return deleted;
}

/**
 * Schedules a deduplicated one-shot ScriptApp trigger to resume batch sending after
 * an early halt (time_limit or optional batch_cap), or clears pending triggers on completion.
 */
function scheduleResumeTrigger(tabName, stoppedReason) {
  if (stoppedReason === 'completed') {
    try {
      clearPendingResumeTriggers(RESUME_TRIGGER_HANDLER);
      const props = PropertiesService.getScriptProperties();
      if (props && typeof props.deleteProperty === 'function') {
        props.deleteProperty(RESUME_TAB_PROPERTY);
      }
    } catch (err) {
      Logger.log('Warning: could not clean up resume triggers: ' + err);
    }
    return { scheduled: false, reason: 'completed' };
  }

  let delayMs;
  if (stoppedReason === 'time_limit') {
    if (!getConfiguredBoolProperty(AUTO_RESUME_ENABLED_PROPERTY, true)) {
      return { scheduled: false, reason: 'disabled' };
    }
    delayMs = TIME_LIMIT_RESUME_DELAY_MS;
  } else if (stoppedReason === 'batch_cap') {
    if (!getConfiguredBoolProperty(AUTO_RESUME_BATCH_CAP_PROPERTY, false)) {
      return { scheduled: false, reason: 'disabled' };
    }
    delayMs = BATCH_CAP_RESUME_DELAY_MS;
  } else {
    return { scheduled: false, reason: 'not_resumable' };
  }

  if (typeof ScriptApp === 'undefined' || typeof ScriptApp.newTrigger !== 'function') {
    return { scheduled: false, reason: 'scriptapp_unavailable' };
  }

  try {
    clearPendingResumeTriggers(RESUME_TRIGGER_HANDLER);

    const props = PropertiesService.getScriptProperties();
    if (props && typeof props.setProperty === 'function') {
      props.setProperty(RESUME_TAB_PROPERTY, tabName);
    }

    ScriptApp.newTrigger(RESUME_TRIGGER_HANDLER).timeBased().after(delayMs).create();
    Logger.log(
      'Scheduled auto-resume trigger ' +
        RESUME_TRIGGER_HANDLER +
        ' for ' +
        tabName +
        ' in ' +
        Math.round(delayMs / 1000) +
        's (reason=' +
        stoppedReason +
        ').'
    );
    return {
      scheduled: true,
      handler: RESUME_TRIGGER_HANDLER,
      delayMs: delayMs,
      tabName: tabName,
      reason: stoppedReason,
    };
  } catch (err) {
    Logger.log('Warning: could not schedule auto-resume trigger: ' + err);
    return { scheduled: false, reason: 'error', error: err.message || String(err) };
  }
}

/**
 * Trigger handler invoked by one-shot ScriptApp auto-resume triggers.
 */
function resumeBatchSendOutreach() {
  let targetTabName;
  try {
    const props = PropertiesService.getScriptProperties();
    targetTabName = props ? String(props.getProperty(RESUME_TAB_PROPERTY) || '').trim() : '';
  } catch (err) {
    targetTabName = '';
  }
  try {
    clearPendingResumeTriggers(RESUME_TRIGGER_HANDLER);
  } catch (err) {
    Logger.log('Warning: could not clear fired resume trigger: ' + err);
  }
  return batchSendActiveTabOutreach(targetTabName || undefined);
}

/**
 * Formats a timestamp in milliseconds as a UTC ISO date string (YYYY-MM-DD).
 */
function formatIsoDateOnly(timestampMs) {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

/**
 * Computes an ISO date string (YYYY-MM-DD) `daysAhead` days after `baseMs`.
 */
function computeNextActionDateIso(baseMs, daysAhead) {
  const offsetDays = typeof daysAhead === 'number' && Number.isFinite(daysAhead) ? daysAhead : 0;
  return formatIsoDateOnly(baseMs + offsetDays * 24 * 60 * 60 * 1000);
}

/**
 * Normalizes a sheet cell value (ISO string or Date object) to YYYY-MM-DD, or '' if invalid.
 */
function normalizeIsoDateOnly(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const str = String(value || '')
    .replace(/^'/, '')
    .trim();
  if (!str) return '';
  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = Date.parse(str);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return '';
}

/**
 * Sends an initial outreach email via GmailApp.createDraft(...).send() so the Gmail
 * thread ID can be captured directly from the sent message.
 */
function sendInitialEmailAndCaptureThreadId(recipient, subject, body, sendOptions) {
  const draft = GmailApp.createDraft(recipient, subject, body, sendOptions);
  const sentMessage = draft.send();
  let threadId = '';
  if (sentMessage && typeof sentMessage.getThread === 'function') {
    const thread = sentMessage.getThread();
    if (thread && typeof thread.getId === 'function') {
      threadId = String(thread.getId() || '').trim();
    }
  }
  return threadId;
}

/**
 * Sends pending emails for the currently selected active tab (or targetTabName / Spanish by default)
 * with concurrency locking, Gmail quota reserve checks, per-run send cap,
 * blank subject/body guards, immediate SpreadsheetApp.flush() durability,
 * cross-tab/same-run deduplication, jittered pacing, execution-time budgeting,
 * operator UI alerts, and deduplicated ScriptApp auto-resume triggers.
 */
function batchSendActiveTabOutreach(targetTabName) {
  const lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(LOCK_WAIT_MS)) {
    Logger.log('Batch send skipped: another send run is already active (script lock unavailable).');
    showUiAlertIfAvailable(
      'Outreach Batch Skipped',
      'Another outreach send run is already active. Wait for it to finish before starting a new batch.'
    );
    return {
      sent: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'locked',
      remainingQuota: null,
      resumeScheduled: false,
    };
  }

  const startTimeMs = Date.now();

  try {
    const ss = getTargetSpreadsheet();
    let sheet = null;
    if (targetTabName === OUTREACH_TAB_ES || targetTabName === OUTREACH_TAB_EN) {
      sheet = ss.getSheetByName(targetTabName);
    }
    if (!sheet) {
      sheet = ss.getActiveSheet();
    }

    if (!sheet || (sheet.getName() !== OUTREACH_TAB_ES && sheet.getName() !== OUTREACH_TAB_EN)) {
      sheet = ss.getSheetByName(OUTREACH_TAB_ES);
    }

    if (!sheet) {
      throw new Error('No se encontró la pestaña de outreach. Ejecuta la inicialización primero.');
    }

    const complianceConfig = getOutreachComplianceConfig();
    if (!complianceConfig.isValid) {
      const configErrorMsg =
        'Blocked outreach send on ' +
        sheet.getName() +
        ': missing or invalid required Script Properties (' +
        complianceConfig.missing.join(', ') +
        '). Configure OUTREACH_SENDER_NAME, OUTREACH_REPLY_TO, and OUTREACH_POSTAL_ADDRESS in Project Settings -> Script Properties.';
      Logger.log(configErrorMsg);
      showUiAlertIfAvailable('Outreach Configuration Error — ' + sheet.getName(), configErrorMsg);
      return {
        sent: 0,
        skipped: 0,
        errors: 1,
        stoppedReason: 'missing_compliance_config',
        configError: configErrorMsg,
        missingProperties: complianceConfig.missing,
        remainingQuota: MailApp.getRemainingDailyQuota(),
        resumeScheduled: false,
      };
    }

    const isSpanishTab = sheet.getName() === OUTREACH_TAB_ES;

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
      showUiAlertIfAvailable(
        'Outreach Batch Stopped — ' + sheet.getName(),
        'Remaining Gmail quota (' +
          remainingQuota +
          ') is at or below the reserve (' +
          quotaReserve +
          '). No emails were sent.'
      );
      return {
        sent: 0,
        skipped: 0,
        errors: 0,
        stoppedReason: 'quota_reserve',
        remainingQuota: remainingQuota,
        resumeScheduled: false,
      };
    }

    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) {
      scheduleResumeTrigger(sheet.getName(), 'completed');
      showUiAlertIfAvailable(
        'Outreach Batch Complete — ' + sheet.getName(),
        'Sent: 0\nSkipped: 0\nErrors: 0\nStopped: completed\nRemaining Gmail quota: ' +
          remainingQuota
      );
      return {
        sent: 0,
        skipped: 0,
        errors: 0,
        stoppedReason: 'completed',
        remainingQuota: remainingQuota,
        resumeScheduled: false,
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
      const subject = String(row[6] || '').trim();
      const body = String(row[7] || '').trim();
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
        safeSpreadsheetFlush();
        skippedCount++;
        Logger.log('Skipped duplicate email: ' + recipient + ' (' + dedupeNote + ')');
        continue;
      }

      if (!subject || !body) {
        const missingFields =
          !subject && !body ? 'subject and body' : !subject ? 'subject' : 'body';
        errorCount++;
        sheet.getRange(rowIndex, 1).setValue('ERROR');
        sheet
          .getRange(rowIndex, 10)
          .setValue(sanitizeCellValue('Blocked send: blank email ' + missingFields));
        safeSpreadsheetFlush();
        Logger.log('Blocked email to ' + recipient + ': blank ' + missingFields);
        continue;
      }

      remainingQuota = MailApp.getRemainingDailyQuota();
      if (remainingQuota <= quotaReserve) {
        stoppedReason = 'quota_reserve';
        break;
      }

      try {
        const compliantBody = ensureOutboundBodyCompliance(body, isSpanishTab, complianceConfig);
        const threadId = sendInitialEmailAndCaptureThreadId(recipient, subject, compliantBody, {
          name: complianceConfig.senderName,
          replyTo: complianceConfig.replyTo,
        });

        const sentAtMs = Date.now();
        const nextActionDate = computeNextActionDateIso(sentAtMs, FOLLOWUP_DELAY_DAYS);
        sheet.getRange(rowIndex, 1).setValue('SENT');
        sheet.getRange(rowIndex, 9).setValue(new Date(sentAtMs).toISOString());
        sheet.getRange(rowIndex, 10).setValue('Successfully dispatched via Gmail');
        sheet.getRange(rowIndex, COL_THREAD_ID).setValue(sanitizeCellValue(threadId));
        sheet.getRange(rowIndex, COL_FOLLOWUP_STAGE).setValue(1);
        sheet.getRange(rowIndex, COL_NEXT_ACTION_DATE).setValue(nextActionDate);
        safeSpreadsheetFlush();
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
        safeSpreadsheetFlush();
        Logger.log('Error sending to ' + recipient + ': ' + err);
      }
    }

    remainingQuota = MailApp.getRemainingDailyQuota();
    const resumeInfo = scheduleResumeTrigger(sheet.getName(), stoppedReason);
    const resumeScheduled = Boolean(resumeInfo && resumeInfo.scheduled);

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
        remainingQuota +
        ', ResumeScheduled: ' +
        resumeScheduled
    );

    let alertSummary =
      'Sent: ' +
      sentCount +
      '\nSkipped: ' +
      skippedCount +
      '\nErrors: ' +
      errorCount +
      '\nStopped: ' +
      stoppedReason +
      '\nRemaining Gmail quota: ' +
      remainingQuota;
    if (resumeScheduled) {
      alertSummary +=
        '\nAuto-resume scheduled in ' +
        Math.round(resumeInfo.delayMs / 60000) +
        ' min via ' +
        resumeInfo.handler +
        '.';
    }
    showUiAlertIfAvailable('Outreach Batch Summary — ' + sheet.getName(), alertSummary);

    return {
      sent: sentCount,
      skipped: skippedCount,
      errors: errorCount,
      stoppedReason: stoppedReason,
      remainingQuota: remainingQuota,
      resumeScheduled: resumeScheduled,
    };
  } finally {
    lock.releaseLock();
  }
}

const BOUNCE_EMAIL_TOKEN_REGEX =
  /[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+/gi;
const OPTOUT_KEYWORD_REGEX =
  /\b(?:unsubscribe|opt[\s-]+(?:me|us)[\s-]+out|(?:please|want to|like to)[\s]+opt[\s-]+out|dar(?:me|nos)?[\s]+de[\s]+baja|desuscribir(?:me|nos)?|desinscribir(?:me|nos)?|no[\s,]+gracias|stop[\s]+(?:emailing|contacting|messaging|sending)|do[\s]+not[\s]+(?:contact|email)|don'?t[\s]+(?:contact|email)|remove[\s]+(?:me|us|my[\s]+email|our[\s]+email|this[\s]+address)|remove[\s]+(?:(?:me|us|my[\s]+email|our[\s]+email|this[\s]+email|this[\s]+address)[\s]+)?from[\s]+(?:your|the|this)[\s]+(?:list|mailing[\s]+list|emails?|outreach)|take[\s]+(?:me|us)[\s]+off[\s]+(?:your|the|this)[\s]+(?:list|mailing[\s]+list)|no[\s]+(?:me[\s]+|nos[\s]+)?(?:escriban|escribas|envien|envies|contacten|contactes)|(?:eliminar|quitar|borrar)(?:me|nos)?[\s]+de[\s]+(?:su|tu|la|esta)[\s]+lista)\b/i;
const OPTOUT_STANDALONE_REGEX = /^[\s"'¡!.,;:-]*(?:baja|stop|opt[\s-]?out)[\s"'!.,;:-]*$/i;
const AUTO_RESPONDER_SUBJECT_REGEX =
  /\b(?:out of (?:the )?office|ooo|automatic reply|auto[\s-]?reply|auto[\s-]?response|automated (?:reply|response)|vacation reply|away from (?:the )?office|fuera de (?:la )?oficina|respuesta automatica|auto[\s-]?respuesta|ausente de la oficina|mensaje automatico)\b/i;

/**
 * Paginates GmailApp.search(query, start, pageSize) up to a bounded thread cap
 * while respecting MAX_EXECUTION_MS so Apps Script executions never time out.
 */
function paginateGmailSearch(query, startTimeMs, pageSize, maxThreads) {
  const effectivePageSize =
    typeof pageSize === 'number' && pageSize > 0 ? pageSize : GMAIL_SEARCH_PAGE_SIZE;
  const effectiveMaxThreads =
    typeof maxThreads === 'number' && maxThreads > 0 ? maxThreads : GMAIL_SEARCH_MAX_THREADS;
  const startedAt = typeof startTimeMs === 'number' ? startTimeMs : Date.now();
  const allThreads = [];
  let start = 0;

  while (allThreads.length < effectiveMaxThreads) {
    if (Date.now() - startedAt >= MAX_EXECUTION_MS) {
      break;
    }

    const remaining = effectiveMaxThreads - allThreads.length;
    const fetchCount = Math.min(effectivePageSize, remaining);
    const batch = GmailApp.search(query, start, fetchCount);

    if (!Array.isArray(batch) || batch.length === 0) {
      break;
    }

    for (let i = 0; i < batch.length; i++) {
      allThreads.push(batch[i]);
    }

    if (batch.length < fetchCount) {
      break;
    }

    start += batch.length;
  }

  return allThreads;
}

/**
 * Extracts a normalized lowercase email address from a header value such as
 * "Partner Name <partner@example.com>" or "partner@example.com".
 */
function extractEmailAddress(headerValue) {
  if (!headerValue) return '';
  const text = String(headerValue).trim();
  const angleMatch = text.match(/<([^<>@\s]+@[^<>@\s]+)>/);
  if (angleMatch && angleMatch[1]) {
    const innerMatches = angleMatch[1].match(BOUNCE_EMAIL_TOKEN_REGEX);
    if (innerMatches && innerMatches.length > 0) {
      return innerMatches[0].toLowerCase();
    }
  }
  const matches = text.match(BOUNCE_EMAIL_TOKEN_REGEX);
  if (!matches || matches.length === 0) return '';
  return matches[matches.length - 1].toLowerCase();
}

/**
 * Extracts all unique normalized lowercase email addresses from a header such as To: or Cc:.
 */
function extractAllEmailAddresses(headerValue) {
  const results = [];
  if (!headerValue) return results;
  const matches = String(headerValue).match(BOUNCE_EMAIL_TOKEN_REGEX);
  if (!matches) return results;
  const seen = Object.create(null);
  for (let i = 0; i < matches.length; i++) {
    const addr = matches[i].toLowerCase();
    if (!seen[addr]) {
      seen[addr] = true;
      results.push(addr);
    }
  }
  return results;
}

/**
 * Reads an RFC 2822 header value from a GmailMessage using getHeader(), falling back
 * to parsing the header block of getRawContent() when available.
 */
function getMessageHeader(msg, headerName) {
  if (!msg || !headerName) return '';
  if (typeof msg.getHeader === 'function') {
    const direct = String(msg.getHeader(headerName) || '').trim();
    if (direct) return direct;
  }
  if (typeof msg.getRawContent === 'function') {
    const raw = String(msg.getRawContent() || '');
    const sepMatch = raw.match(/\r?\n\r?\n/);
    const headerBlock = sepMatch ? raw.slice(0, sepMatch.index) : raw;
    const regex = new RegExp('^' + escapeRegex(headerName) + '\\s*:\\s*([^\\r\\n]+)', 'im');
    const match = headerBlock.match(regex);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return '';
}

/**
 * Detects RFC 3834 automated responses, out-of-office notices, and mailing-list/bulk
 * auto-responders by inspecting standard headers and EN/ES subject markers.
 */
function isAutoResponderMessage(msg) {
  if (!msg) return false;

  const autoSubmitted = getMessageHeader(msg, 'Auto-Submitted').toLowerCase();
  if (autoSubmitted && autoSubmitted !== 'no') {
    return true;
  }

  const precedence = getMessageHeader(msg, 'Precedence').toLowerCase();
  if (/^(?:bulk|junk|list|auto_reply|auto-reply)$/.test(precedence)) {
    return true;
  }

  const autoResponseSuppress = getMessageHeader(msg, 'X-Auto-Response-Suppress');
  if (autoResponseSuppress) {
    return true;
  }

  const xAutoreply = getMessageHeader(msg, 'X-Autoreply').toLowerCase();
  if (xAutoreply && xAutoreply !== 'no' && xAutoreply !== 'false' && xAutoreply !== '0') {
    return true;
  }

  const xAutorespond = getMessageHeader(msg, 'X-Autorespond').toLowerCase();
  if (xAutorespond && xAutorespond !== 'no' && xAutorespond !== 'false' && xAutorespond !== '0') {
    return true;
  }

  const subject =
    typeof msg.getSubject === 'function'
      ? String(msg.getSubject() || '')
      : getMessageHeader(msg, 'Subject');
  if (subject && AUTO_RESPONDER_SUBJECT_REGEX.test(normalizeForKeywordMatch(subject))) {
    return true;
  }

  return false;
}

/**
 * Returns the active/effective Apps Script user email in lowercase, or empty string if unavailable.
 */
function getOutreachSenderEmail() {
  try {
    if (typeof Session !== 'undefined' && Session) {
      if (typeof Session.getActiveUser === 'function') {
        const activeUser = Session.getActiveUser();
        const activeEmail =
          activeUser && typeof activeUser.getEmail === 'function'
            ? String(activeUser.getEmail() || '')
                .trim()
                .toLowerCase()
            : '';
        if (activeEmail) return activeEmail;
      }
      if (typeof Session.getEffectiveUser === 'function') {
        const effUser = Session.getEffectiveUser();
        const effEmail =
          effUser && typeof effUser.getEmail === 'function'
            ? String(effUser.getEmail() || '')
                .trim()
                .toLowerCase()
            : '';
        if (effEmail) return effEmail;
      }
    }
  } catch (err) {}
  return '';
}

/**
 * Strips quoted reply lines, reply attribution headers (EN/ES/Outlook), and our own
 * outreach opt-out footers so quoted text never triggers false opt-out or bounce matches.
 */
function stripQuotedReplyLines(rawBody) {
  if (!rawBody) return '';
  const lines = String(rawBody).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const kept = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Stop at standard reply attribution headers (single-line or wrapped onto next line)
    if (
      /^On\s+.+wrote:\s*$/i.test(trimmed) ||
      /^El\s+.+escribi[oó]:\s*$/i.test(trimmed) ||
      /^-{2,}\s*(?:Original Message|Forwarded message|Mensaje original|Mensaje reenviado)\s*-{2,}\s*$/i.test(
        trimmed
      ) ||
      /^_{5,}\s*$/.test(trimmed)
    ) {
      break;
    }

    if (
      i + 1 < lines.length &&
      /^(?:On|El)\s+/i.test(trimmed) &&
      /(?:wrote|escribi[oó]):\s*$/i.test(lines[i + 1].trim())
    ) {
      break;
    }

    // Stop at Outlook / Apple Mail inline header block (From:/De: followed by Sent:/Date:/To:/Subject:)
    if (
      /^(?:From|De):\s*.+$/i.test(trimmed) &&
      i + 1 < lines.length &&
      /^(?:Sent|Enviado|Date|Fecha|To|Para|Subject|Asunto):\s*/i.test(lines[i + 1].trim())
    ) {
      break;
    }

    // Skip '>' quoted lines
    if (/^\s*>/.test(line)) {
      continue;
    }

    kept.push(line);
  }

  let cleaned = kept.join('\n');

  // Defense-in-depth: strip our own literal opt-out, privacy, and postal-address footers if pasted unquoted
  const complianceFooters = [
    OUTREACH_OPTOUT_EN,
    OUTREACH_OPTOUT_ES,
    OUTREACH_PRIVACY_EN,
    OUTREACH_PRIVACY_ES,
  ];
  const configuredAddress = getConfiguredStringProperty(POSTAL_ADDRESS_PROPERTY);
  if (configuredAddress) {
    complianceFooters.push('Mailing address: ' + configuredAddress);
    complianceFooters.push('Dirección postal: ' + configuredAddress);
    complianceFooters.push(configuredAddress);
  }
  for (let f = 0; f < complianceFooters.length; f++) {
    const footerRegex = new RegExp(escapeRegex(complianceFooters[f]), 'gi');
    cleaned = cleaned.replace(footerRegex, '');
  }
  cleaned = cleaned.replace(/^(?:Mailing address|Direcci[oó]n postal):\s*[^\n]*$/gim, '');

  return cleaned.trim();
}

/**
 * Normalizes text for case-insensitive and accent-insensitive keyword matching.
 */
function normalizeForKeywordMatch(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Returns true if the stripped reply text contains an explicit English or Spanish
 * opt-out phrase, or a standalone single-word "baja" / "stop" / "opt-out" reply.
 */
function isOptOutReply(strippedBody) {
  if (!strippedBody) return false;
  const normalized = normalizeForKeywordMatch(strippedBody);
  return OPTOUT_KEYWORD_REGEX.test(normalized) || OPTOUT_STANDALONE_REGEX.test(normalized);
}

/**
 * Extracts lowercase email tokens from structured bounce headers
 * (Final-Recipient / Original-Recipient / X-Failed-Recipients).
 * Falls back to scanning stripped plain-text message bodies ONLY when structured
 * DSN headers yield no email addresses.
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
    collectEmails(msg.getHeader('Original-Recipient'));
    collectEmails(msg.getHeader('X-Failed-Recipients'));
  }

  if (typeof msg.getRawContent === 'function') {
    const rawContent = String(msg.getRawContent() || '');
    const headerLines = rawContent.match(
      /^(?:Final-Recipient|Original-Recipient|X-Failed-Recipients)\s*:\s*[^\r\n]+/gim
    );
    if (headerLines) {
      headerLines.forEach(collectEmails);
    }
  }

  if (bouncedEmails.size === 0 && typeof msg.getPlainBody === 'function') {
    const strippedBody = stripQuotedReplyLines(msg.getPlainBody());
    collectEmails(strippedBody);
  }

  return bouncedEmails;
}

/**
 * Classifies a DSN message as 'hard' (5.x.x / 5xx permanent failure) or 'soft'
 * (4.x.x / 4xx transient deferral) using RFC 3464 Status headers and SMTP codes.
 */
function classifyBounceSeverity(msg, rawBody) {
  const checkTextForEnhancedStatus = (text) => {
    if (!text) return null;
    const str = String(text);
    const statusHeaderMatches = str.match(/^Status\s*:\s*([45])\.\d+\.\d+/gim);
    if (statusHeaderMatches && statusHeaderMatches.length > 0) {
      let hasSoft = false;
      for (let i = 0; i < statusHeaderMatches.length; i++) {
        if (/:\s*5\.\d+\.\d+/.test(statusHeaderMatches[i])) return 'hard';
        if (/:\s*4\.\d+\.\d+/.test(statusHeaderMatches[i])) hasSoft = true;
      }
      if (hasSoft) return 'soft';
    }
    return null;
  };

  // 1. Check structured RFC 3464 Status header directly
  if (typeof msg.getHeader === 'function') {
    const statusHeader = String(msg.getHeader('Status') || '').trim();
    if (/^5\.\d+\.\d+/.test(statusHeader)) return 'hard';
    if (/^4\.\d+\.\d+/.test(statusHeader)) return 'soft';
  }

  // 2. Check raw MIME content for Status: and Diagnostic-Code: headers
  let rawContent = '';
  if (typeof msg.getRawContent === 'function') {
    rawContent = String(msg.getRawContent() || '');
    const rawStatus = checkTextForEnhancedStatus(rawContent);
    if (rawStatus) return rawStatus;
  }

  // 3. Check Status: lines in plain body
  const strippedBody = stripQuotedReplyLines(rawBody || '');
  const bodyStatus = checkTextForEnhancedStatus(strippedBody);
  if (bodyStatus) return bodyStatus;

  // 4. Check Diagnostic-Code header (getHeader or rawContent)
  const diagnosticSources = [];
  if (typeof msg.getHeader === 'function') {
    const diagHeader = msg.getHeader('Diagnostic-Code');
    if (diagHeader) diagnosticSources.push(String(diagHeader));
  }
  if (rawContent) {
    const diagMatches = rawContent.match(/^Diagnostic-Code\s*:\s*[^\r\n]+/gim);
    if (diagMatches) {
      for (let i = 0; i < diagMatches.length; i++) {
        diagnosticSources.push(diagMatches[i]);
      }
    }
  }
  diagnosticSources.push(strippedBody);

  const combinedText = diagnosticSources.join('\n');
  const hasHardEnhanced = /\b5\.\d+\.\d+\b/.test(combinedText);
  const hasSoftEnhanced = /\b4\.\d+\.\d+\b/.test(combinedText);
  if (hasHardEnhanced) return 'hard';
  if (hasSoftEnhanced) return 'soft';

  const hasHardSmtp = /\b5[0-5]\d\b/.test(combinedText);
  const hasSoftSmtp = /\b4[0-5]\d\b/.test(combinedText);
  if (hasHardSmtp) return 'hard';
  if (hasSoftSmtp) return 'soft';

  // Default to hard bounce for failure notices without explicit status codes
  return 'hard';
}

/**
 * Extracts a concise failure reason snippet from a DSN message body or Diagnostic-Code header.
 */
function extractBounceFailureReason(msg, rawBody, severity) {
  const text = String(rawBody || '');
  const match =
    text.match(/The response from the remote server was:\s*([^\n\r]+)/i) ||
    text.match(/La respuesta del servidor remoto fue:\s*([^\n\r]+)/i) ||
    text.match(/Diagnostic-Code\s*:\s*(?:smtp\s*;\s*)?([^\n\r]+)/i) ||
    text.match(/because the address couldn't be found/i);
  if (match && match[1]) {
    return match[1].trim().substring(0, 140);
  }
  if (typeof msg.getHeader === 'function') {
    const diagHeader = String(msg.getHeader('Diagnostic-Code') || '').trim();
    if (diagHeader) {
      return diagHeader
        .replace(/^smtp\s*;\s*/i, '')
        .trim()
        .substring(0, 140);
    }
  }
  return severity === 'soft'
    ? 'Temporary delivery deferral (4xx)'
    : 'Address rejected / mailbox not found by server';
}

/**
 * 📬 AUTOMATED REPLY & OPT-OUT SCANNER:
 * Paginates inbound Gmail threads over the past 14 days, classifies English/Spanish
 * opt-out replies as 'UNSUBSCRIBED' and other tracked partner replies as 'REPLIED',
 * and updates all matching rows across both outreach tabs.
 */
function scanRepliesAndOptOuts(startTimeMs) {
  const effectiveStartTimeMs =
    typeof startTimeMs === 'number' && Number.isFinite(startTimeMs) ? startTimeMs : Date.now();
  const ss = getTargetSpreadsheet();
  const tabs = [OUTREACH_TAB_ES, OUTREACH_TAB_EN];
  const senderEmail = getOutreachSenderEmail();
  const configuredReplyTo = getConfiguredStringProperty(REPLY_TO_PROPERTY).toLowerCase();

  const isSelfAddress = (addr) =>
    Boolean(addr) &&
    ((senderEmail && addr === senderEmail) || (configuredReplyTo && addr === configuredReplyTo));

  const query = 'to:me -from:mailer-daemon -from:postmaster newer_than:14d';
  const threads = paginateGmailSearch(query, effectiveStartTimeMs);

  if (threads.length === 0) {
    if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
      safeSpreadsheetFlush();
    }
    Logger.log('No inbound reply threads found in Gmail.');
    return { unsubscribed: 0, replied: 0 };
  }

  // Aggregate per-recipient classification with UNSUBSCRIBED taking precedence over REPLIED
  const senderOutcomes = Object.create(null);

  const recordOutcome = (emailKey, optOut, snippet, fromOutreachThread) => {
    if (!emailKey) return;
    const existing = senderOutcomes[emailKey];
    const mergedFromOutreach = Boolean(
      (existing && existing.fromOutreachThread) || fromOutreachThread
    );
    if (optOut) {
      senderOutcomes[emailKey] = {
        classification: 'UNSUBSCRIBED',
        snippet: snippet || 'Opt-out requested via reply',
        fromOutreachThread: mergedFromOutreach,
      };
    } else if (!existing) {
      senderOutcomes[emailKey] = {
        classification: 'REPLIED',
        snippet: snippet || 'Reply received via Gmail',
        fromOutreachThread: mergedFromOutreach,
      };
    } else if (mergedFromOutreach && !existing.fromOutreachThread) {
      existing.fromOutreachThread = true;
    }
  };

  for (let t = 0; t < threads.length; t++) {
    if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
      break;
    }
    const messages = threads[t].getMessages();

    // Pass 1: collect original outbound To: recipients from self-sent messages in this thread
    const threadOutboundRecipients = [];
    const seenOutbound = Object.create(null);
    for (let m = 0; m < messages.length; m++) {
      const msg = messages[m];
      if (typeof msg.isDraft === 'function' && msg.isDraft()) {
        continue;
      }
      const fromRaw = typeof msg.getFrom === 'function' ? msg.getFrom() : '';
      const fromEmail = extractEmailAddress(fromRaw);
      if (!isSelfAddress(fromEmail)) continue;

      const toRaw = typeof msg.getTo === 'function' ? msg.getTo() : getMessageHeader(msg, 'To');
      const toEmails = extractAllEmailAddresses(toRaw);
      for (let r = 0; r < toEmails.length; r++) {
        const addr = toEmails[r];
        if (!addr || isSelfAddress(addr) || /^(?:mailer-daemon|postmaster)@/i.test(addr)) {
          continue;
        }
        if (!seenOutbound[addr]) {
          seenOutbound[addr] = true;
          threadOutboundRecipients.push(addr);
        }
      }
    }

    // Pass 2: classify inbound replies from non-self senders, skipping RFC 3834 auto-responders
    const hasOutreachContext = threadOutboundRecipients.length > 0;
    for (let m = 0; m < messages.length; m++) {
      const msg = messages[m];
      if (typeof msg.isDraft === 'function' && msg.isDraft()) {
        continue;
      }

      const fromRaw = typeof msg.getFrom === 'function' ? msg.getFrom() : '';
      const fromEmail = extractEmailAddress(fromRaw);
      if (!fromEmail) continue;
      if (isSelfAddress(fromEmail)) continue;
      if (/^(?:mailer-daemon|postmaster)@/i.test(fromEmail)) continue;
      if (isAutoResponderMessage(msg)) continue;

      const rawBody =
        typeof msg.getPlainBody === 'function' ? String(msg.getPlainBody() || '') : '';
      const strippedBody = stripQuotedReplyLines(rawBody);
      const optOut = isOptOutReply(strippedBody);
      const snippet = strippedBody.replace(/\s+/g, ' ').trim().substring(0, 140);

      recordOutcome(fromEmail, optOut, snippet, hasOutreachContext);
      for (let r = 0; r < threadOutboundRecipients.length; r++) {
        recordOutcome(threadOutboundRecipients[r], optOut, snippet, true);
      }
    }
  }

  let totalUnsubscribed = 0;
  let totalReplied = 0;

  tabs.forEach((tabName) => {
    const sheet = ss.getSheetByName(tabName);
    if (!sheet) return;

    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return;

    for (let r = 1; r < data.length; r++) {
      const email = String(data[r][3] || '')
        .trim()
        .toLowerCase();
      if (!email || !senderOutcomes[email]) continue;

      const outcome = senderOutcomes[email];
      const rowIndex = r + 1;
      const currentStatus = String(data[r][0] || '')
        .trim()
        .toUpperCase();

      if (outcome.classification === 'UNSUBSCRIBED') {
        const canUnsubscribe =
          currentStatus !== 'UNSUBSCRIBED' &&
          (OUTREACH_UNSUBSCRIBABLE_STATUSES.indexOf(currentStatus) !== -1 ||
            outcome.fromOutreachThread);
        if (canUnsubscribe) {
          sheet.getRange(rowIndex, 1).setValue('UNSUBSCRIBED');
          data[r][0] = 'UNSUBSCRIBED';
          sheet
            .getRange(rowIndex, 10)
            .setValue(sanitizeCellValue('UNSUBSCRIBED: ' + outcome.snippet));
          totalUnsubscribed++;
          Logger.log('Marked UNSUBSCRIBED in ' + tabName + ' for: ' + email);
        }
      } else if (outcome.classification === 'REPLIED') {
        // Restrict REPLIED transitions strictly to SENT or FALLBACK_SENT rows
        if (REPLY_ELIGIBLE_STATUSES.indexOf(currentStatus) !== -1) {
          sheet.getRange(rowIndex, 1).setValue('REPLIED');
          data[r][0] = 'REPLIED';
          sheet.getRange(rowIndex, 10).setValue(sanitizeCellValue('REPLIED: ' + outcome.snippet));
          totalReplied++;
          Logger.log('Marked REPLIED in ' + tabName + ' for: ' + email);
        }
      }
    }
  });

  safeSpreadsheetFlush();
  Logger.log(
    'Reply & opt-out scan complete. Unsubscribed: ' +
      totalUnsubscribed +
      ', Replied: ' +
      totalReplied
  );
  return { unsubscribed: totalUnsubscribed, replied: totalReplied };
}

/**
 * 🔍 AUTOMATED BOUNCE DETECTION:
 * Paginates Gmail inbox for Delivery Status Notifications (Failure),
 * distinguishes 5xx hard bounces from 4xx transient soft bounces,
 * protects terminal statuses (UNSUBSCRIBED, FALLBACK_SENT, REPLIED, BOUNCED),
 * and updates the Sheet accordingly.
 */
function detectAndMarkBounces(startTimeMs) {
  const effectiveStartTimeMs =
    typeof startTimeMs === 'number' && Number.isFinite(startTimeMs) ? startTimeMs : Date.now();
  const ss = getTargetSpreadsheet();
  const tabs = [OUTREACH_TAB_ES, OUTREACH_TAB_EN];
  let totalBouncedFound = 0;
  let totalSoftBounces = 0;

  // Search recent English, Spanish, Exchange, M365, and Proofpoint failure notices (past 14 days)
  const query =
    '(from:mailer-daemon OR from:postmaster) ' +
    'subject:("Delivery Status Notification (Failure)" OR "Undelivered Mail Returned to Sender" OR "Mail delivery failed" OR "Address not found" OR "Undeliverable:" OR "Returned mail" OR "No se ha podido entregar" OR "No se pudo entregar" OR "No se puede entregar" OR "Error en la entrega" OR "Fallo en la entrega") ' +
    'newer_than:14d';
  const threads = paginateGmailSearch(query, effectiveStartTimeMs);

  if (threads.length === 0) {
    if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
      safeSpreadsheetFlush();
    }
    Logger.log('No delivery failure emails found in Gmail.');
    return { bounced: 0, softBounced: 0 };
  }

  const parsedMessages = [];
  for (let t = 0; t < threads.length; t++) {
    if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
      break;
    }
    const messages = threads[t].getMessages();
    for (let m = 0; m < messages.length; m++) {
      const msg = messages[m];
      const rawBody =
        typeof msg.getPlainBody === 'function' ? String(msg.getPlainBody() || '') : '';
      const severity = classifyBounceSeverity(msg, rawBody);
      parsedMessages.push({
        bouncedEmails: extractBouncedEmailsFromMessage(msg),
        severity: severity,
        failureReason: extractBounceFailureReason(msg, rawBody, severity),
      });
    }
  }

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

    parsedMessages.forEach(({ bouncedEmails, severity, failureReason }) => {
      for (const targetEmail in emailToRows) {
        if (!bouncedEmails.has(targetEmail)) continue;

        const rowIndices = emailToRows[targetEmail];
        for (let i = 0; i < rowIndices.length; i++) {
          const rowIndex = rowIndices[i];
          const currentStatus = String(data[rowIndex - 1][0] || '')
            .trim()
            .toUpperCase();

          // Protect terminal statuses from status or note overwrites
          if (BOUNCE_PROTECTED_STATUSES.indexOf(currentStatus) !== -1) {
            continue;
          }

          if (severity === 'soft') {
            const existingNote = String(data[rowIndex - 1][9] || '').trim();
            const softNote = 'SOFT_BOUNCE (4xx): ' + failureReason;
            if (!existingNote.includes(softNote)) {
              const updatedNote = sanitizeCellValue(
                existingNote ? existingNote + ' | ' + softNote : softNote
              );
              sheet.getRange(rowIndex, 10).setValue(updatedNote);
              data[rowIndex - 1][9] = updatedNote;
              totalSoftBounces++;
              Logger.log('Logged 4xx soft bounce in ' + tabName + ' for: ' + targetEmail);
            }
            continue;
          }

          sheet.getRange(rowIndex, 1).setValue('BOUNCED');
          data[rowIndex - 1][0] = 'BOUNCED';
          const hardNote = sanitizeCellValue(
            'BOUNCED: ' + failureReason + ' (Use Fallback Channel)'
          );
          sheet.getRange(rowIndex, 10).setValue(hardNote);
          data[rowIndex - 1][9] = hardNote;
          totalBouncedFound++;
          Logger.log('Marked BOUNCED in ' + tabName + ' for: ' + targetEmail);
        }
      }
    });
  });

  safeSpreadsheetFlush();
  Logger.log(
    'Bounce detection complete. Hard bounces marked: ' +
      totalBouncedFound +
      ', Soft bounces logged: ' +
      totalSoftBounces
  );
  return { bounced: totalBouncedFound, softBounced: totalSoftBounces };
}

/**
 * Returns true if the email uses a blocked primary prefix or a known parked domain.
 */
function isBlockedPrimaryEmail(email) {
  const clean = String(email || '')
    .trim()
    .toLowerCase();
  if (!STRICT_EMAIL_SYNTAX_REGEX.test(clean)) return true;
  const atIdx = clean.lastIndexOf('@');
  const localPart = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (BLOCKED_PRIMARY_EMAIL_PREFIXES.indexOf(localPart) !== -1) return true;
  if (KNOWN_PARKED_DOMAINS.indexOf(domain) !== -1) return true;
  return !isValidProspectEmail(clean);
}

/**
 * Resolves a validated categoryKey into its localized spreadsheet label.
 */
function resolveCategoryFromKey(categoryKey, domain, company, isSpanish) {
  const key = String(categoryKey || '')
    .trim()
    .toLowerCase();
  if (key === 'creator') {
    return {
      key: 'creator',
      label: isSpanish ? 'Creador / Podcast / Newsletter' : 'Creator / Podcast / Newsletter',
    };
  }
  if (key === 'fantasy') {
    return {
      key: 'fantasy',
      label: isSpanish ? 'Fantasy & Alineaciones' : 'Fantasy Football',
    };
  }
  if (key === 'enterprise_scores') {
    return {
      key: 'enterprise_scores',
      label: isSpanish ? 'Scores & Datos' : 'Live Scores & Stats',
    };
  }
  if (key === 'editorial') {
    return {
      key: 'editorial',
      label: isSpanish ? 'Medio Deportivo / Web' : 'Sports Media / Web',
    };
  }
  return detectProspectCategory(domain, company, '', isSpanish);
}

/**
 * Extracts all normalized domains and lowercase recipient emails across both EN and ES tabs
 * so external discovery runners can deduplicate before scanning or pushing.
 */
function listExistingDomainsAndEmails(ss) {
  const spreadsheet = ss || getTargetSpreadsheet();
  const domainSet = new Set();
  const emailSet = new Set();
  const tabs = [OUTREACH_TAB_ES, OUTREACH_TAB_EN];
  const urlHostRegex = /https?:\/\/([^\s/"'<>?#]+)/gi;

  for (let t = 0; t < tabs.length; t++) {
    const sheet = spreadsheet.getSheetByName(tabs[t]);
    if (!sheet) continue;
    const data = sheet.getDataRange().getValues();
    for (let r = 1; r < data.length; r++) {
      const row = data[r];
      const email = String(row[3] || '')
        .trim()
        .toLowerCase();
      if (email && email.includes('@')) {
        emailSet.add(email);
        const emailDom = email.split('@')[1];
        try {
          domainSet.add(validateAndNormalizeDomain(emailDom));
        } catch (err) {}
      }

      const fallbackText = String(row[5] || '');
      let match;
      urlHostRegex.lastIndex = 0;
      while ((match = urlHostRegex.exec(fallbackText)) !== null) {
        try {
          domainSet.add(validateAndNormalizeDomain(match[1]));
        } catch (err) {}
      }
    }
  }

  return {
    domains: Array.from(domainSet).sort(),
    emails: Array.from(emailSet).sort(),
  };
}

/**
 * Ingests a batch of pre-verified prospect payloads from the scheduled discovery runner.
 * Enforces domain validation, cross-tab domain & email deduplication, SUPPRESSED_SEND_STATUSES,
 * blocked-prefix filtering, UTM-tagged bilingual pitch generation, and READY vs PENDING_REVIEW
 * vs NEEDS_FALLBACK status routing.
 */
function ingestVerifiedProspects(prospects, defaultIsSpanish) {
  if (!Array.isArray(prospects)) {
    throw new Error('Invalid prospects payload: expected an array');
  }

  const lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(LOCK_WAIT_MS)) {
    throw new Error('Could not acquire script lock for prospect ingestion; retry shortly');
  }

  try {
    const ss = getTargetSpreadsheet();
    const suppressedRecipients = buildSuppressedRecipientsMap(ss);
    const existingSnapshot = listExistingDomainsAndEmails(ss);
    const existingDomains = new Set(existingSnapshot.domains);
    const existingEmails = new Set(existingSnapshot.emails);
    const batchDomains = new Set();
    const batchEmails = new Set();

    const limit = Math.min(prospects.length, MAX_INGEST_BATCH_SIZE);
    const truncatedCount = Math.max(0, prospects.length - limit);

    const summary = {
      insertedReady: 0,
      insertedPendingReview: 0,
      insertedNeedsFallback: 0,
      skippedDuplicate: 0,
      skippedSuppressed: 0,
      rejectedInvalid: 0,
      truncatedCount: truncatedCount,
      truncated: truncatedCount > 0,
      details: [],
    };

    const pendingRowsByTab = Object.create(null);

    for (let i = 0; i < limit; i++) {
      const item = prospects[i];
      if (!item || typeof item !== 'object') {
        summary.rejectedInvalid++;
        continue;
      }

      let domain;
      try {
        domain = validateAndNormalizeDomain(item.domain);
      } catch (err) {
        summary.rejectedInvalid++;
        summary.details.push({
          domain: String(item.domain || ''),
          status: 'rejected_invalid_domain',
        });
        continue;
      }

      if (item.parked === true || KNOWN_PARKED_DOMAINS.indexOf(domain) !== -1) {
        summary.rejectedInvalid++;
        summary.details.push({ domain: domain, status: 'rejected_parked' });
        continue;
      }

      if (batchDomains.has(domain) || existingDomains.has(domain)) {
        summary.skippedDuplicate++;
        summary.details.push({ domain: domain, status: 'skipped_duplicate_domain' });
        continue;
      }

      const rawEmail = String(item.email || '')
        .trim()
        .toLowerCase();
      let primaryEmail = '';
      let blockedEmailNote = '';

      if (rawEmail) {
        if (suppressedRecipients.has(rawEmail)) {
          summary.skippedSuppressed++;
          summary.details.push({ domain: domain, email: rawEmail, status: 'skipped_suppressed' });
          continue;
        }
        if (existingEmails.has(rawEmail) || batchEmails.has(rawEmail)) {
          summary.skippedDuplicate++;
          summary.details.push({
            domain: domain,
            email: rawEmail,
            status: 'skipped_duplicate_email',
          });
          continue;
        }
        if (isBlockedPrimaryEmail(rawEmail)) {
          blockedEmailNote = 'Blocked/invalid primary inbox rejected (' + rawEmail + ')';
        } else {
          primaryEmail = rawEmail;
        }
      }

      let isSpanish;
      if (typeof item.isSpanish === 'boolean') {
        isSpanish = item.isSpanish;
      } else if (typeof item.language === 'string') {
        isSpanish = item.language.trim().toLowerCase() === 'es';
      } else {
        isSpanish = Boolean(defaultIsSpanish);
      }

      const tabName = isSpanish ? OUTREACH_TAB_ES : OUTREACH_TAB_EN;

      let company = String(item.company || '').trim();
      if (!company) {
        const label = domain.split('.')[0] || domain;
        company = label.charAt(0).toUpperCase() + label.slice(1);
      }

      const category = resolveCategoryFromKey(item.categoryKey, domain, company, isSpanish);
      const pitch = buildDynamicOutreachPitch({
        company: company,
        domain: domain,
        categoryKey: category.key,
        isSpanish: isSpanish,
      });

      const contactForm = String(item.contactForm || '').trim();
      const socials = item.socials && typeof item.socials === 'object' ? item.socials : {};
      let fallbackChannel = 'Web Form / Direct';
      let fallbackUrl = /^https?:\/\//i.test(contactForm) ? contactForm : 'https://' + domain;
      if (socials.twitter) {
        fallbackUrl += ' (Twitter: ' + String(socials.twitter).trim() + ')';
        fallbackChannel = contactForm ? 'Web Form / Twitter DM' : 'Twitter DM';
      } else if (socials.linkedin) {
        fallbackUrl += ' (LinkedIn: ' + String(socials.linkedin).trim() + ')';
        fallbackChannel = contactForm ? 'Web Form / LinkedIn' : 'LinkedIn';
      }

      const relevanceScore = Number(item.relevanceScore || 0);
      const mxVerified = item.mxVerified === true;
      const sourceTag = String(item.source || 'discovery').trim();

      let initialStatus;
      let notesLog;
      if (!primaryEmail) {
        initialStatus = 'NEEDS_FALLBACK';
        summary.insertedNeedsFallback++;
        notesLog =
          'Auto-discovered (' +
          sourceTag +
          ') from ' +
          domain +
          (blockedEmailNote ? ' — ' + blockedEmailNote : ' — No verified public email');
      } else if (mxVerified && relevanceScore >= MIN_READY_RELEVANCE_SCORE) {
        initialStatus = 'READY';
        summary.insertedReady++;
        notesLog =
          'Auto-discovered & MX-verified (' +
          sourceTag +
          ', score=' +
          relevanceScore +
          ') from ' +
          domain;
      } else {
        initialStatus = 'PENDING_REVIEW';
        summary.insertedPendingReview++;
        notesLog =
          'Auto-discovered (' +
          sourceTag +
          ', score=' +
          relevanceScore +
          ', mx=' +
          mxVerified +
          ') — Needs manual review';
      }

      if (!pendingRowsByTab[tabName]) {
        pendingRowsByTab[tabName] = [];
      }
      pendingRowsByTab[tabName].push(
        sanitizeRow([
          initialStatus,
          company,
          category.label,
          primaryEmail,
          fallbackChannel,
          fallbackUrl,
          pitch.subject,
          pitch.body,
          '',
          notesLog,
          '',
          '',
          '',
        ])
      );

      batchDomains.add(domain);
      existingDomains.add(domain);
      if (primaryEmail) {
        batchEmails.add(primaryEmail);
        existingEmails.add(primaryEmail);
      }
      summary.details.push({
        domain: domain,
        company: company,
        email: primaryEmail,
        tab: tabName,
        status: initialStatus,
      });
    }

    const tabsToWrite = [OUTREACH_TAB_ES, OUTREACH_TAB_EN];
    let statusRule = null;
    let wroteAny = false;

    for (let t = 0; t < tabsToWrite.length; t++) {
      const tabName = tabsToWrite[t];
      const rowsToAppend = pendingRowsByTab[tabName];
      if (!rowsToAppend || rowsToAppend.length === 0) continue;

      const isSpanishTab = tabName === OUTREACH_TAB_ES;
      let sheet = ss.getSheetByName(tabName);
      if (!sheet) {
        if (isSpanishTab) setupSpanishOutreachTab();
        else setupEnglishOutreachTab();
        sheet = ss.getSheetByName(tabName);
      }

      const startRow = sheet.getLastRow() + 1;
      sheet
        .getRange(startRow, 1, rowsToAppend.length, rowsToAppend[0].length)
        .setValues(rowsToAppend);
      if (!statusRule) {
        statusRule = SpreadsheetApp.newDataValidation()
          .requireValueInList(STATUS_OPTIONS, true)
          .build();
      }
      sheet.getRange(startRow, 1, rowsToAppend.length, 1).setDataValidation(statusRule);
      wroteAny = true;
    }

    if (wroteAny) {
      safeSpreadsheetFlush();
    }

    return summary;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Reads a tab-share configuration property (accepting 1..99 percent or 0.01..0.99 decimal).
 */
function getConfiguredShareFraction(propertyName, defaultPct) {
  const fallback = Math.min(99, Math.max(1, defaultPct)) / 100;
  try {
    const props = PropertiesService.getScriptProperties();
    const raw = props ? props.getProperty(propertyName) : null;
    if (raw === null || raw === undefined || String(raw).trim() === '') {
      return fallback;
    }
    const parsed = parseFloat(String(raw).trim());
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return fallback;
    }
    if (parsed > 0 && parsed < 1) {
      return Math.min(0.99, Math.max(0.01, parsed));
    }
    if (parsed >= 1 && parsed <= 99) {
      return parsed / 100;
    }
    return fallback;
  } catch (err) {
    return fallback;
  }
}

/**
 * Parses a sheet "Sent Timestamp" cell value (Date, ISO string, or epoch ms) into epoch ms.
 * Returns null when the timestamp is absent or unparseable.
 */
function parseSentTimestampMs(rawValue) {
  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return null;
  }
  if (rawValue instanceof Date) {
    const ms = rawValue.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof rawValue === 'number') {
    return Number.isFinite(rawValue) ? rawValue : null;
  }
  const trimmed = String(rawValue).trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Evaluates the rolling email-only bounce-rate circuit breaker across both outreach tabs.
 * Excludes manual FALLBACK_SENT rows and filters by Sent Timestamp over a rolling day window
 * (falling back to the latest N dispatched email rows when timestamps are absent).
 * Pauses automatic sending when hard bounces exceed the configured rate or single-run burst cap.
 */
function evaluateBounceCircuitBreaker(ss, runHardBounces) {
  const spreadsheet = ss || getTargetSpreadsheet();
  const maxBounceRatePct = getConfiguredIntProperty(
    BOUNCE_RATE_MAX_PCT_PROPERTY,
    DEFAULT_BOUNCE_RATE_MAX_PCT,
    1
  );
  const minSample = getConfiguredIntProperty(
    BOUNCE_MIN_SAMPLE_PROPERTY,
    DEFAULT_BOUNCE_MIN_SAMPLE,
    1
  );
  const maxRunBounces = getConfiguredIntProperty(
    BOUNCE_RUN_MAX_PROPERTY,
    DEFAULT_BOUNCE_RUN_MAX,
    1
  );
  const windowDays = getConfiguredIntProperty(
    BOUNCE_WINDOW_DAYS_PROPERTY,
    DEFAULT_BOUNCE_WINDOW_DAYS,
    1
  );
  const windowMaxRows = getConfiguredIntProperty(
    BOUNCE_WINDOW_MAX_ROWS_PROPERTY,
    DEFAULT_BOUNCE_WINDOW_MAX_ROWS,
    1
  );

  const cutoffMs = Date.now() - windowDays * 24 * 60 * 60 * 1000;
  const tabs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES];
  const timestampedRows = [];
  const untimestampedByTab = [];

  for (let t = 0; t < tabs.length; t++) {
    const sheet = spreadsheet.getSheetByName(tabs[t]);
    if (!sheet) continue;
    const data = sheet.getDataRange().getValues();
    const tabUntimestamped = [];
    for (let r = 1; r < data.length; r++) {
      const status = String(data[r][0] || '')
        .trim()
        .toUpperCase();
      if (EMAIL_DISPATCHED_STATUSES.indexOf(status) === -1) continue;
      const sentTsMs = parseSentTimestampMs(data[r][8]);
      if (sentTsMs !== null) {
        timestampedRows.push({ status: status, sentTsMs: sentTsMs });
      } else {
        tabUntimestamped.push(status);
      }
    }
    if (tabUntimestamped.length > 0) {
      untimestampedByTab.push(tabUntimestamped);
    }
  }

  let bouncedCount = 0;
  let totalDispatched = 0;
  let windowMode = 'rolling_days';

  if (timestampedRows.length > 0) {
    for (let i = 0; i < timestampedRows.length; i++) {
      if (timestampedRows[i].sentTsMs < cutoffMs) continue;
      totalDispatched++;
      if (timestampedRows[i].status === 'BOUNCED') {
        bouncedCount++;
      }
    }
  } else {
    windowMode = 'latest_rows';
    // Fallback when Sent Timestamp is absent: select up to windowMaxRows latest rows fairly from tab tails
    const cursors = untimestampedByTab.map((rows) => rows.length - 1);
    while (totalDispatched < windowMaxRows) {
      let advanced = false;
      for (let t = 0; t < untimestampedByTab.length && totalDispatched < windowMaxRows; t++) {
        if (cursors[t] >= 0) {
          const status = untimestampedByTab[t][cursors[t]];
          cursors[t]--;
          totalDispatched++;
          if (status === 'BOUNCED') {
            bouncedCount++;
          }
          advanced = true;
        }
      }
      if (!advanced) break;
    }
  }

  const bounceRatePct =
    totalDispatched > 0 ? Math.round((bouncedCount / totalDispatched) * 10000) / 100 : 0;
  const recentRunBounces = Math.max(0, Number(runHardBounces || 0));
  const rateTripped = totalDispatched >= minSample && bounceRatePct >= maxBounceRatePct;
  const runBurstTripped = recentRunBounces >= maxRunBounces;

  return {
    tripped: rateTripped || runBurstTripped,
    reason: runBurstTripped ? 'run_bounce_burst' : rateTripped ? 'bounce_rate_exceeded' : 'ok',
    bouncedCount: bouncedCount,
    totalDispatched: totalDispatched,
    bounceRatePct: bounceRatePct,
    runHardBounces: recentRunBounces,
    maxBounceRatePct: maxBounceRatePct,
    minSample: minSample,
    maxRunBounces: maxRunBounces,
    windowDays: windowDays,
    windowMaxRows: windowMaxRows,
    windowMode: windowMode,
  };
}

/**
 * Dispatches a quota-safe, throttled bilingual batch across both Outreach - English and
 * Outreach - Spanish tabs with LockService, quota reserve, suppression map, jittered delays,
 * immediate SpreadsheetApp.flush(), and MAX_EXECUTION_MS budgeting.
 */
function sendDailyBilingualBatch(startTimeMs, maxSendsOverride) {
  const lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(LOCK_WAIT_MS)) {
    Logger.log('Daily bilingual send skipped: script lock unavailable.');
    return {
      sent: 0,
      sentEn: 0,
      sentEs: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'locked',
      remainingQuota: null,
    };
  }

  const startedAt = typeof startTimeMs === 'number' ? startTimeMs : Date.now();

  try {
    const ss = getTargetSpreadsheet();
    const complianceConfig = getOutreachComplianceConfig();
    if (!complianceConfig.isValid) {
      const configErrorMsg =
        'Blocked daily bilingual outreach send: missing or invalid required Script Properties (' +
        complianceConfig.missing.join(', ') +
        '). Configure OUTREACH_SENDER_NAME, OUTREACH_REPLY_TO, and OUTREACH_POSTAL_ADDRESS in Project Settings -> Script Properties.';
      Logger.log(configErrorMsg);
      return {
        sent: 0,
        sentEn: 0,
        sentEs: 0,
        skipped: 0,
        errors: 1,
        stoppedReason: 'missing_compliance_config',
        configError: configErrorMsg,
        missingProperties: complianceConfig.missing,
        remainingQuota: MailApp.getRemainingDailyQuota(),
      };
    }

    const configuredDailyCap = getConfiguredIntProperty(
      DAILY_SEND_CAP_PROPERTY,
      DEFAULT_DAILY_SEND_CAP,
      1
    );
    const dailyCap =
      typeof maxSendsOverride === 'number' && Number.isFinite(maxSendsOverride)
        ? Math.max(0, Math.min(configuredDailyCap, Math.floor(maxSendsOverride)))
        : configuredDailyCap;
    const quotaReserve = getConfiguredIntProperty(QUOTA_RESERVE_PROPERTY, DEFAULT_QUOTA_RESERVE, 0);
    const enShare = getConfiguredShareFraction(PER_TAB_SHARE_PROPERTY, DEFAULT_PER_TAB_SHARE_PCT);

    let remainingQuota = MailApp.getRemainingDailyQuota();
    if (dailyCap <= 0) {
      return {
        sent: 0,
        sentEn: 0,
        sentEs: 0,
        skipped: 0,
        errors: 0,
        stoppedReason: 'daily_cap',
        remainingQuota: remainingQuota,
      };
    }
    if (remainingQuota <= quotaReserve) {
      Logger.log(
        'Daily bilingual send stopped before starting: remaining quota (' +
          remainingQuota +
          ') <= reserve (' +
          quotaReserve +
          ').'
      );
      return {
        sent: 0,
        sentEn: 0,
        sentEs: 0,
        skipped: 0,
        errors: 0,
        stoppedReason: 'quota_reserve',
        remainingQuota: remainingQuota,
      };
    }

    const suppressedRecipients = buildSuppressedRecipientsMap(ss);

    const buildQueue = (tabName) => {
      const sheet = ss.getSheetByName(tabName);
      if (!sheet) return { tabName: tabName, sheet: null, rows: [], cursor: 0, sent: 0 };
      const data = sheet.getDataRange().getValues();
      const rows = [];
      for (let i = 1; i < data.length; i++) {
        const row = data[i];
        const status = String(row[0] || '')
          .trim()
          .toUpperCase();
        const recipient = String(row[3] || '').trim();
        if (status === 'READY' && recipient && recipient.includes('@')) {
          rows.push({
            rowIndex: i + 1,
            company: row[1],
            recipient: recipient,
            subject: String(row[6] || '').trim(),
            body: String(row[7] || '').trim(),
          });
        }
      }
      return { tabName: tabName, sheet: sheet, rows: rows, cursor: 0, sent: 0 };
    };

    const enQueue = buildQueue(OUTREACH_TAB_EN);
    const esQueue = buildQueue(OUTREACH_TAB_ES);
    const targetEn = Math.min(dailyCap, Math.max(1, Math.round(dailyCap * enShare)));
    const targetEs = Math.max(0, dailyCap - targetEn);

    let totalSent = 0;
    let skippedCount = 0;
    let errorCount = 0;
    let stoppedReason = 'completed';
    let turnIndex = 0;

    while (totalSent < dailyCap) {
      const enHasMore = enQueue.cursor < enQueue.rows.length;
      const esHasMore = esQueue.cursor < esQueue.rows.length;
      if (!enHasMore && !esHasMore) {
        break;
      }

      if (Date.now() - startedAt >= MAX_EXECUTION_MS) {
        stoppedReason = 'time_limit';
        break;
      }

      // Interleave EN and ES tabs up to their per-tab share; allow spillover when one tab is empty
      let chosen = null;
      const enEligible = enHasMore && (enQueue.sent < targetEn || !esHasMore);
      const esEligible = esHasMore && (esQueue.sent < targetEs || !enHasMore);

      if (enEligible && esEligible) {
        chosen = turnIndex % 2 === 0 ? enQueue : esQueue;
        turnIndex++;
      } else if (enEligible) {
        chosen = enQueue;
      } else if (esEligible) {
        chosen = esQueue;
      } else {
        // Both tabs met their individual share; spill over to whichever still has READY rows
        chosen = enHasMore ? enQueue : esQueue;
      }

      const item = chosen.rows[chosen.cursor++];
      const normalizedRecipient = item.recipient.toLowerCase();

      if (suppressedRecipients.has(normalizedRecipient)) {
        const matchInfo = suppressedRecipients.get(normalizedRecipient);
        const dedupeNote =
          'Skipped duplicate recipient: already marked ' +
          matchInfo.status +
          ' in ' +
          matchInfo.tab;
        chosen.sheet.getRange(item.rowIndex, 1).setValue('SKIP');
        chosen.sheet.getRange(item.rowIndex, 10).setValue(sanitizeCellValue(dedupeNote));
        safeSpreadsheetFlush();
        skippedCount++;
        continue;
      }

      if (!item.subject || !item.body) {
        const missingFields =
          !item.subject && !item.body ? 'subject and body' : !item.subject ? 'subject' : 'body';
        errorCount++;
        chosen.sheet.getRange(item.rowIndex, 1).setValue('ERROR');
        chosen.sheet
          .getRange(item.rowIndex, 10)
          .setValue(sanitizeCellValue('Blocked send: blank email ' + missingFields));
        safeSpreadsheetFlush();
        continue;
      }

      remainingQuota = MailApp.getRemainingDailyQuota();
      if (remainingQuota <= quotaReserve) {
        stoppedReason = 'quota_reserve';
        break;
      }

      try {
        const isSpanishChosen = chosen.tabName === OUTREACH_TAB_ES;
        const compliantBody = ensureOutboundBodyCompliance(
          item.body,
          isSpanishChosen,
          complianceConfig
        );
        const threadId = sendInitialEmailAndCaptureThreadId(
          item.recipient,
          item.subject,
          compliantBody,
          {
            name: complianceConfig.senderName,
            replyTo: complianceConfig.replyTo,
          }
        );

        const sentAtMs = Date.now();
        const nextActionDate = computeNextActionDateIso(sentAtMs, FOLLOWUP_DELAY_DAYS);
        chosen.sheet.getRange(item.rowIndex, 1).setValue('SENT');
        chosen.sheet.getRange(item.rowIndex, 9).setValue(new Date(sentAtMs).toISOString());
        chosen.sheet
          .getRange(item.rowIndex, 10)
          .setValue('Successfully dispatched via daily auto-send');
        chosen.sheet.getRange(item.rowIndex, COL_THREAD_ID).setValue(sanitizeCellValue(threadId));
        chosen.sheet.getRange(item.rowIndex, COL_FOLLOWUP_STAGE).setValue(1);
        chosen.sheet.getRange(item.rowIndex, COL_NEXT_ACTION_DATE).setValue(nextActionDate);
        safeSpreadsheetFlush();

        chosen.sent++;
        totalSent++;
        suppressedRecipients.set(normalizedRecipient, { status: 'SENT', tab: chosen.tabName });
        Logger.log(
          'Daily auto-send dispatched [' +
            chosen.tabName +
            '] to: ' +
            item.recipient +
            ' (' +
            item.company +
            ')'
        );

        if (totalSent >= dailyCap) {
          stoppedReason = 'daily_cap';
          break;
        }

        if (Date.now() - startedAt < MAX_EXECUTION_MS) {
          Utilities.sleep(getRandomSendDelayMs());
        }
      } catch (err) {
        errorCount++;
        chosen.sheet.getRange(item.rowIndex, 1).setValue('ERROR');
        chosen.sheet
          .getRange(item.rowIndex, 10)
          .setValue(sanitizeCellValue(err.message || String(err)));
        safeSpreadsheetFlush();
        Logger.log('Daily auto-send error for ' + item.recipient + ': ' + err);
      }
    }

    remainingQuota = MailApp.getRemainingDailyQuota();
    return {
      sent: totalSent,
      sentEn: enQueue.sent,
      sentEs: esQueue.sent,
      skipped: skippedCount,
      errors: errorCount,
      stoppedReason: stoppedReason,
      remainingQuota: remainingQuota,
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * ⏰ Daily orchestrated outreach pipeline:
 * 1. Runs scanRepliesAndOptOuts() first so opt-outs and replies are suppressed immediately.
 * 2. Runs detectAndMarkBounces() second so bounced addresses are suppressed immediately.
 * 3. Checks OUTREACH_AUTO_SEND_ENABLED kill-switch (defaults to false).
 * 4. Checks the bounce-rate circuit breaker.
 * 5. Dispatches a quota-safe throttled batch across both EN and ES tabs.
 */
function runDailyOutreachPipeline() {
  const startTimeMs = Date.now();
  const replies = scanRepliesAndOptOuts(startTimeMs);
  const bounces = detectAndMarkBounces(startTimeMs);
  const autoSendEnabled = getConfiguredBoolProperty(AUTO_SEND_ENABLED_PROPERTY, false);

  if (!autoSendEnabled) {
    const remainingQuota = MailApp.getRemainingDailyQuota();
    Logger.log(
      'Daily outreach pipeline complete (auto-send disabled). Unsubscribed: ' +
        replies.unsubscribed +
        ', Replied: ' +
        replies.replied +
        ', Bounced: ' +
        bounces.bounced +
        ', RemainingQuota: ' +
        remainingQuota
    );
    return {
      replies: replies,
      bounces: bounces,
      autoSendEnabled: false,
      circuitBreaker: null,
      sent: 0,
      sentEn: 0,
      sentEs: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'auto_send_disabled',
      remainingQuota: remainingQuota,
    };
  }

  const ss = getTargetSpreadsheet();
  const circuitBreaker = evaluateBounceCircuitBreaker(ss, bounces.bounced || 0);
  if (circuitBreaker.tripped) {
    const remainingQuota = MailApp.getRemainingDailyQuota();
    Logger.log(
      'Daily outreach pipeline PAUSED by bounce circuit breaker (' +
        circuitBreaker.reason +
        '): rate=' +
        circuitBreaker.bounceRatePct +
        '% (' +
        circuitBreaker.bouncedCount +
        '/' +
        circuitBreaker.totalDispatched +
        '), runBounces=' +
        circuitBreaker.runHardBounces
    );
    return {
      replies: replies,
      bounces: bounces,
      autoSendEnabled: true,
      circuitBreaker: circuitBreaker,
      sent: 0,
      sentEn: 0,
      sentEs: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'bounce_circuit_breaker',
      remainingQuota: remainingQuota,
    };
  }

  if (Date.now() - startTimeMs >= MAX_EXECUTION_MS) {
    const remainingQuota = MailApp.getRemainingDailyQuota();
    Logger.log(
      'Daily outreach pipeline skipped batch send: execution time budget reached (' +
        (Date.now() - startTimeMs) +
        'ms >= ' +
        MAX_EXECUTION_MS +
        'ms).'
    );
    return {
      replies: replies,
      bounces: bounces,
      autoSendEnabled: true,
      circuitBreaker: circuitBreaker,
      sent: 0,
      sentEn: 0,
      sentEs: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'time_limit',
      remainingQuota: remainingQuota,
    };
  }

  const dailyCap = getConfiguredIntProperty(DAILY_SEND_CAP_PROPERTY, DEFAULT_DAILY_SEND_CAP, 1);
  const followupEnabled = getConfiguredBoolProperty(FOLLOWUP_ENABLED_PROPERTY, false);

  let followups = {
    sent: 0,
    sentEn: 0,
    sentEs: 0,
    skipped: 0,
    errors: 0,
    stoppedReason: followupEnabled ? 'skipped' : 'followup_disabled',
    remainingQuota: MailApp.getRemainingDailyQuota(),
  };

  if (followupEnabled) {
    followups = sendDueFollowUps({
      startTimeMs: startTimeMs,
      maxSends: dailyCap,
      bypassGate: false,
      showAlert: false,
    });
  }

  const remainingDailyCap = Math.max(0, dailyCap - (followups.sent || 0));
  let batch;
  if (Date.now() - startTimeMs >= MAX_EXECUTION_MS) {
    batch = {
      sent: 0,
      sentEn: 0,
      sentEs: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'time_limit',
      remainingQuota: MailApp.getRemainingDailyQuota(),
    };
  } else if (remainingDailyCap <= 0) {
    batch = {
      sent: 0,
      sentEn: 0,
      sentEs: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'daily_cap',
      remainingQuota: MailApp.getRemainingDailyQuota(),
    };
  } else {
    batch = sendDailyBilingualBatch(startTimeMs, remainingDailyCap);
  }

  Logger.log(
    'Daily outreach pipeline complete. Sent: ' +
      batch.sent +
      ' (EN: ' +
      batch.sentEn +
      ', ES: ' +
      batch.sentEs +
      '), FollowUps: ' +
      followups.sent +
      ' (EN: ' +
      followups.sentEn +
      ', ES: ' +
      followups.sentEs +
      '), Skipped: ' +
      batch.skipped +
      ', Errors: ' +
      batch.errors +
      ', StoppedReason: ' +
      batch.stoppedReason +
      ', RemainingQuota: ' +
      batch.remainingQuota
  );
  return {
    replies: replies,
    bounces: bounces,
    autoSendEnabled: true,
    followupEnabled: followupEnabled,
    circuitBreaker: circuitBreaker,
    followups: followups,
    sent: batch.sent,
    sentEn: batch.sentEn,
    sentEs: batch.sentEs,
    skipped: batch.skipped,
    errors: batch.errors,
    stoppedReason: batch.stoppedReason,
    remainingQuota: batch.remainingQuota,
  };
}

/**
 * Builds a Set of normalized lowercase recipient emails across both tabs that must NEVER
 * receive an automated follow-up (REPLIED, BOUNCED, UNSUBSCRIBED, FALLBACK_SENT, SKIP,
 * or any recipient that already reached Follow-Up Stage >= 2).
 */
function buildFollowUpBlockedRecipientsSet(ss) {
  const blocked = new Set();
  const tabs = [OUTREACH_TAB_ES, OUTREACH_TAB_EN];

  for (let t = 0; t < tabs.length; t++) {
    const tabSheet = ss.getSheetByName(tabs[t]);
    if (!tabSheet) continue;
    const data = tabSheet.getDataRange().getValues();
    for (let r = 1; r < data.length; r++) {
      const row = data[r];
      const status = String(row[0] || '')
        .trim()
        .toUpperCase();
      const email = String(row[3] || '')
        .trim()
        .toLowerCase();
      if (!email) continue;
      const stage = parseInt(String(row[COL_FOLLOWUP_STAGE - 1] || '').trim(), 10);
      if (
        FOLLOWUP_BLOCKED_STATUSES.indexOf(status) !== -1 ||
        (Number.isFinite(stage) && stage >= MAX_FOLLOWUP_STAGE)
      ) {
        blocked.add(email);
      }
    }
  }

  return blocked;
}

/**
 * Inspects a GmailThread and returns true if it contains zero messages, an unidentifiable
 * sender, any bounce daemon message, or any non-draft message from an external sender.
 */
function threadHasExternalOrBounceMessage(thread, selfAddresses) {
  if (!thread || typeof thread.getMessages !== 'function') {
    return true;
  }
  const messages = thread.getMessages() || [];
  if (messages.length === 0) {
    return true;
  }

  let sawSelfMessage = false;
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg) continue;
    if (typeof msg.isDraft === 'function' && msg.isDraft()) {
      continue;
    }
    const fromRaw = typeof msg.getFrom === 'function' ? msg.getFrom() : '';
    const fromEmail = extractEmailAddress(fromRaw);
    if (!fromEmail) {
      return true;
    }
    if (/^(?:mailer-daemon|postmaster)@/i.test(fromEmail)) {
      return true;
    }
    if (!selfAddresses.has(fromEmail)) {
      return true;
    }
    sawSelfMessage = true;
  }

  return !sawSelfMessage;
}

/**
 * Builds a concise localized EN or ES 7-day in-thread follow-up body containing
 * the required opt-out and compliance footer.
 */
function buildFollowUpReplyBody(company, isSpanish, complianceConfig) {
  const cleanCompany = String(company || '').trim();
  const greetingName = cleanCompany ? cleanCompany : isSpanish ? 'equipo' : 'there';
  const signoffName = (complianceConfig && complianceConfig.senderName) || 'Playmaker Team';

  let baseBody;
  if (isSpanish) {
    baseBody =
      'Hola equipo de ' +
      greetingName +
      ',\n\n' +
      'Solo quería dar un breve toque por si mi correo anterior quedó enterrado esta semana. ' +
      'Si os encaja probar un enlace directo a los 12 retos diarios gratuitos de fútbol en Playmaker ' +
      '(' +
      PLAYMAKER_URL_ES +
      ') con vuestra comunidad, estaré encantado de compartir más detalles.\n\n' +
      'Un saludo,\n' +
      signoffName;
  } else {
    baseBody =
      'Hi ' +
      greetingName +
      ' team,\n\n' +
      'Just floating this back to the top of your inbox in case it got buried this week. ' +
      'If sharing a free daily football trivia link from Playmaker (' +
      PLAYMAKER_URL_EN +
      ') could be a fun fit for your audience, I would be glad to send over any details.\n\n' +
      'Best regards,\n' +
      signoffName;
  }

  return ensureOutboundBodyCompliance(baseBody, isSpanish, complianceConfig);
}

/**
 * 🔁 Sends at most one compliant 7-day in-thread follow-up reply to eligible stage-1 SENT rows
 * across both outreach tabs, sharing daily cap, quota reserve, MAX_EXECUTION_MS, and LockService.
 */
function sendDueFollowUps(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const bypassGate = opts.bypassGate === true;
  const showAlert = opts.showAlert === true;
  const startedAt =
    typeof opts.startTimeMs === 'number' && Number.isFinite(opts.startTimeMs)
      ? opts.startTimeMs
      : Date.now();

  if (!bypassGate && !getConfiguredBoolProperty(FOLLOWUP_ENABLED_PROPERTY, false)) {
    return {
      sent: 0,
      sentEn: 0,
      sentEs: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'followup_disabled',
      remainingQuota: MailApp.getRemainingDailyQuota(),
    };
  }

  const lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(LOCK_WAIT_MS)) {
    Logger.log('Follow-up pass skipped: script lock unavailable.');
    if (showAlert) {
      showUiAlertIfAvailable(
        'Follow-Up Pass Skipped',
        'Another outreach run is already active. Wait for it to finish before running follow-ups.'
      );
    }
    return {
      sent: 0,
      sentEn: 0,
      sentEs: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'locked',
      remainingQuota: null,
    };
  }

  try {
    const ss = getTargetSpreadsheet();
    const complianceConfig = getOutreachComplianceConfig();
    if (!complianceConfig.isValid) {
      const configErrorMsg =
        'Blocked outreach follow-up send: missing or invalid required Script Properties (' +
        complianceConfig.missing.join(', ') +
        '). Configure OUTREACH_SENDER_NAME, OUTREACH_REPLY_TO, and OUTREACH_POSTAL_ADDRESS in Project Settings -> Script Properties.';
      Logger.log(configErrorMsg);
      if (showAlert) {
        showUiAlertIfAvailable('Follow-Up Configuration Error', configErrorMsg);
      }
      return {
        sent: 0,
        sentEn: 0,
        sentEs: 0,
        skipped: 0,
        errors: 1,
        stoppedReason: 'missing_compliance_config',
        configError: configErrorMsg,
        missingProperties: complianceConfig.missing,
        remainingQuota: MailApp.getRemainingDailyQuota(),
      };
    }

    const configuredDailyCap = getConfiguredIntProperty(
      DAILY_SEND_CAP_PROPERTY,
      DEFAULT_DAILY_SEND_CAP,
      1
    );
    const maxSends =
      typeof opts.maxSends === 'number' && Number.isFinite(opts.maxSends)
        ? Math.max(0, Math.min(configuredDailyCap, Math.floor(opts.maxSends)))
        : configuredDailyCap;
    const quotaReserve = getConfiguredIntProperty(QUOTA_RESERVE_PROPERTY, DEFAULT_QUOTA_RESERVE, 0);

    let remainingQuota = MailApp.getRemainingDailyQuota();
    if (maxSends <= 0) {
      return {
        sent: 0,
        sentEn: 0,
        sentEs: 0,
        skipped: 0,
        errors: 0,
        stoppedReason: 'daily_cap',
        remainingQuota: remainingQuota,
      };
    }

    if (remainingQuota <= quotaReserve) {
      Logger.log(
        'Follow-up pass stopped before starting: remaining quota (' +
          remainingQuota +
          ') <= reserve (' +
          quotaReserve +
          ').'
      );
      if (showAlert) {
        showUiAlertIfAvailable(
          'Follow-Up Pass Stopped',
          'Remaining Gmail quota (' +
            remainingQuota +
            ') is at or below reserve (' +
            quotaReserve +
            '). No follow-ups were sent.'
        );
      }
      return {
        sent: 0,
        sentEn: 0,
        sentEs: 0,
        skipped: 0,
        errors: 0,
        stoppedReason: 'quota_reserve',
        remainingQuota: remainingQuota,
      };
    }

    const selfAddresses = new Set();
    const senderEmail = getOutreachSenderEmail();
    if (senderEmail) selfAddresses.add(senderEmail);
    if (complianceConfig.replyTo) selfAddresses.add(complianceConfig.replyTo.toLowerCase());

    const blockedRecipients = buildFollowUpBlockedRecipientsSet(ss);
    const followedUpThisRun = new Set();
    const todayIso = formatIsoDateOnly(startedAt);
    const tabs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES];

    let totalSent = 0;
    let sentEn = 0;
    let sentEs = 0;
    let skippedCount = 0;
    let errorCount = 0;
    let stoppedReason = 'completed';

    for (let t = 0; t < tabs.length; t++) {
      if (stoppedReason !== 'completed') break;

      const tabName = tabs[t];
      const isSpanish = tabName === OUTREACH_TAB_ES;
      const sheet = ss.getSheetByName(tabName);
      if (!sheet) continue;

      const data = sheet.getDataRange().getValues();
      for (let r = 1; r < data.length; r++) {
        const row = data[r];
        const status = String(row[0] || '')
          .trim()
          .toUpperCase();
        if (status !== 'SENT') continue;

        const stage = parseInt(String(row[COL_FOLLOWUP_STAGE - 1] || '').trim(), 10);
        if (stage !== 1) continue;

        const threadId = String(row[COL_THREAD_ID - 1] || '')
          .replace(/^'/, '')
          .trim();
        if (!threadId) {
          skippedCount++;
          continue;
        }

        const nextActionIso = normalizeIsoDateOnly(row[COL_NEXT_ACTION_DATE - 1]);
        if (!nextActionIso || nextActionIso > todayIso) {
          continue;
        }

        const recipient = String(row[3] || '')
          .trim()
          .toLowerCase();
        if (!recipient || blockedRecipients.has(recipient) || followedUpThisRun.has(recipient)) {
          skippedCount++;
          continue;
        }

        if (Date.now() - startedAt >= MAX_EXECUTION_MS) {
          stoppedReason = 'time_limit';
          break;
        }

        if (totalSent >= maxSends) {
          stoppedReason = 'daily_cap';
          break;
        }

        remainingQuota = MailApp.getRemainingDailyQuota();
        if (remainingQuota <= quotaReserve) {
          stoppedReason = 'quota_reserve';
          break;
        }

        let thread = null;
        try {
          if (typeof GmailApp.getThreadById === 'function') {
            thread = GmailApp.getThreadById(threadId);
          }
        } catch (lookupErr) {
          Logger.log(
            'Follow-up skipped: GmailApp.getThreadById failed for ' + threadId + ': ' + lookupErr
          );
          thread = null;
        }

        if (!thread || threadHasExternalOrBounceMessage(thread, selfAddresses)) {
          skippedCount++;
          continue;
        }

        const rowIndex = r + 1;
        const company = String(row[1] || '').trim();
        try {
          const replyBody = buildFollowUpReplyBody(company, isSpanish, complianceConfig);
          thread.reply(replyBody, {
            name: complianceConfig.senderName,
            replyTo: complianceConfig.replyTo,
          });

          const sentAtMs = Date.now();
          const existingNotes = String(row[9] || '').trim();
          const followupNote =
            '[' + new Date(sentAtMs).toISOString() + '] Sent 7-day in-thread follow-up (stage 2)';
          const mergedNotes = existingNotes ? existingNotes + ' | ' + followupNote : followupNote;

          sheet.getRange(rowIndex, COL_FOLLOWUP_STAGE).setValue(MAX_FOLLOWUP_STAGE);
          sheet.getRange(rowIndex, COL_NEXT_ACTION_DATE).setValue('');
          sheet.getRange(rowIndex, 10).setValue(sanitizeCellValue(mergedNotes));
          safeSpreadsheetFlush();

          totalSent++;
          if (isSpanish) sentEs++;
          else sentEn++;
          followedUpThisRun.add(recipient);
          blockedRecipients.add(recipient);

          Logger.log(
            'Sent 7-day follow-up [' + tabName + '] to: ' + recipient + ' (thread=' + threadId + ')'
          );

          if (totalSent >= maxSends) {
            stoppedReason = 'daily_cap';
            break;
          }

          if (Date.now() - startedAt < MAX_EXECUTION_MS) {
            Utilities.sleep(getRandomSendDelayMs());
          }
        } catch (sendErr) {
          errorCount++;
          Logger.log('Error sending follow-up to ' + recipient + ': ' + sendErr);
        }
      }
    }

    remainingQuota = MailApp.getRemainingDailyQuota();
    if (showAlert) {
      showUiAlertIfAvailable(
        'Follow-Up Pass Complete',
        'Sent: ' +
          totalSent +
          ' (EN: ' +
          sentEn +
          ', ES: ' +
          sentEs +
          ')\nSkipped: ' +
          skippedCount +
          '\nErrors: ' +
          errorCount +
          '\nStopped: ' +
          stoppedReason +
          '\nRemaining Gmail quota: ' +
          remainingQuota
      );
    }

    return {
      sent: totalSent,
      sentEn: sentEn,
      sentEs: sentEs,
      skipped: skippedCount,
      errors: errorCount,
      stoppedReason: stoppedReason,
      remainingQuota: remainingQuota,
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 🔁 Sheets menu action: runs due 7-day follow-ups on demand with operator summary alert.
 */
function runManualDueFollowUps() {
  return sendDueFollowUps({ bypassGate: true, showAlert: true });
}

/**
 * Extracts the UTM-tagged Playmaker URL from an outreach Email Body, or synthesizes a
 * localized UTM-tagged fallback URL if none is present.
 */
function extractPlaymakerUtmUrlFromBody(emailBody, company, isSpanish) {
  const bodyStr = String(emailBody || '');
  const matches = bodyStr.match(/https:\/\/playmaker\.best[^\s)"'<>]*/gi) || [];
  let firstClean = '';
  for (let i = 0; i < matches.length; i++) {
    const cleaned = matches[i].replace(/[.,;:!?]+$/, '');
    if (!firstClean) firstClean = cleaned;
    if (/utm_source=/i.test(cleaned)) {
      return cleaned;
    }
  }
  if (firstClean) {
    return firstClean;
  }
  const routePath = isSpanish ? '/es/' : '/';
  const campaign = isSpanish ? OUTREACH_UTM_CAMPAIGN_ES : OUTREACH_UTM_CAMPAIGN_EN;
  return buildPlaymakerUtmUrl(routePath, normalizeProspectSlug(company, ''), campaign, 'fallback');
}

/**
 * Classifies a lead's fallback destination as 'social_dm' or 'web_form'.
 */
function classifyFallbackChannelType(fallbackChannel, fallbackUrl) {
  const combined = (String(fallbackChannel || '') + ' ' + String(fallbackUrl || '')).toLowerCase();
  const socialPattern =
    /\b(?:twitter|x\.com|instagram|linkedin|tiktok|discord|telegram|youtube|reddit|facebook|dm|social)\b|@[a-z0-9_]{2,}/i;
  if (socialPattern.test(combined)) {
    return 'social_dm';
  }
  return 'web_form';
}

/**
 * Generates localized EN or ES fallback outreach copy tailored to social DM vs web contact forms.
 */
function buildFallbackCopyForLead(lead) {
  const company = String((lead && lead.company) || '').trim() || 'Team';
  const category = String((lead && lead.category) || '').trim();
  const fallbackChannel = String((lead && lead.fallbackChannel) || '').trim();
  const fallbackUrl = String((lead && lead.fallbackUrl) || '').trim();
  const isSpanish = Boolean(lead && lead.isSpanish);
  const senderName =
    String((lead && lead.senderName) || '').trim() ||
    getConfiguredStringProperty(SENDER_NAME_PROPERTY) ||
    'Playmaker Team';

  const playmakerUrl = extractPlaymakerUtmUrlFromBody(lead && lead.emailBody, company, isSpanish);
  const channelType = classifyFallbackChannelType(fallbackChannel, fallbackUrl);

  if (channelType === 'social_dm') {
    const dmMessage = isSpanish
      ? '¡Hola ' +
        company +
        '! Creamos Playmaker, un arcade gratuito con 12 retos diarios de fútbol sin registro (Top Fichajes, Once Inicial, Pasaporte FC y más). ¿Os apetece probar un reto diario con vuestra comunidad? ' +
        playmakerUrl
      : 'Hey ' +
        company +
        "! We built Playmaker — a free, no-signup arcade of 12 daily football trivia games (Top Transfers, Lin'em Up, Passport FC & more). Would love to share a daily challenge link for your audience: " +
        playmakerUrl;
    return {
      channelType: channelType,
      playmakerUrl: playmakerUrl,
      subject: '',
      message: dmMessage,
      copyText: dmMessage,
    };
  }

  let subject;
  let message;
  if (isSpanish) {
    subject = 'Colaboración de trivia diaria de fútbol para ' + company + ' — Playmaker';
    message =
      'Hola equipo de ' +
      company +
      ',\n\n' +
      'Os escribimos porque vuestra cobertura' +
      (category ? ' (' + category + ')' : '') +
      ' encaja genial con Playmaker, un arcade gratuito y sin registro con 12 juegos diarios de trivia futbolera basados en datos verificados.\n\n' +
      'Cada reto se reinicia a las 00:00 UTC y genera resultados sin spoilers listos para compartir. Podéis probarlo aquí: ' +
      playmakerUrl +
      '\n\n' +
      '¿Podemos explorar incluir un enlace de reto diario para vuestra audiencia?\n\n' +
      'Un saludo,\n' +
      senderName;
  } else {
    subject = 'Daily football trivia partnership idea for ' + company + ' — Playmaker';
    message =
      'Hi ' +
      company +
      ' team,\n\n' +
      'Reaching out because your ' +
      (category ? category + ' ' : '') +
      'audience is a great match for Playmaker, a free, no-signup arcade of 12 daily football trivia puzzles powered by verified career and match data.\n\n' +
      'All 12 modes reset daily at 00:00 UTC with spoiler-free share grids. You can try it live here: ' +
      playmakerUrl +
      '\n\n' +
      'Would you be open to featuring a daily challenge link for your community?\n\n' +
      'Best regards,\n' +
      senderName;
  }

  const copyText = (isSpanish ? 'Asunto: ' : 'Subject: ') + subject + '\n\n' + message;
  return {
    channelType: channelType,
    playmakerUrl: playmakerUrl,
    subject: subject,
    message: message,
    copyText: copyText,
  };
}

/**
 * Collects all BOUNCED and NEEDS_FALLBACK rows across both English and Spanish outreach tabs
 * with generated localized fallback copy.
 */
function collectFallbackLeads(ss) {
  const targetSs = ss || getTargetSpreadsheet();
  const tabs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES];
  const byTab = Object.create(null);
  const items = [];
  let bouncedCount = 0;
  let needsFallbackCount = 0;
  const senderName = getConfiguredStringProperty(SENDER_NAME_PROPERTY) || 'Playmaker Team';

  for (let t = 0; t < tabs.length; t++) {
    const tabName = tabs[t];
    byTab[tabName] = [];
    const sheet = targetSs.getSheetByName(tabName);
    if (!sheet) continue;

    const isSpanish = tabName === OUTREACH_TAB_ES;
    const data = sheet.getDataRange().getValues();
    for (let r = 1; r < data.length; r++) {
      const row = data[r];
      const status = String(row[0] || '')
        .trim()
        .toUpperCase();
      if (status !== 'BOUNCED' && status !== 'NEEDS_FALLBACK') continue;

      if (status === 'BOUNCED') bouncedCount++;
      else needsFallbackCount++;

      const company = String(row[1] || '').trim();
      const category = String(row[2] || '').trim();
      const fallbackChannel = String(row[4] || '').trim();
      const fallbackUrl = String(row[5] || '').trim();
      const emailBody = String(row[7] || '');

      const generated = buildFallbackCopyForLead({
        company: company,
        category: category,
        fallbackChannel: fallbackChannel,
        fallbackUrl: fallbackUrl,
        emailBody: emailBody,
        isSpanish: isSpanish,
        senderName: senderName,
      });

      const entry = {
        tabName: tabName,
        rowIndex: r + 1,
        status: status,
        language: isSpanish ? 'ES' : 'EN',
        company: company,
        category: category,
        fallbackChannel: fallbackChannel,
        fallbackUrl: fallbackUrl,
        channelType: generated.channelType,
        playmakerUrl: generated.playmakerUrl,
        subject: generated.subject,
        message: generated.message,
        copyText: generated.copyText,
      };
      byTab[tabName].push(entry);
      items.push(entry);
    }
  }

  return {
    total: items.length,
    bouncedCount: bouncedCount,
    needsFallbackCount: needsFallbackCount,
    byTab: byTab,
    items: items,
  };
}

/**
 * 📋 Sheets menu action: writes/refreshes the 'Fallback Queue' tab with every BOUNCED and
 * NEEDS_FALLBACK lead across both tabs and ready-to-paste EN/ES copy, then displays a summary.
 */
function openFallbackCopySummary() {
  const ss = getTargetSpreadsheet();
  const collected = collectFallbackLeads(ss);

  let queueSheet = ss.getSheetByName(FALLBACK_QUEUE_TAB);
  if (!queueSheet) {
    queueSheet = ss.insertSheet(FALLBACK_QUEUE_TAB);
  } else if (typeof queueSheet.clearContents === 'function') {
    queueSheet.clearContents();
  }

  const queueHeaders = [
    'Tab',
    'Row',
    'Status',
    'Company / Entity',
    'Category',
    'Fallback Channel',
    'Fallback URL / Handle',
    'Channel Type',
    'Playmaker UTM URL',
    'Ready-to-Paste Copy',
  ];
  const rows = [queueHeaders];
  for (let i = 0; i < collected.items.length; i++) {
    const item = collected.items[i];
    rows.push(
      sanitizeRow([
        item.tabName,
        item.rowIndex,
        item.status,
        item.company,
        item.category,
        item.fallbackChannel,
        item.fallbackUrl,
        item.channelType,
        item.playmakerUrl,
        item.copyText,
      ])
    );
  }
  queueSheet.getRange(1, 1, rows.length, queueHeaders.length).setValues(rows);
  safeSpreadsheetFlush();

  showUiAlertIfAvailable(
    'Fallback Copy Summary Ready',
    'Found ' +
      collected.total +
      ' fallback leads (BOUNCED: ' +
      collected.bouncedCount +
      ', NEEDS_FALLBACK: ' +
      collected.needsFallbackCount +
      ').\n\nAll links and localized EN/ES copy were written to the "' +
      FALLBACK_QUEUE_TAB +
      '" tab. After sending manually, update each lead\'s status to FALLBACK_SENT.'
  );

  return {
    total: collected.total,
    bounced: collected.bouncedCount,
    needsFallback: collected.needsFallbackCount,
    sheetName: FALLBACK_QUEUE_TAB,
    items: collected.items,
  };
}

/**
 * Formats the weekly fallback digest email body grouped by tab (EN / ES).
 */
function formatWeeklyFallbackDigestBody(collected) {
  const lines = [
    'Playmaker Outreach — Weekly Fallback Digest',
    'Total actionable leads: ' +
      collected.total +
      ' (BOUNCED: ' +
      collected.bouncedCount +
      ', NEEDS_FALLBACK: ' +
      collected.needsFallbackCount +
      ')',
    'After contacting a partner manually, update their row status to FALLBACK_SENT.',
    '',
  ];

  const tabs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES];
  for (let t = 0; t < tabs.length; t++) {
    const tabName = tabs[t];
    const tabItems = collected.byTab[tabName] || [];
    if (tabItems.length === 0) continue;

    lines.push('========================================');
    lines.push(tabName + ' (' + tabItems.length + ')');
    lines.push('========================================');
    lines.push('');

    for (let i = 0; i < tabItems.length; i++) {
      const item = tabItems[i];
      lines.push(
        '[' +
          item.status +
          '] ' +
          item.company +
          ' (Row ' +
          item.rowIndex +
          (item.category ? ' — ' + item.category : '') +
          ')'
      );
      lines.push(
        'Channel: ' +
          (item.fallbackChannel || item.channelType) +
          ' | URL / Handle: ' +
          item.fallbackUrl
      );
      lines.push('Copy (' + item.language + ' — ' + item.channelType + '):');
      lines.push(item.copyText);
      lines.push('----------------------------------------');
      lines.push('');
    }
  }

  return lines.join('\n');
}

/**
 * 📅 Weekly digest function: emails the active script user a grouped list of all
 * BOUNCED and NEEDS_FALLBACK rows across both tabs with fallback URLs and ready-to-paste copy.
 */
function sendWeeklyFallbackDigest() {
  const ss = getTargetSpreadsheet();
  const collected = collectFallbackLeads(ss);

  if (collected.total === 0) {
    Logger.log('Weekly fallback digest skipped: no BOUNCED or NEEDS_FALLBACK leads found.');
    return {
      sent: false,
      reason: 'no_fallback_leads',
      total: 0,
      bounced: 0,
      needsFallback: 0,
    };
  }

  const recipientEmail =
    getOutreachSenderEmail() || getConfiguredStringProperty(REPLY_TO_PROPERTY).toLowerCase();
  if (!recipientEmail) {
    Logger.log('Weekly fallback digest skipped: could not determine active user email.');
    return {
      sent: false,
      reason: 'missing_recipient',
      total: collected.total,
      bounced: collected.bouncedCount,
      needsFallback: collected.needsFallbackCount,
    };
  }

  const subject =
    'Playmaker Weekly Fallback Digest: ' +
    collected.total +
    ' leads (' +
    collected.bouncedCount +
    ' BOUNCED, ' +
    collected.needsFallbackCount +
    ' NEEDS_FALLBACK)';
  const body = formatWeeklyFallbackDigestBody(collected);

  GmailApp.sendEmail(recipientEmail, subject, body);
  Logger.log(
    'Sent weekly fallback digest to ' + recipientEmail + ' (' + collected.total + ' leads).'
  );

  return {
    sent: true,
    recipient: recipientEmail,
    total: collected.total,
    bounced: collected.bouncedCount,
    needsFallback: collected.needsFallbackCount,
    subject: subject,
    body: body,
  };
}

/**
 * Installs a deduplicated weekly time-driven trigger for sendWeeklyFallbackDigest(),
 * preserving daily monitor/pipeline triggers and all unrelated triggers.
 */
function installWeeklyFallbackDigestTrigger() {
  const removedExisting = clearPendingResumeTriggers(WEEKLY_FALLBACK_DIGEST_HANDLER);

  const timeTrigger = ScriptApp.newTrigger(WEEKLY_FALLBACK_DIGEST_HANDLER).timeBased();
  if (
    typeof timeTrigger.onWeekDay === 'function' &&
    ScriptApp.WeekDay &&
    ScriptApp.WeekDay.MONDAY !== undefined
  ) {
    timeTrigger.onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(9).create();
  } else {
    timeTrigger.everyWeeks(1).atHour(9).create();
  }

  Logger.log(
    'Installed weekly fallback digest trigger for ' +
      WEEKLY_FALLBACK_DIGEST_HANDLER +
      ' (removed ' +
      removedExisting +
      ' existing triggers).'
  );
  showUiAlertIfAvailable(
    'Weekly Fallback Digest Trigger Installed',
    'Scheduled ' +
      WEEKLY_FALLBACK_DIGEST_HANDLER +
      ' to run weekly on Mondays at 09:00 with all BOUNCED and NEEDS_FALLBACK leads.'
  );
  return {
    installed: true,
    handler: WEEKLY_FALLBACK_DIGEST_HANDLER,
    removedExisting: removedExisting,
  };
}

/**
 * Removes all existing daily outreach triggers (both monitor-only and full pipeline handlers)
 * so only one daily outreach trigger can be active at a time, preserving unrelated triggers.
 */
function removeDailyOutreachTriggers() {
  const existingTriggers = ScriptApp.getProjectTriggers();
  let removedExisting = 0;

  for (let i = 0; i < existingTriggers.length; i++) {
    const trigger = existingTriggers[i];
    if (
      trigger &&
      typeof trigger.getHandlerFunction === 'function' &&
      DAILY_OUTREACH_TRIGGER_HANDLERS.indexOf(trigger.getHandlerFunction()) !== -1
    ) {
      ScriptApp.deleteTrigger(trigger);
      removedExisting++;
    }
  }

  return removedExisting;
}

/**
 * Installs a single daily time-driven trigger for runDailyOutreachPipeline(),
 * removing any existing daily pipeline or standalone monitor triggers so only one daily job runs.
 */
function installDailyOutreachPipelineTrigger() {
  const removedExisting = removeDailyOutreachTriggers();

  ScriptApp.newTrigger(DAILY_PIPELINE_HANDLER).timeBased().everyDays(1).atHour(9).create();

  Logger.log(
    'Installed daily outreach pipeline trigger for ' +
      DAILY_PIPELINE_HANDLER +
      ' (removed ' +
      removedExisting +
      ' existing daily outreach triggers).'
  );
  showUiAlertIfAvailable(
    'Daily Outreach Pipeline Trigger Installed',
    'Scheduled ' +
      DAILY_PIPELINE_HANDLER +
      ' to run daily at 09:00.\n' +
      'Full pipeline mode and monitor-only mode are mutually exclusive: any previous standalone monitor trigger (' +
      DAILY_MONITOR_HANDLER +
      ') has been removed.\n' +
      'Auto-send remains paused until Script Property ' +
      AUTO_SEND_ENABLED_PROPERTY +
      ' is set to "true".'
  );
  return {
    installed: true,
    handler: DAILY_PIPELINE_HANDLER,
    removedExisting: removedExisting,
  };
}

/**
 * ⏰ Daily unattended monitor: scans replies/opt-outs FIRST (so opt-outs and replies
 * are protected), then runs hardened bounce detection under a shared execution clock.
 */
function runDailyOutreachMonitor() {
  const startTimeMs = Date.now();
  const replies = scanRepliesAndOptOuts(startTimeMs);
  const bounces = detectAndMarkBounces(startTimeMs);
  Logger.log(
    'Daily outreach monitor complete. Unsubscribed: ' +
      replies.unsubscribed +
      ', Replied: ' +
      replies.replied +
      ', Bounced: ' +
      bounces.bounced +
      ', SoftBounced: ' +
      bounces.softBounced
  );
  return { replies: replies, bounces: bounces };
}

/**
 * Installs a single daily time-driven trigger for runDailyOutreachMonitor(),
 * removing any existing daily monitor or full pipeline triggers so only one daily job runs.
 */
function installDailyOutreachMonitorTrigger() {
  const removedExisting = removeDailyOutreachTriggers();

  ScriptApp.newTrigger(DAILY_MONITOR_HANDLER).timeBased().everyDays(1).atHour(8).create();

  Logger.log(
    'Installed daily outreach monitor trigger for ' +
      DAILY_MONITOR_HANDLER +
      ' (removed ' +
      removedExisting +
      ' existing daily outreach triggers).'
  );
  showUiAlertIfAvailable(
    'Daily Outreach Monitor Trigger Installed',
    'Scheduled ' +
      DAILY_MONITOR_HANDLER +
      ' (monitor-only mode) to run daily at 08:00.\n' +
      'Monitor-only mode and full pipeline mode are mutually exclusive: any previous full pipeline trigger (' +
      DAILY_PIPELINE_HANDLER +
      ') has been removed.'
  );
  return {
    installed: true,
    handler: DAILY_MONITOR_HANDLER,
    removedExisting: removedExisting,
  };
}

/**
 * Safely resets ONLY 'ERROR' rows in the active outreach tab back to 'READY',
 * preserving SENT, REPLIED, BOUNCED, FALLBACK_SENT, UNSUBSCRIBED, SKIP, PENDING_REVIEW,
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
        "'?\n\nLas filas en estado SENT, REPLIED, BOUNCED, FALLBACK_SENT, UNSUBSCRIBED, SKIP, PENDING_REVIEW y NEEDS_FALLBACK permanecerán intactas.",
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

  if (action === 'scan_replies') {
    const res = scanRepliesAndOptOuts();
    return ContentService.createTextOutput(
      JSON.stringify({ status: 'ok', action: 'scan_replies', result: res })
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

    if (action === 'list_existing_domains') {
      const snapshot = listExistingDomainsAndEmails(getTargetSpreadsheet());
      return ContentService.createTextOutput(
        JSON.stringify({
          status: 'ok',
          action: 'list_existing_domains',
          domains: snapshot.domains,
          emails: snapshot.emails,
        })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'ingest_verified_prospects') {
      const res = ingestVerifiedProspects(payload.prospects, payload.isSpanish);
      return ContentService.createTextOutput(
        JSON.stringify({
          status: 'ok',
          action: 'ingest_verified_prospects',
          result: res,
        })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'sync_outreach_attribution') {
      const res = syncOutreachAttribution(
        payload.partners || payload.attribution || payload.rollup
      );
      return ContentService.createTextOutput(
        JSON.stringify({
          status: 'ok',
          action: 'sync_outreach_attribution',
          result: res,
        })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    return dispatchGetAction(action);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ status: 'error', message: err.message })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * Extracts a bare hostname from a recipient email or fallback URL for slug fallback matching.
 */
function extractDomainForAttributionSlug_(email, fallbackUrl) {
  const emailStr = String(email || '').trim();
  const atIdx = emailStr.indexOf('@');
  if (atIdx > 0 && atIdx < emailStr.length - 1) {
    return emailStr.slice(atIdx + 1).toLowerCase();
  }
  const urlStr = String(fallbackUrl || '').trim();
  if (urlStr) {
    const stripped = urlStr
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .split(/[/?#]/)[0]
      .trim()
      .toLowerCase();
    if (stripped) return stripped;
  }
  return '';
}

/**
 * Ensures the 5 attribution summary columns exist on an outreach sheet without shifting columns 1-10.
 * Returns a map from normalized header name to 1-based column index.
 */
function ensureOutreachAttributionHeaders_(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), HEADERS.length);
  const existingHeaders =
    sheet.getLastRow() > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
  const headerToCol = {};
  for (let i = 0; i < existingHeaders.length; i++) {
    const norm = String(existingHeaders[i] || '')
      .trim()
      .toLowerCase();
    if (norm && !headerToCol[norm]) {
      headerToCol[norm] = i + 1;
    }
  }

  let nextCol = Math.max(sheet.getLastColumn(), HEADERS.length);
  for (let i = 0; i < OUTREACH_ATTRIBUTION_HEADERS.length; i++) {
    const label = OUTREACH_ATTRIBUTION_HEADERS[i];
    const norm = label.toLowerCase();
    if (!headerToCol[norm]) {
      nextCol += 1;
      const cell = sheet.getRange(1, nextCol);
      cell.setValue(label);
      if (typeof cell.setBackground === 'function') {
        cell
          .setBackground('#0E0E0E')
          .setFontColor('#39FF14')
          .setFontWeight('bold')
          .setHorizontalAlignment('center');
      }
      headerToCol[norm] = nextCol;
    }
  }

  return headerToCol;
}

/**
 * Normalizes incoming partner attribution payloads (array, map, or rollup envelope)
 * into a slug-keyed map using normalizeProspectSlug().
 */
function normalizeAttributionPartnerMap_(partnersInput) {
  const map = {};
  if (!partnersInput || typeof partnersInput !== 'object') {
    return map;
  }

  let sourceCollection = partnersInput;
  if (partnersInput.byPartner && typeof partnersInput.byPartner === 'object') {
    sourceCollection = partnersInput.byPartner;
  } else if (Array.isArray(partnersInput.partners)) {
    sourceCollection = partnersInput.partners;
  }

  const addEntry = (rawSlug, entry) => {
    if (!entry || typeof entry !== 'object') return;
    const slug = normalizeProspectSlug(rawSlug || entry.utm_source || entry.slug || '', '');
    if (!slug || slug === 'partner') return;
    map[slug] = {
      cookieless_landings: Math.max(0, parseInt(entry.cookieless_landings, 10) || 0),
      consented_visits: Math.max(0, parseInt(entry.consented_visits, 10) || 0),
      game_starts: Math.max(0, parseInt(entry.game_starts, 10) || 0),
      press_kit_downloads: Math.max(0, parseInt(entry.press_kit_downloads, 10) || 0),
      last_referral_at: String(entry.last_referral_at || '').trim(),
    };
  };

  if (Array.isArray(sourceCollection)) {
    for (let i = 0; i < sourceCollection.length; i++) {
      const item = sourceCollection[i];
      if (item && typeof item === 'object') {
        addEntry(item.utm_source || item.slug || item.partner, item);
      }
    }
  } else {
    const keys = Object.keys(sourceCollection);
    for (let i = 0; i < keys.length; i++) {
      addEntry(keys[i], sourceCollection[keys[i]]);
    }
  }

  return map;
}

/**
 * Syncs per-partner attribution summaries (Cookieless Landings, Consented Visits,
 * Game Starts, Press Kit Downloads, Last Referral At) onto matching rows in
 * Outreach - English and Outreach - Spanish using normalizeProspectSlug().
 */
function syncOutreachAttribution(partnersInput) {
  const partnerMap = normalizeAttributionPartnerMap_(partnersInput);
  const ss = getTargetSpreadsheet();
  const tabs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES];
  const tabSummary = {};
  let totalUpdatedRows = 0;
  const matchedSlugs = {};

  for (let t = 0; t < tabs.length; t++) {
    const tabName = tabs[t];
    const sheet = ss.getSheetByName(tabName);
    if (!sheet) {
      tabSummary[tabName] = { exists: false, updatedRows: 0 };
      continue;
    }

    const headerToCol = ensureOutreachAttributionHeaders_(sheet);
    const colLandings = headerToCol['cookieless landings'];
    const colVisits = headerToCol['consented visits'];
    const colStarts = headerToCol['game starts'];
    const colDownloads = headerToCol['press kit downloads'];
    const colLastReferral = headerToCol['last referral at'];

    const lastRow = sheet.getLastRow();
    let tabUpdated = 0;
    if (lastRow > 1) {
      const data = sheet.getDataRange().getValues();
      for (let r = 1; r < data.length; r++) {
        const row = data[r];
        const company = row[1];
        const email = row[3];
        const fallbackUrl = row[5];
        const fallbackDomain = extractDomainForAttributionSlug_(email, fallbackUrl);
        const primarySlug = normalizeProspectSlug(company, fallbackDomain);
        const domainSlug = fallbackDomain ? normalizeProspectSlug(fallbackDomain, '') : '';

        let matchedSlug = '';
        let metrics = null;
        if (primarySlug && partnerMap[primarySlug]) {
          matchedSlug = primarySlug;
          metrics = partnerMap[primarySlug];
        } else if (domainSlug && partnerMap[domainSlug]) {
          matchedSlug = domainSlug;
          metrics = partnerMap[domainSlug];
        }

        if (!metrics) continue;

        const rowIndex = r + 1;
        sheet.getRange(rowIndex, colLandings).setValue(metrics.cookieless_landings);
        sheet.getRange(rowIndex, colVisits).setValue(metrics.consented_visits);
        sheet.getRange(rowIndex, colStarts).setValue(metrics.game_starts);
        sheet.getRange(rowIndex, colDownloads).setValue(metrics.press_kit_downloads);
        sheet
          .getRange(rowIndex, colLastReferral)
          .setValue(sanitizeCellValue(metrics.last_referral_at));

        matchedSlugs[matchedSlug] = true;
        tabUpdated += 1;
        totalUpdatedRows += 1;
      }
    }

    tabSummary[tabName] = { exists: true, updatedRows: tabUpdated };
  }

  safeSpreadsheetFlush();

  return {
    updatedRows: totalUpdatedRows,
    matchedPartners: Object.keys(matchedSlugs).length,
    receivedPartners: Object.keys(partnerMap).length,
    tabs: tabSummary,
  };
}
