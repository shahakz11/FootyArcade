/**
 * Playmaker - Multi-Language Outreach Automation & Bounce Monitor
 * Bound to Google Spreadsheet: 1ZNJ57i7kVUYrdW4q4S3lRe4NqYUM7-lL4RQtSzX0_8Q
 */

const OUTREACH_TAB_ES = 'Outreach - Spanish';
const OUTREACH_TAB_EN = 'Outreach - English';
const OUTREACH_TAB_PT = 'Outreach - Portuguese';
const ALL_OUTREACH_TABS = [OUTREACH_TAB_ES, OUTREACH_TAB_EN, OUTREACH_TAB_PT];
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
const INGEST_LOCK_WAIT_MS = 15000;
const ATTRIBUTION_SYNC_LOCK_WAIT_MS = 5000;
const OUTREACH_SEND_LEASE_PROPERTY = 'OUTREACH_SEND_LEASE';
const OUTREACH_SEND_LEASE_TTL_MS = MAX_EXECUTION_MS + 60000;
const OUTREACH_SEND_LEASE_PREFETCH_REFRESH_INTERVAL_MS = 30000;
const OUTREACH_SEND_LOCK_WAIT_MS = ATTRIBUTION_SYNC_LOCK_WAIT_MS;
const OUTREACH_SUPPRESSION_VERSION_PROPERTY = 'OUTREACH_SUPPRESSION_VERSION';
const CONCURRENT_SUPPRESSION_STATUSES = ['UNSUBSCRIBED', 'REPLIED', 'BOUNCED'];
const STATUS_OPTIONS = [
  'PENDING_REVIEW',
  'NEEDS_FALLBACK',
  'READY',
  'SENDING',
  'SENT',
  'REPLIED',
  'BOUNCED',
  'FALLBACK_SENT',
  'UNSUBSCRIBED',
  'SKIP',
  'ERROR',
];
const SUPPRESSED_SEND_STATUSES = [
  'SENDING',
  'SENT',
  'REPLIED',
  'BOUNCED',
  'FALLBACK_SENT',
  'UNSUBSCRIBED',
];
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
const MAX_PROJECT_TRIGGERS = 20;
const AUTO_SEND_ENABLED_PROPERTY = 'OUTREACH_AUTO_SEND_ENABLED';
const FOLLOWUP_ENABLED_PROPERTY = 'OUTREACH_FOLLOWUP_ENABLED';
const FOLLOWUP_DELAY_DAYS = 7;
const FOLLOWUP_ERROR_BACKOFF_DAYS = 3;
const MAX_FOLLOWUP_STAGE = 2;
const FOLLOWUP_CLAIM_STAGE = 'FOLLOWUP_SENDING';
const STALE_SENDING_GMAIL_SEARCH_LIMIT = 5;
const FOLLOWUP_BLOCKED_STATUSES = ['REPLIED', 'BOUNCED', 'UNSUBSCRIBED', 'FALLBACK_SENT', 'SKIP'];
const WEEKLY_FALLBACK_DIGEST_HANDLER = 'sendWeeklyFallbackDigest';
const FALLBACK_QUEUE_TAB = 'Fallback Queue';
const OUTREACH_STATUS_TAB = 'Outreach Status';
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
const BOUNCE_BREAKER_COOLDOWN_UNTIL_PROPERTY = 'OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL';
const BOUNCE_BREAKER_COOLDOWN_HOURS_PROPERTY = 'OUTREACH_BOUNCE_BREAKER_COOLDOWN_HOURS';
const BOUNCE_WINDOW_FLOOR_ISO_PROPERTY = 'OUTREACH_BOUNCE_WINDOW_FLOOR_ISO';
const BOUNCE_WINDOW_FLOOR_ISO_EN_PROPERTY = 'OUTREACH_BOUNCE_WINDOW_FLOOR_ISO_EN';
const BOUNCE_WINDOW_FLOOR_ISO_ES_PROPERTY = 'OUTREACH_BOUNCE_WINDOW_FLOOR_ISO_ES';
const BOUNCE_WINDOW_FLOOR_ISO_PT_PROPERTY = 'OUTREACH_BOUNCE_WINDOW_FLOOR_ISO_PT';
const BOUNCE_CANARY_MAX_SENDS_PROPERTY = 'OUTREACH_BOUNCE_CANARY_MAX_SENDS';
const BOUNCE_CANARY_LOCKOUT_UNTIL_PREFIX = 'OUTREACH_BOUNCE_CANARY_LOCKOUT_UNTIL_';
const BOUNCE_CANARY_SENT_META_PREFIX = 'OUTREACH_BOUNCE_CANARY_SENT_';
const BOUNCE_BREAKER_ALERT_SENT_AT_PROPERTY = 'OUTREACH_BOUNCE_BREAKER_ALERT_SENT_AT';
const PENDING_SENT_LEDGER_PROPERTY = 'OUTREACH_PENDING_SENT_LEDGER';
const DEFAULT_DAILY_SEND_CAP = 20;
const DEFAULT_PER_TAB_SHARE_PCT = 50;
const DEFAULT_BOUNCE_RATE_MAX_PCT = 10;
const DEFAULT_BOUNCE_MIN_SAMPLE = 10;
const DEFAULT_BOUNCE_RUN_MAX = 5;
const DEFAULT_BOUNCE_WINDOW_DAYS = 14;
const DEFAULT_BOUNCE_WINDOW_MAX_ROWS = 100;
const DEFAULT_BOUNCE_BREAKER_COOLDOWN_HOURS = 24;
const DEFAULT_BOUNCE_CANARY_MAX_SENDS = 2;
const HARD_MAX_BOUNCE_CANARY_SENDS = 3;
const PENDING_SENT_LEDGER_MAX_BYTES = 7500;
const PENDING_SENT_LEDGER_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const POST_SEND_WRITEBACK_RETRY_DELAY_MS = 500;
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
  'abuse',
  'privacy',
  'legal',
  'billing',
  'dpo',
  'gdpr',
  'help',
  'webmaster',
  'admin',
  'careers',
];
const KNOWN_PARKED_DOMAINS = [
  'mundomaldini.com',
  'rubenmartin.es',
  'marcadorint.com',
  'cartolafcdicas.com',
];
const RETIRED_CURATED_DOMAINS = ['breakingthelines.com', 'thesetpieces.com'];
const KNOWN_HARD_BOUNCED_EMAILS = [
  'show@stak.london',
  'arseblog@arseblog.com',
  'football.weekly@theguardian.com',
  'info@meninblazers.com',
  'editorial@fourfourtwo.com',
  'playfutbol@prisa.com',
  'radioestadio@ondacero.es',
  'radiomarca@marca.com',
  'redaccion@ole.com.ar',
  'contacto@movistarplus.es',
  'contacto@ecosdelbalon.com',
  'contacto@comuniazo.com',
  'contacto@mediotiempo.com',
  'contacto@vandal.net',
  'cartas.hobbyconsolas@henneomagazines.com',
];
const FREEMAIL_DOMAINS = [
  'gmail.com',
  'googlemail.com',
  'hotmail.com',
  'hotmail.es',
  'hotmail.co.uk',
  'outlook.com',
  'outlook.es',
  'live.com',
  'live.es',
  'msn.com',
  'yahoo.com',
  'yahoo.es',
  'yahoo.co.uk',
  'ymail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'protonmail.com',
  'proton.me',
  'aol.com',
  'zoho.com',
  'gmx.com',
  'gmx.es',
  'mail.com',
  'yandex.com',
  'fastmail.com',
];
const SHARED_FALLBACK_PLATFORM_DOMAINS = [
  'x.com',
  'twitter.com',
  'instagram.com',
  'youtube.com',
  'youtu.be',
  'linkedin.com',
  'facebook.com',
  'fb.com',
  'tiktok.com',
  'podcasts.apple.com',
  'apple.com',
  'open.spotify.com',
  'spotify.com',
  'twitch.tv',
  'linktr.ee',
  'discord.gg',
  'discord.com',
  't.me',
  'telegram.me',
  'reddit.com',
  'substack.com',
  'medium.com',
  'ivoox.com',
  'patreon.com',
  'ko-fi.com',
  'bit.ly',
  'forms.gle',
  'docs.google.com',
];
const BLOCKED_COMPETITOR_AND_INSTITUTIONAL_DOMAINS = [
  // Direct football trivia & daily game competitors
  'whoareya.com',
  'whoareya.io',
  'footygrid.com',
  'footygrids.com',
  'missing11.com',
  'futgrid.com',
  'futbol-11.com',
  'futbol11.com',
  'tiki-taka-toe.com',
  'footytictactoe.com',
  'box2box.game',
  'immaculatefooty.com',
  'footywordle.com',
  'wordlefootball.com',
  'footballwordle.com',
  'guezz.com',
  'careerpathgame.com',
  'footyquiz.com',
  'football501.com',
  'footy501.com',
  // Players unions, federations & governing institutions
  'fifpro.org',
  'fifa.com',
  'uefa.com',
  'conmebol.com',
  'concacaf.com',
  'thefa.com',
  'rfef.es',
  'afa.com.ar',
  'fmf.mx',
  'cafonline.com',
  'the-afc.com',
  'oceaniafootball.com',
];
const CLEANUP_OFF_TOPIC_DOMAINS = ['elordenmundial.com', 'lanternpodcasts.com'];
const MAX_COMPANY_NAME_LENGTH = 40;
const MAX_NO_EMAIL_PENDING_REVIEW_PER_RUN = 3;
const PROTECTED_CLEANUP_STATUSES = [
  'SENT',
  'REPLIED',
  'BOUNCED',
  'UNSUBSCRIBED',
  'FALLBACK_SENT',
  'SENDING',
];
const MULTI_PART_TLDS = [
  '.co.uk',
  '.org.uk',
  '.com.ar',
  '.com.mx',
  '.com.co',
  '.com.pe',
  '.com.br',
  '.com.au',
  '.com.es',
  '.net.au',
];
const COMPANY_GENERIC_EXACT_TITLES = [
  'home',
  'homepage',
  'inicio',
  'index',
  'welcome',
  'untitled',
  '404',
  'error',
  'page not found',
  'not found',
  'access denied',
  'just a moment',
  'live radio',
];
const STALE_OUTREACH_HUB_COPY_REGEX =
  /\b(?:8\s+league\s+hubs|8\s+hubs(?:\s+de\s+(?:liga|ligas|competici[oó]n))?|1\s+award\s+hub|1\s+hub\s+de\s+premios)\b/i;
const COMPANY_PRIMARY_SEP_REGEX = /\s*(?:[—–|•:]|\s+-\s+|\s+-\s*$)/;
const COMPANY_TAGLINE_COMMA_REGEX =
  /,\s+(?:the|a|an|your|home\s+of|official|breaking|latest|live|daily|football|soccer|sports|news|podcast|podcasts|fantasy|scores|results|fixtures|transfers|opinion|fútbol|futbol|noticias|el|la|los|las|tu|su|en\s+vivo|resultados)\b/i;
const COMPANY_TAGLINE_PREFIX_REGEX =
  /^(?:home\s+of|the\s+home\s+of|welcome\s+to|official\s+(?:site|website|home|page|fantasy)|the\s+official|latest\s+(?:football|soccer|sports|news)|breaking\s+(?:football|soccer|sports|news)|watch\s+live\s+|listen\s+to\s+|play\s+(?:free|daily|online)\s+|free\s+(?:daily|online)\s+|(?:the\s+)?#1\s+|all\s+the\s+latest|noticias\s+de|bienvenidos\s+a|el\s+sitio\s+oficial|la\s+casa\s+de)\b/i;
const COMPANY_TAGLINE_BUZZWORD_REGEX =
  /\b(?:news|scores|results|fixtures|transfers|live|breaking|official|opinion|betting|odds|watch|stream|streaming|noticias|resultados|directo|fichajes|en\s+vivo|apuestas)\b/gi;

/**
 * Returns true if domain matches a known parked domain or retired dead curated domain.
 */
function isKnownParkedOrRetiredDomain_(domain) {
  const normalized = String(domain || '')
    .trim()
    .toLowerCase()
    .replace(/^www\./i, '')
    .replace(/\.+$/, '');
  if (!normalized) return false;
  for (let i = 0; i < KNOWN_PARKED_DOMAINS.length; i++) {
    const parked = KNOWN_PARKED_DOMAINS[i];
    if (normalized === parked || normalized.endsWith('.' + parked)) {
      return true;
    }
  }
  for (let i = 0; i < RETIRED_CURATED_DOMAINS.length; i++) {
    const retired = RETIRED_CURATED_DOMAINS[i];
    if (normalized === retired || normalized.endsWith('.' + retired)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if domain matches a blocked direct football trivia competitor or governing union.
 */
function isBlockedProspectDomain(domain) {
  const normalized = String(domain || '')
    .trim()
    .toLowerCase()
    .replace(/\.+$/, '');
  if (!normalized) return true;
  for (let i = 0; i < BLOCKED_COMPETITOR_AND_INSTITUTIONAL_DOMAINS.length; i++) {
    const blocked = BLOCKED_COMPETITOR_AND_INSTITUTIONAL_DOMAINS[i];
    if (normalized === blocked || normalized.endsWith('.' + blocked)) {
      return true;
    }
  }
  return false;
}

function stripDomainTld_(domain) {
  let base = String(domain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, '')
    .split(/[/?#\s]/)[0]
    .replace(/^www\./i, '')
    .replace(/\.+$/, '');
  if (!base) return '';

  let strippedMulti = false;
  for (let i = 0; i < MULTI_PART_TLDS.length; i++) {
    const suffix = MULTI_PART_TLDS[i];
    if (base.endsWith(suffix) && base.length > suffix.length) {
      base = base.slice(0, -suffix.length);
      strippedMulti = true;
      break;
    }
  }
  if (!strippedMulti && base.indexOf('.') !== -1) {
    base = base.slice(0, base.lastIndexOf('.'));
  }
  return base;
}

/**
 * Returns true when `text` is a consumer freemail provider domain or bare provider label
 * (e.g. "Gmail", "gmail.com", "Hotmail", "Outlook", "Yahoo").
 */
function isFreemailBrandLabel_(text) {
  const cleaned = String(text || '')
    .replace(/^'/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!cleaned) return false;
  if (isFreemailDomain_(cleaned)) return true;
  for (let i = 0; i < FREEMAIL_DOMAINS.length; i++) {
    const base = stripDomainTld_(FREEMAIL_DOMAINS[i]);
    if (base && cleaned === base) {
      return true;
    }
  }
  return false;
}

function hasStaleOutreachHubCopy_(subject, body) {
  return (
    STALE_OUTREACH_HUB_COPY_REGEX.test(String(subject || '')) ||
    STALE_OUTREACH_HUB_COPY_REGEX.test(String(body || ''))
  );
}

const PLAYMAKER_URL_IN_TEXT_REGEX = /https?:\/\/(?:www\.)?playmaker\.best[^\s"'<>)]*/gi;
const LEGACY_UTM_MEDIUM_PARAM_REGEX = /([?&])utm_medium=outreach_email(?=[&#.,;)]|$)/gi;

function hasLegacyOutreachUtmMedium_(body) {
  const text = String(body || '');
  const urls = text.match(PLAYMAKER_URL_IN_TEXT_REGEX);
  if (!urls) return false;
  for (let i = 0; i < urls.length; i++) {
    LEGACY_UTM_MEDIUM_PARAM_REGEX.lastIndex = 0;
    if (LEGACY_UTM_MEDIUM_PARAM_REGEX.test(urls[i])) {
      return true;
    }
  }
  return false;
}

function rewriteLegacyOutreachUtmMedium_(body) {
  const text = String(body || '');
  return text.replace(PLAYMAKER_URL_IN_TEXT_REGEX, (url) => {
    LEGACY_UTM_MEDIUM_PARAM_REGEX.lastIndex = 0;
    return url.replace(LEGACY_UTM_MEDIUM_PARAM_REGEX, '$1utm_medium=' + OUTREACH_UTM_MEDIUM);
  });
}

/**
 * Formats a domain name into a clean, human-readable brand label <= maxLength characters.
 */
function formatDomainAsCompanyName(domain, maxLength) {
  const cap = typeof maxLength === 'number' && maxLength > 0 ? maxLength : MAX_COMPANY_NAME_LENGTH;
  const clean = String(domain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, '')
    .split(/[/?#\s]/)[0]
    .replace(/^www\./i, '')
    .replace(/\.+$/, '');
  if (!clean || isFreemailDomain_(clean)) return 'Partner';

  const base = stripDomainTld_(clean);

  const parts = base.split(/[._-]+/).filter(Boolean);
  let label =
    parts.length > 0
      ? parts
          .map((p) =>
            p.length <= 2 && /^[a-z]+$/i.test(p)
              ? p.toUpperCase()
              : p.charAt(0).toUpperCase() + p.slice(1)
          )
          .join(' ')
      : clean;
  label = label.replace(/\s+/g, ' ').trim();
  if (label.length > cap) {
    label = label.slice(0, cap).replace(/[\s\-_.]+$/, '');
  }
  return label || 'Partner';
}

function looksLikeMarketingTagline_(text) {
  const cleaned = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return true;
  if (COMPANY_GENERIC_EXACT_TITLES.indexOf(cleaned.toLowerCase()) !== -1) return true;
  if (COMPANY_TAGLINE_PREFIX_REGEX.test(cleaned)) return true;
  const words = cleaned.split(/\s+/);
  if (words.length >= 5) {
    const matches = cleaned.match(COMPANY_TAGLINE_BUZZWORD_REGEX);
    if (matches && matches.length >= 2) return true;
  }
  return false;
}

function stripControlChars_(value) {
  const raw = String(value || '');
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    out += code <= 0x1f || code === 0x7f ? ' ' : raw.charAt(i);
  }
  return out;
}

/**
 * Sanitizes a raw company/title string into a clean single-line brand name <= maxLength chars.
 * Strips newlines, em-dashes, en-dashes, pipes, bullets, colons, and tagline commas, falling
 * back to a formatted domain label when the result is empty, too long, or looks like a tagline.
 */
function sanitizeProspectCompanyName(rawCompany, domain, maxLength) {
  const cap = typeof maxLength === 'number' && maxLength > 0 ? maxLength : MAX_COMPANY_NAME_LENGTH;
  const text = stripControlChars_(rawCompany).replace(/\s+/g, ' ').trim();

  if (text) {
    let candidate = text.split(COMPANY_PRIMARY_SEP_REGEX)[0].trim();

    const commaSplit = candidate.split(COMPANY_TAGLINE_COMMA_REGEX);
    if (commaSplit.length > 1 && commaSplit[0].trim()) {
      candidate = commaSplit[0].trim();
    } else if (candidate.length > cap && candidate.indexOf(', ') !== -1) {
      const leftComma = candidate.split(', ')[0].trim();
      if (leftComma) candidate = leftComma;
    }

    if (
      (candidate.length > cap ||
        looksLikeMarketingTagline_(candidate) ||
        isFreemailBrandLabel_(candidate)) &&
      candidate.indexOf('-') !== -1
    ) {
      const leftHyphen = candidate.split('-')[0].trim();
      if (leftHyphen) candidate = leftHyphen;
    }

    candidate = candidate
      .replace(/^[\s\-–—|:•,]+|[\s\-–—|:•,]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (
      candidate &&
      candidate.length <= cap &&
      !looksLikeMarketingTagline_(candidate) &&
      !isFreemailBrandLabel_(candidate)
    ) {
      return candidate;
    }
  }

  return formatDomainAsCompanyName(domain, cap);
}

/**
 * Returns true iff url is an http(s) URL with a non-root path or query string (not a bare homepage).
 */
function hasDedicatedContactFormUrl(url) {
  const raw = String(url || '').trim();
  if (!/^https?:\/\/[^/\s]+/i.test(raw)) return false;
  const withoutScheme = raw.replace(/^https?:\/\//i, '');
  const slashIdx = withoutScheme.indexOf('/');
  const queryIdx = withoutScheme.indexOf('?');
  if (queryIdx !== -1 && queryIdx < withoutScheme.length - 1) return true;
  if (slashIdx === -1) return false;
  const pathAndMore = withoutScheme.slice(slashIdx).split('#')[0];
  return pathAndMore.length > 1;
}

/**
 * Returns true iff socials is an object containing at least one non-empty handle or profile URL.
 */
function hasActionableSocialHandle(socials) {
  if (!socials || typeof socials !== 'object') return false;
  const keys = Object.keys(socials);
  for (let i = 0; i < keys.length; i++) {
    if (String(socials[keys[i]] || '').trim()) return true;
  }
  return false;
}
const STRICT_EMAIL_SYNTAX_REGEX =
  /^[a-zA-Z0-9_.+-]+@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;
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
const PLAYMAKER_URL_PT = 'https://playmaker.best/pt/';
const OUTREACH_UTM_MEDIUM = 'email';
const OUTREACH_UTM_MEDIUM_SOCIAL_DM = 'organic_social';
const OUTREACH_UTM_MEDIUM_WEB_FORM = 'referral';
const OUTREACH_UTM_CAMPAIGN_EN = 'partner_outreach_en';
const OUTREACH_UTM_CAMPAIGN_ES = 'partner_outreach_es';
const OUTREACH_UTM_CAMPAIGN_PT = 'partner_outreach_pt';
const OUTREACH_PRIVACY_EN =
  'You are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.';
const OUTREACH_PRIVACY_ES =
  'Recibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.';
const OUTREACH_PRIVACY_PT =
  'Você está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.';
const OUTREACH_OPTOUT_EN =
  'If you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.';
const OUTREACH_OPTOUT_ES =
  'Si prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.';
const OUTREACH_OPTOUT_PT =
  'Se preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.';

/**
 * Resolves an outreach language code ('en', 'es', or 'pt') from a language string,
 * legacy boolean isSpanish flag, or spreadsheet tab name.
 */
function resolveOutreachLanguage_(langOrIsSpanish, tabName) {
  if (typeof langOrIsSpanish === 'string') {
    const norm = langOrIsSpanish.trim().toLowerCase();
    if (norm === 'pt' || norm === 'pt-br' || norm === 'pt_br' || norm === 'portuguese') {
      return 'pt';
    }
    if (norm === 'es' || norm === 'spanish') {
      return 'es';
    }
    if (norm === 'en' || norm === 'english') {
      return 'en';
    }
  }
  if (tabName === OUTREACH_TAB_PT) return 'pt';
  if (tabName === OUTREACH_TAB_ES) return 'es';
  if (tabName === OUTREACH_TAB_EN) return 'en';
  return langOrIsSpanish === true ? 'es' : 'en';
}

/**
 * Returns the spreadsheet tab name for a normalized outreach language code.
 */
function getOutreachTabForLanguage_(lang) {
  if (lang === 'pt') return OUTREACH_TAB_PT;
  if (lang === 'es') return OUTREACH_TAB_ES;
  return OUTREACH_TAB_EN;
}

/**
 * Returns the normalized outreach language code ('en', 'es', or 'pt') for a tab name.
 */
function getOutreachLanguageForTab_(tabName) {
  if (tabName === OUTREACH_TAB_PT) return 'pt';
  if (tabName === OUTREACH_TAB_ES) return 'es';
  return 'en';
}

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
 * Loads and validates outreach sender identity and optional physical postal address
 * from Script Properties (OUTREACH_SENDER_NAME, OUTREACH_REPLY_TO, optional OUTREACH_POSTAL_ADDRESS).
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

  return {
    senderName: senderName,
    replyTo: replyTo,
    postalAddress: postalAddress,
    missing: missing,
    isValid: missing.length === 0,
  };
}

/**
 * Builds the localized compliance footer containing the optional physical postal
 * address (when configured), legitimate-interest privacy notice, and opt-out instruction.
 * Ends with OUTREACH_OPTOUT_EN / OUTREACH_OPTOUT_ES for template validator parity.
 */
function buildOutreachComplianceFooter(isSpanish, postalAddressOverride) {
  const lang = resolveOutreachLanguage_(isSpanish);
  const privacyNotice =
    lang === 'pt' ? OUTREACH_PRIVACY_PT : lang === 'es' ? OUTREACH_PRIVACY_ES : OUTREACH_PRIVACY_EN;
  const optOutNotice =
    lang === 'pt' ? OUTREACH_OPTOUT_PT : lang === 'es' ? OUTREACH_OPTOUT_ES : OUTREACH_OPTOUT_EN;
  const addressPrefix =
    lang === 'pt'
      ? 'Endereço postal: '
      : lang === 'es'
        ? 'Dirección postal: '
        : 'Mailing address: ';
  const resolvedAddress = String(
    postalAddressOverride !== undefined && postalAddressOverride !== null
      ? postalAddressOverride
      : getConfiguredStringProperty(POSTAL_ADDRESS_PROPERTY)
  ).trim();

  const lines = [];
  if (resolvedAddress) {
    lines.push(addressPrefix + resolvedAddress);
  }
  lines.push(privacyNotice);
  lines.push(optOutNotice);
  return lines.join('\n');
}

/**
 * Ensures an outbound email body includes the optional physical postal address (when configured),
 * localized GDPR/LGPD privacy notice, and localized opt-out instruction right before dispatch.
 */
function ensureOutboundBodyCompliance(body, isSpanish, complianceConfig) {
  let finalBody = String(body || '').trimEnd();
  const lang = resolveOutreachLanguage_(isSpanish);
  const privacyNotice =
    lang === 'pt' ? OUTREACH_PRIVACY_PT : lang === 'es' ? OUTREACH_PRIVACY_ES : OUTREACH_PRIVACY_EN;
  const optOutNotice =
    lang === 'pt' ? OUTREACH_OPTOUT_PT : lang === 'es' ? OUTREACH_OPTOUT_ES : OUTREACH_OPTOUT_EN;
  const addressPrefix =
    lang === 'pt'
      ? 'Endereço postal: '
      : lang === 'es'
        ? 'Dirección postal: '
        : 'Mailing address: ';
  const postalAddress = String((complianceConfig && complianceConfig.postalAddress) || '').trim();
  const addressLine = postalAddress ? addressPrefix + postalAddress : '';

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
      .replace(/^_+|_+$/g, '')
      .slice(0, 48)
      .replace(/_+$/, '');

  const cleanedRaw = stripControlChars_(rawName)
    .replace(/\s+/g, ' ')
    .trim()
    .split(/\s*[—–|•]\s*/)[0]
    .trim();
  const primary = toSlug(cleanedRaw);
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
 * Strips matching scheme-default ports (:80 on http, :443 on https) when a scheme is present.
 * Rejects credentials, non-default/schemeless ports, query/fragment delimiters, whitespace,
 * IPv4/IPv6 literals, and non-public/local hostnames before any outbound UrlFetchApp.fetch call.
 */
function validateAndNormalizeDomain(rawDomain) {
  if (typeof rawDomain !== 'string') {
    throw new Error('Dominio inválido');
  }

  const trimmed = rawDomain.trim();
  if (!trimmed) {
    throw new Error('Dominio inválido');
  }

  const schemeMatch = trimmed.match(/^(https?):\/\//i);
  const scheme = schemeMatch ? schemeMatch[1].toLowerCase() : '';
  let domain = trimmed
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();

  if (
    scheme &&
    domain.indexOf('@') === -1 &&
    domain.indexOf('[') === -1 &&
    domain.indexOf(']') === -1 &&
    domain.indexOf(':') !== -1
  ) {
    const colonIdx = domain.indexOf(':');
    const host = domain.slice(0, colonIdx);
    const port = domain.slice(colonIdx + 1);
    const defaultPort = scheme === 'https' ? '443' : '80';
    if (host && port === defaultPort) {
      domain = host;
    }
  }

  domain = domain.replace(/^www\./i, '');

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
 * Strips explicit scheme-default ports (:443 for https, :80 for http) and rejects
 * credentials, IPv6 bracket literals, empty ports, and non-default/mismatched ports.
 */
function parseHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\s\\]/.test(trimmed)) return null;

  const match = trimmed.match(/^(https?):\/\/([^/?#]+)([^?#]*)(\?[^#]*)?(?:#.*)?$/i);
  if (!match) return null;

  const scheme = match[1].toLowerCase();
  let authority = match[2].toLowerCase();
  const path = match[3] || '/';
  const query = match[4] || '';

  if (
    authority.indexOf('@') !== -1 ||
    authority.indexOf('[') !== -1 ||
    authority.indexOf(']') !== -1
  ) {
    return null;
  }

  if (authority.indexOf(':') !== -1) {
    const colonIdx = authority.indexOf(':');
    const host = authority.slice(0, colonIdx);
    const port = authority.slice(colonIdx + 1);
    const defaultPort = scheme === 'https' ? '443' : '80';
    if (!host || port !== defaultPort) {
      return null;
    }
    authority = host;
  }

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
function fetchWithBoundedSameSiteRedirects(
  initialUrl,
  expectedApexDomain,
  fetchOptions,
  maxHops,
  startTimeMs
) {
  const effectiveStartTimeMs =
    typeof startTimeMs === 'number' && Number.isFinite(startTimeMs) ? startTimeMs : Date.now();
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
    if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
      return {
        response: null,
        finalUrl: currentUrl,
        baseUrl: parsedCurrent.baseUrl,
        statusCode: 0,
        hops: hop,
        abortedReason: 'time_limit',
      };
    }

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
 * Scans all outreach tabs for an existing match on targetDomain.
 * When a lock-scoped `prospectSnapshot` is provided, reuses its cached rows
 * instead of re-reading each tab via SpreadsheetApp.
 */
function isDomainDuplicateAcrossTabs(ss, targetDomain, prospectSnapshot) {
  const tabs = ALL_OUTREACH_TABS;
  const useSnapshot = isOutreachProspectSnapshot_(prospectSnapshot);
  for (let t = 0; t < tabs.length; t++) {
    const tabName = tabs[t];
    let data;
    if (useSnapshot) {
      const tabEntry = prospectSnapshot.tabs[tabName];
      if (!tabEntry || !Array.isArray(tabEntry.rows)) continue;
      data = tabEntry.rows;
    } else {
      const tabSheet = ss.getSheetByName(tabName);
      if (!tabSheet) continue;
      data = tabSheet.getDataRange().getValues();
    }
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

const FOLLOWUP_HEADERS = ['Thread ID', 'Follow-Up Stage', 'Next Action Date'];

/**
 * Normalizes a spreadsheet header cell string for case-insensitive lookup.
 */
function normalizeSheetHeader_(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

/**
 * Returns the last populated column of a sheet safely, even when getLastColumn() is unavailable.
 */
function getSheetLastColumnSafe_(sheet) {
  if (!sheet) return 0;
  if (typeof sheet.getLastColumn === 'function') {
    return sheet.getLastColumn();
  }
  if (typeof sheet.getDataRange === 'function') {
    const data = sheet.getDataRange().getValues() || [];
    let maxCol = 0;
    for (let r = 0; r < data.length; r++) {
      if (Array.isArray(data[r]) && data[r].length > maxCol) {
        maxCol = data[r].length;
      }
    }
    return maxCol;
  }
  return 0;
}

/**
 * Reads row 1 headers of a sheet and returns a map of normalized header name -> 1-based column index.
 */
function readSheetHeaderIndexMap_(sheet, maxCols) {
  const headerToCol = {};
  if (!sheet || sheet.getLastRow() === 0) {
    return headerToCol;
  }
  const sheetLastCol = Math.max(getSheetLastColumnSafe_(sheet), HEADERS.length);
  const lastCol =
    typeof maxCols === 'number' && maxCols > 0 ? Math.min(sheetLastCol, maxCols) : sheetLastCol;
  const headerRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0] || [];
  for (let i = 0; i < headerRow.length; i++) {
    const norm = normalizeSheetHeader_(headerRow[i]);
    if (norm && !headerToCol[norm]) {
      headerToCol[norm] = i + 1;
    }
  }
  return headerToCol;
}

/**
 * Writes a 2D matrix to a sheet range, falling back to cell-wise setValue() when setValues() is absent.
 */
function writeMatrixToSheetSafe_(sheet, startRow, startCol, matrix) {
  if (!matrix || matrix.length === 0 || !matrix[0] || matrix[0].length === 0) return;
  const range = sheet.getRange(startRow, startCol, matrix.length, matrix[0].length);
  if (typeof range.setValues === 'function') {
    range.setValues(matrix);
    return;
  }
  for (let r = 0; r < matrix.length; r++) {
    for (let c = 0; c < matrix[r].length; c++) {
      sheet.getRange(startRow + r, startCol + c).setValue(matrix[r][c]);
    }
  }
}

/**
 * Inserts `count` blank columns before 1-based `beforeCol`, falling back to a manual
 * range shift when `sheet.insertColumnsBefore` is unavailable in lightweight mocks.
 */
function insertColumnsBeforeSafe_(sheet, beforeCol, count) {
  if (!sheet || !beforeCol || beforeCol < 1 || !count || count <= 0) return;
  if (typeof sheet.insertColumnsBefore === 'function') {
    sheet.insertColumnsBefore(beforeCol, count);
    return;
  }
  const lastRow = Math.max(sheet.getLastRow(), 1);
  const lastCol = Math.max(getSheetLastColumnSafe_(sheet), HEADERS.length);
  const shiftWidth = Math.max(1, lastCol - (beforeCol - 1));
  const existingTailValues = sheet.getRange(1, beforeCol, lastRow, shiftWidth).getValues();
  writeMatrixToSheetSafe_(sheet, 1, beforeCol + count, existingTailValues);
  if (lastRow > 1) {
    const blankRow = [];
    for (let b = 0; b < count; b++) {
      blankRow.push('');
    }
    const blankRows = [];
    for (let r = 1; r < lastRow; r++) {
      blankRows.push(blankRow.slice());
    }
    writeMatrixToSheetSafe_(sheet, 2, beforeCol, blankRows);
  }
}

/**
 * Finds the earliest 1-based column index matching any header in `targetSet` and the
 * last non-empty header column in row 1.
 */
function scanHeaderRowPositions_(sheet, targetSet) {
  const lastCol = Math.max(getSheetLastColumnSafe_(sheet), HEADERS.length);
  const headerRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0] || [];
  let firstMatchCol = null;
  let lastNonEmptyHeaderCol = 0;
  for (let c = 0; c < headerRow.length; c++) {
    const norm = normalizeSheetHeader_(headerRow[c]);
    if (norm) {
      lastNonEmptyHeaderCol = c + 1;
      if (firstMatchCol === null && targetSet && targetSet.has(norm)) {
        firstMatchCol = c + 1;
      }
    }
  }
  return { firstMatchCol, lastNonEmptyHeaderCol, lastCol, headerRow };
}

/**
 * Migrates legacy 8-column, legacy 10-column, pre-PR-#475 15-column, or partially migrated sheets
 * so all canonical outreach headers (including Fallback Channel, Fallback URL / Handle, and
 * follow-up headers Thread ID, Follow-Up Stage, Next Action Date) exist without duplicating
 * existing headers or overwriting attribution columns.
 * - Idempotent: if all required headers already exist in row 1, makes no shifts or writes.
 * - Legacy 8-column outreach headers missing Fallback Channel / Fallback URL / Handle are
 *   normalized to the canonical 13-column HEADERS in cols A..M while preserving any existing
 *   follow-up data and keeping OUTREACH_ATTRIBUTION_HEADERS intact in cols N..R.
 * - If only 1 or 2 follow-up headers are missing, inserts or appends ONLY the missing headers.
 * - If any OUTREACH_ATTRIBUTION_HEADERS exist in row 1, inserts only the missing header count
 *   immediately before the earliest attribution column so attribution data is shifted intact.
 */
function migrateAndEnsureFollowUpHeaders_(sheet, migrationState) {
  if (!sheet) {
    return { threadIdCol: null, followupStageCol: null, nextActionDateCol: null };
  }

  if (sheet.getLastRow() === 0) {
    writeMatrixToSheetSafe_(sheet, 1, 1, [HEADERS]);
    if (migrationState && typeof migrationState === 'object') {
      migrationState.changed = true;
    }
    return {
      threadIdCol: COL_THREAD_ID,
      followupStageCol: COL_FOLLOWUP_STAGE,
      nextActionDateCol: COL_NEXT_ACTION_DATE,
    };
  }

  const headerToCol = readSheetHeaderIndexMap_(sheet);
  const attributionSet = new Set(OUTREACH_ATTRIBUTION_HEADERS.map((h) => normalizeSheetHeader_(h)));
  const followUpSet = new Set(FOLLOWUP_HEADERS.map((h) => normalizeSheetHeader_(h)));

  // Detect legacy 8-column outreach header missing Fallback Channel and/or Fallback URL / Handle.
  const hasCoreOutreachHeaders = Boolean(
    headerToCol[normalizeSheetHeader_('Subject')] &&
    headerToCol[normalizeSheetHeader_('Email Body')] &&
    (headerToCol[normalizeSheetHeader_('Recipient Email')] ||
      headerToCol[normalizeSheetHeader_('Company / Entity')])
  );
  const missingFallbackHeaders =
    !headerToCol[normalizeSheetHeader_('Fallback Channel')] ||
    !headerToCol[normalizeSheetHeader_('Fallback URL / Handle')];

  if (hasCoreOutreachHeaders && missingFallbackHeaders) {
    // Preserve any existing follow-up columns that sit before COL_THREAD_ID (col 11)
    // by shifting them (and any trailing attribution columns) right so follow-up lands at K..M.
    const followUpScan = scanHeaderRowPositions_(sheet, followUpSet);
    if (followUpScan.firstMatchCol !== null && followUpScan.firstMatchCol < COL_THREAD_ID) {
      insertColumnsBeforeSafe_(
        sheet,
        followUpScan.firstMatchCol,
        COL_THREAD_ID - followUpScan.firstMatchCol
      );
    }

    // Preserve any OUTREACH_ATTRIBUTION_HEADERS that still sit before col 14 (N)
    // by shifting them right to N..R.
    const attrScan = scanHeaderRowPositions_(sheet, attributionSet);
    if (attrScan.firstMatchCol !== null && attrScan.firstMatchCol < HEADERS.length + 1) {
      insertColumnsBeforeSafe_(
        sheet,
        attrScan.firstMatchCol,
        HEADERS.length + 1 - attrScan.firstMatchCol
      );
    }

    writeMatrixToSheetSafe_(sheet, 1, 1, [HEADERS]);
    const canonicalHeaderRange = sheet.getRange(1, 1, 1, HEADERS.length);
    if (typeof canonicalHeaderRange.setBackground === 'function') {
      canonicalHeaderRange
        .setBackground('#0E0E0E')
        .setFontColor('#39FF14')
        .setFontWeight('bold')
        .setHorizontalAlignment('center');
    }
    if (migrationState && typeof migrationState === 'object') {
      migrationState.changed = true;
    }
    return resolveFollowUpColumns_(sheet);
  }

  const existingThreadCol = headerToCol[normalizeSheetHeader_(FOLLOWUP_HEADERS[0])] || null;
  const existingStageCol = headerToCol[normalizeSheetHeader_(FOLLOWUP_HEADERS[1])] || null;
  const existingNextDateCol = headerToCol[normalizeSheetHeader_(FOLLOWUP_HEADERS[2])] || null;

  const missingHeaders = FOLLOWUP_HEADERS.filter(
    (headerName) => !headerToCol[normalizeSheetHeader_(headerName)]
  );

  if (missingHeaders.length === 0) {
    return {
      threadIdCol: existingThreadCol,
      followupStageCol: existingStageCol,
      nextActionDateCol: existingNextDateCol,
    };
  }

  const scan = scanHeaderRowPositions_(sheet, attributionSet);
  const firstAttributionCol = scan.firstMatchCol;
  const lastNonEmptyHeaderCol = scan.lastNonEmptyHeaderCol;

  const missingCount = missingHeaders.length;
  let writeStartCol;

  if (firstAttributionCol !== null) {
    writeStartCol = firstAttributionCol;
    insertColumnsBeforeSafe_(sheet, firstAttributionCol, missingCount);
  } else {
    writeStartCol = Math.max(lastNonEmptyHeaderCol + 1, COL_THREAD_ID);
  }

  writeMatrixToSheetSafe_(sheet, 1, writeStartCol, [missingHeaders]);
  const followUpHeaderRange = sheet.getRange(1, writeStartCol, 1, missingCount);
  if (typeof followUpHeaderRange.setBackground === 'function') {
    followUpHeaderRange
      .setBackground('#0E0E0E')
      .setFontColor('#39FF14')
      .setFontWeight('bold')
      .setHorizontalAlignment('center');
  }
  if (migrationState && typeof migrationState === 'object') {
    migrationState.changed = true;
  }

  return resolveFollowUpColumns_(sheet);
}

/**
 * Builds a sanitized outreach row aligned to the live sheet header index map (1-based columns)
 * instead of assuming fixed positional indices.
 * Resolves explicit header positions first, then assigns any unmapped fields only to
 * unoccupied slots so missing headers can never collide with or overwrite claimed columns.
 */
function buildOutreachRowFromHeaderMap_(headerToCol, fields, minWidth) {
  const safeHeaderMap = headerToCol && typeof headerToCol === 'object' ? headerToCol : {};
  const fieldByHeader = [
    ['Status', fields.status],
    ['Company / Entity', fields.company],
    ['Category', fields.category],
    ['Recipient Email', fields.email],
    ['Fallback Channel', fields.fallbackChannel],
    ['Fallback URL / Handle', fields.fallbackUrl],
    ['Subject', fields.subject],
    ['Email Body', fields.body],
    ['Sent Timestamp', fields.sentTimestamp !== undefined ? fields.sentTimestamp : ''],
    ['Notes / Log', fields.notes],
    ['Thread ID', fields.threadId !== undefined ? fields.threadId : ''],
    ['Follow-Up Stage', fields.followupStage !== undefined ? fields.followupStage : ''],
    ['Next Action Date', fields.nextActionDate !== undefined ? fields.nextActionDate : ''],
  ];

  const occupiedIndices = new Set();
  let rowWidth = Math.max(HEADERS.length, Number(minWidth) || 0);
  const headerKeys = Object.keys(safeHeaderMap);
  for (let k = 0; k < headerKeys.length; k++) {
    const col = Number(safeHeaderMap[headerKeys[k]]);
    if (Number.isInteger(col) && col >= 1) {
      occupiedIndices.add(col - 1);
      if (col > rowWidth) {
        rowWidth = col;
      }
    }
  }

  const row = [];
  for (let c = 0; c < rowWidth; c++) {
    row.push('');
  }

  const unmappedFields = [];

  // Pass 1: Place fields that have an explicit header column.
  for (let i = 0; i < fieldByHeader.length; i++) {
    const col = Number(safeHeaderMap[normalizeSheetHeader_(fieldByHeader[i][0])]);
    const val = fieldByHeader[i][1] !== undefined ? fieldByHeader[i][1] : '';
    if (Number.isInteger(col) && col >= 1) {
      const targetIdx = col - 1;
      while (row.length <= targetIdx) {
        row.push('');
      }
      row[targetIdx] = val;
      occupiedIndices.add(targetIdx);
    } else {
      unmappedFields.push({ canonicalIdx: i, value: val });
    }
  }

  // Pass 2: Place unmapped fields only into unoccupied slots (canonical slot if free, else next free).
  for (let u = 0; u < unmappedFields.length; u++) {
    let targetIdx = unmappedFields[u].canonicalIdx;
    while (occupiedIndices.has(targetIdx)) {
      targetIdx++;
    }
    while (row.length <= targetIdx) {
      row.push('');
    }
    row[targetIdx] = unmappedFields[u].value;
    occupiedIndices.add(targetIdx);
  }

  return sanitizeRow(row);
}

/**
 * Resolves 1-based column indices for Thread ID, Follow-Up Stage, and Next Action Date
 * by normalized header name. When options.ensure is true and any follow-up header is missing,
 * safely migrates the sheet first so attribution columns in K..O are never overwritten.
 */
function resolveFollowUpColumns_(sheet, options) {
  const ensure = Boolean(options && options.ensure);
  if (!sheet || sheet.getLastRow() === 0) {
    return { threadIdCol: null, followupStageCol: null, nextActionDateCol: null };
  }

  const headerToCol = readSheetHeaderIndexMap_(sheet);
  const resolved = {
    threadIdCol: headerToCol[normalizeSheetHeader_(FOLLOWUP_HEADERS[0])] || null,
    followupStageCol: headerToCol[normalizeSheetHeader_(FOLLOWUP_HEADERS[1])] || null,
    nextActionDateCol: headerToCol[normalizeSheetHeader_(FOLLOWUP_HEADERS[2])] || null,
  };

  if (
    ensure &&
    (!resolved.threadIdCol || !resolved.followupStageCol || !resolved.nextActionDateCol)
  ) {
    return migrateAndEnsureFollowUpHeaders_(sheet);
  }

  return resolved;
}

const PLAYMAKER_BASE_URL = 'https://playmaker.best';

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
function buildPlaymakerUtmUrl(routePath, utmSource, utmCampaign, utmContent, utmMedium) {
  let normalizedPath = String(routePath || '/').trim();
  if (!normalizedPath.startsWith('/')) {
    normalizedPath = '/' + normalizedPath;
  }
  const source = encodeURIComponent(sanitizeUtmSlug(utmSource));
  const rawMedium = String(utmMedium || '').trim();
  const medium = encodeURIComponent(
    /[a-z0-9]/i.test(rawMedium) ? sanitizeUtmSlug(rawMedium) : OUTREACH_UTM_MEDIUM
  );
  const campaign = encodeURIComponent(sanitizeUtmSlug(utmCampaign));
  let url =
    PLAYMAKER_BASE_URL +
    normalizedPath +
    '?utm_source=' +
    source +
    '&utm_medium=' +
    medium +
    '&utm_campaign=' +
    campaign;

  const rawContent = String(utmContent || '').trim();
  if (/[a-z0-9]/i.test(rawContent)) {
    url += '&utm_content=' + encodeURIComponent(sanitizeUtmSlug(rawContent));
  }

  return url;
}

const CLASSIFICATION_BODY_MAX_CHARS = 6000;
const CREATOR_HOST_DOMAIN_REGEX =
  /(?:^|\.)(?:substack\.com|patreon\.com|youtube\.com|beehiiv\.com|linktr\.ee)$/i;
const CREATOR_TIER1_CATEGORY_REGEX =
  /\b(youtube|podcast|newsletter|substack|patreon|twitch|tiktok|creator|creador)\b/i;
const CREATOR_TIER2_CATEGORY_REGEX = /\b(podcast|substack|patreon|creator|creador)\b/i;
const FANTASY_CATEGORY_REGEX = /\b(fantasy|fpl|biwenger|comunio|alineaciones|draft|mister)\b/i;
const SCORES_CATEGORY_REGEX =
  /\b(livescore|scores|resultados|standings|tablas|fixtures|marcadores|ratings|estad[ií]sticas|stats)\b/i;

/**
 * Decodes common named and numeric HTML entities without external libraries (Apps Script V8 safe).
 */
function decodeClassificationHtmlEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : ' ';
    });
}

function cleanClassificationFragmentText(fragment) {
  if (!fragment) return '';
  return decodeClassificationHtmlEntities(String(fragment).replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function isDedicatedCreatorHostDomain(domain) {
  let host = String(domain || '')
    .trim()
    .toLowerCase();
  if (!host) return false;
  host = host.replace(/^https?:\/\//, '');
  host = host.split(/[/?#]/)[0];
  host = host.split(':')[0].replace(/\.+$/, '');
  return Boolean(host && CREATOR_HOST_DOMAIN_REGEX.test(host));
}

/**
 * Splits HTML into Tier 1 identity metadata (<title>, meta descriptions, <h1>) and
 * Tier 2 main body text after stripping <head>, <script>, <style>, <header>, <nav>,
 * <footer>, and <aside> blocks.
 */
function extractClassificationTiers(rawHtml) {
  const html = String(rawHtml || '');
  if (!html) return { identityText: '', bodyText: '' };

  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  const titleText =
    titleMatch && titleMatch[1] ? cleanClassificationFragmentText(titleMatch[1]) : '';

  const metaDescriptions = [];
  const metaTagRegex = /<meta\b[^>]*>/gi;
  let metaTagMatch;
  while ((metaTagMatch = metaTagRegex.exec(html)) !== null) {
    const tag = metaTagMatch[0];
    if (
      /(?:^|[\s<])(?:name|property)\s*=\s*(?:"(?:description|og:description|twitter:description)"|'(?:description|og:description|twitter:description)'|(?:description|og:description|twitter:description)(?=[\s/>]))/i.test(
        tag
      )
    ) {
      const contentMatch = tag.match(/content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/i);
      if (contentMatch) {
        const rawContent = contentMatch[1] || contentMatch[2] || contentMatch[3] || '';
        const cleanedContent = decodeClassificationHtmlEntities(rawContent)
          .replace(/\s+/g, ' ')
          .trim();
        if (cleanedContent) {
          metaDescriptions.push(cleanedContent);
        }
      }
    }
  }

  const noScriptStyle = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ');
  const h1Texts = [];
  const h1Regex = /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/gi;
  let h1Match;
  while ((h1Match = h1Regex.exec(noScriptStyle)) !== null) {
    const cleanedH1 = cleanClassificationFragmentText(h1Match[1]);
    if (cleanedH1) {
      h1Texts.push(cleanedH1);
    }
  }

  const identityText = [titleText, metaDescriptions.join(' '), h1Texts.join(' ')]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  const bodyText = cleanClassificationFragmentText(
    html
      .replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, ' ')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ')
      .replace(/<header\b[^>]*>[\s\S]*?<\/header\s*>/gi, ' ')
      .replace(/<nav\b[^>]*>[\s\S]*?<\/nav\s*>/gi, ' ')
      .replace(/<footer\b[^>]*>[\s\S]*?<\/footer\s*>/gi, ' ')
      .replace(/<aside\b[^>]*>[\s\S]*?<\/aside\s*>/gi, ' ')
  ).slice(0, CLASSIFICATION_BODY_MAX_CHARS);

  return { identityText, bodyText };
}

/**
 * Extracts visible text, <title>, meta description, and <h1> from HTML after stripping
 * page chrome (<head>, <script>, <style>, <header>, <nav>, <footer>, <aside>).
 */
function extractVisibleClassificationText(rawHtml) {
  const tiers = extractClassificationTiers(rawHtml);
  return (tiers.identityText + ' ' + tiers.bodyText).replace(/\s+/g, ' ').trim();
}

/**
 * Classifies a newly prospected domain into a pitch archetype using tiered
 * metadata-first matching and chrome-stripped body fallback.
 */
function detectProspectCategory(domain, company, html, isSpanish, options) {
  const lang = resolveOutreachLanguage_(isSpanish);
  const opts = options && typeof options === 'object' ? options : {};
  const sourceLower = String(opts.source || '')
    .trim()
    .toLowerCase();
  const bucketLower = String(opts.categoryBucket || opts.category_bucket || '')
    .trim()
    .toLowerCase();

  const makeCategory = (key) => {
    if (key === 'creator') {
      return {
        key: 'creator',
        label:
          lang === 'pt'
            ? 'Criador / Podcast / Newsletter'
            : lang === 'es'
              ? 'Creador / Podcast / Newsletter'
              : 'Creator / Podcast / Newsletter',
      };
    }
    if (key === 'fantasy') {
      return {
        key: 'fantasy',
        label:
          lang === 'pt'
            ? 'Fantasy & Escalações'
            : lang === 'es'
              ? 'Fantasy & Alineaciones'
              : 'Fantasy Football',
      };
    }
    if (key === 'enterprise_scores') {
      return {
        key: 'enterprise_scores',
        label:
          lang === 'pt'
            ? 'Placares & Estatísticas'
            : lang === 'es'
              ? 'Scores & Datos'
              : 'Live Scores & Stats',
      };
    }
    return {
      key: 'editorial',
      label:
        lang === 'pt'
          ? 'Mídia Esportiva / Web'
          : lang === 'es'
            ? 'Medio Deportivo / Web'
            : 'Sports Media / Web',
    };
  };

  if (
    sourceLower.indexOf('itunes_podcasts') !== -1 ||
    sourceLower.indexOf('podcast') !== -1 ||
    bucketLower.indexOf('podcast') !== -1
  ) {
    return makeCategory('creator');
  }

  if (isDedicatedCreatorHostDomain(domain)) {
    return makeCategory('creator');
  }

  const tiers = extractClassificationTiers(html);
  const tier1Haystack = (
    String(domain || '') +
    ' ' +
    String(company || '') +
    ' ' +
    tiers.identityText
  ).toLowerCase();

  if (FANTASY_CATEGORY_REGEX.test(tier1Haystack)) {
    return makeCategory('fantasy');
  }
  if (SCORES_CATEGORY_REGEX.test(tier1Haystack)) {
    return makeCategory('enterprise_scores');
  }
  if (CREATOR_TIER1_CATEGORY_REGEX.test(tier1Haystack)) {
    return makeCategory('creator');
  }

  const tier2Body = tiers.bodyText.toLowerCase();
  if (FANTASY_CATEGORY_REGEX.test(tier2Body)) {
    return makeCategory('fantasy');
  }
  if (SCORES_CATEGORY_REGEX.test(tier2Body)) {
    return makeCategory('enterprise_scores');
  }
  if (CREATOR_TIER2_CATEGORY_REGEX.test(tier2Body)) {
    return makeCategory('creator');
  }

  return makeCategory('editorial');
}

/**
 * Generates category-aware English or Spanish outreach copy centered on
 * zero-friction live links, newsletter/podcast shoutouts, and "Beat My Score"
 * creator challenges with at most 2 concise links and distinct UTM tokens.
 */
function buildDynamicOutreachPitch(opts) {
  const rawCompany = String((opts && opts.company) || '').trim();
  const domain = String((opts && opts.domain) || rawCompany || 'Partner').trim();
  const company = rawCompany ? sanitizeProspectCompanyName(rawCompany, domain) : 'Partner';
  const categoryKey = String((opts && opts.categoryKey) || 'editorial').trim();
  const lang = resolveOutreachLanguage_(
    opts && opts.language !== undefined ? opts.language : Boolean(opts && opts.isSpanish)
  );
  const utmSource = normalizeProspectSlug(company, domain);
  const senderDisplayName =
    String((opts && opts.senderName) || getConfiguredStringProperty(SENDER_NAME_PROPERTY)).trim() ||
    'Playmaker Partnerships';
  const complianceFooter = buildOutreachComplianceFooter(
    lang,
    opts && opts.postalAddress !== undefined ? opts.postalAddress : undefined
  );

  if (lang === 'pt') {
    const campaignPt = OUTREACH_UTM_CAMPAIGN_PT;
    const pressKitUrlPt = buildPlaymakerUtmUrl(
      '/pt/marketing.html',
      utmSource,
      campaignPt,
      'press_kit'
    );

    if (categoryKey === 'creator') {
      const challengeUrlPt = buildPlaymakerUtmUrl(
        '/pt/games/teammates.html',
        utmSource,
        campaignPt,
        'game_teammates'
      );
      return {
        subject: 'Desafio diário "Bata Minha Pontuação" de futebol para a comunidade do ' + company,
        body:
          'Olá equipe do ' +
          company +
          ',\n\n' +
          'Acompanhamos o debate sobre futebol que vocês promovem em ' +
          domain +
          '. Criamos o Playmaker, um arcade gratuito de desafios diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026, sem cadastro e com grades de resultado sem spoilers.\n\n' +
          'Um quadro rápido de "Bata Minha Pontuação" em Companheiros (Teammates) — compartilhando um link de Desafio Aberto ou criando Ligas Privadas de Amigos (?league=CODE), jogando frente a frente ao vivo no Passa e Joga (2 jogadores) com 10 Hubs de Liga (incluindo Brasileirão e Copa Libertadores), 3 Hubs de Premiações, Raridade de Escolha ao Vivo, Ranking Global Diário e Semanal e Arquivo de 7 Dias — gera engajamento imediato em podcasts, lives ou redes:\n' +
          challengeUrlPt +
          '\n\n' +
          'Aqui está nosso kit de imprensa em português com capturas de tela e recursos visuais: ' +
          pressKitUrlPt +
          '\n\n' +
          'Topam testar um desafio diário rápido com a sua audiência?\n\n' +
          'Um abraço,\n\n' +
          senderDisplayName +
          '\n\n' +
          complianceFooter,
      };
    }

    if (categoryKey === 'fantasy') {
      const lineupUrlPt = buildPlaymakerUtmUrl(
        '/pt/games/linem_up.html',
        utmSource,
        campaignPt,
        'game_linem_up'
      );
      return {
        subject: 'Desafios diários de futebol prontos para linkar no ' + company,
        body:
          'Olá equipe do ' +
          company +
          ',\n\n' +
          'Acompanhamos a cobertura de fantasy e escalações que vocês publicam em ' +
          domain +
          '. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026 que se renova automaticamente às 00:00 UTC.\n\n' +
          "Entre rodadas, sua comunidade pode competir em Ligas Privadas de Amigos (?league=CODE), acompanhar Raridade de Escolha ao Vivo, 10 Hubs de Liga (incluindo Brasileirão e Copa Libertadores), 3 Hubs de Premiações, Ranking Global Diário e Semanal e Arquivo de 7 Dias com um link direto para Escalação (Lin'em Up) em matérias ou newsletters:\n" +
          lineupUrlPt +
          '\n\n' +
          'Se precisarem de capturas de tela ou logos, aqui está nosso kit de imprensa em português: ' +
          pressKitUrlPt +
          '\n\n' +
          'Vocês teriam 5 minutos nesta semana para conversarmos sobre uma menção editorial?\n\n' +
          'Um abraço,\n\n' +
          senderDisplayName +
          '\n\n' +
          complianceFooter,
      };
    }

    if (categoryKey === 'enterprise_scores') {
      const brasileiraoUrlPt = buildPlaymakerUtmUrl(
        '/pt/ligas/brasileirao/',
        utmSource,
        campaignPt,
        'league_brasileirao'
      );
      return {
        subject:
          'Desafios diários do Brasileirão e futebol mundial prontos para linkar no ' + company,
        body:
          'Olá equipe do ' +
          company +
          ',\n\n' +
          'Acompanhamos a cobertura de placares e estatísticas que vocês entregam em ' +
          domain +
          '. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026 e renovação automática às 00:00 UTC.\n\n' +
          'Sem esforço de engenharia, sua redação pode compartilhar hoje mesmo um link direto para o nosso Hub do Brasileirão — com Artilheiros (Top Scorers) e outros 11 modos diários, 10 Hubs de Liga (incluindo Brasileirão e Copa Libertadores), 3 Hubs de Premiações, 40 Hubs de Clubes, 16 Hubs de Seleções, Passa e Joga (2 jogadores), Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\n' +
          brasileiraoUrlPt +
          '\n\n' +
          'Se no futuro quiserem avaliar um piloto co-branded dedicado, alinhamos o escopo somente após uma conversa inicial. Kit de imprensa em português: ' +
          pressKitUrlPt +
          '\n\n' +
          'Podemos agendar uma conversa rápida de 10 minutos com o time editorial ou de parcerias?\n\n' +
          'Um abraço,\n\n' +
          senderDisplayName +
          '\n\n' +
          complianceFooter,
      };
    }

    const libertadoresUrlPt = buildPlaymakerUtmUrl(
      '/pt/ligas/copa-libertadores/',
      utmSource,
      campaignPt,
      'league_copa_libertadores'
    );
    return {
      subject:
        'Passatempos diários de futebol e Copa Libertadores prontos para linkar no ' + company,
      body:
        'Olá equipe do ' +
        company +
        ',\n\n' +
        'Acompanhamos a cobertura de futebol que vocês publicam em ' +
        domain +
        '. Criamos o Playmaker, uma plataforma gratuita de 12 desafios diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026 que se renovam às 00:00 UTC.\n\n' +
        'Sua redação pode adicionar um "Desafio do Dia" em matérias, newsletters ou redes sem esforço técnico linkando o Hub da Copa Libertadores — com Maiores Transferências (Top Transfers), 10 Hubs de Liga (incluindo Brasileirão e Copa Libertadores), 3 Hubs de Premiações, 40 Hubs de Clubes, 16 Hubs de Seleções, Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\n' +
        libertadoresUrlPt +
        '\n\n' +
        'Aqui está nosso kit de imprensa em português com recursos prontos: ' +
        pressKitUrlPt +
        '\n\n' +
        'Teriam 5 minutos nesta semana para conversarmos sobre incluir um link diário para seus leitores?\n\n' +
        'Um abraço,\n\n' +
        senderDisplayName +
        '\n\n' +
        complianceFooter,
    };
  }

  if (lang === 'es') {
    const campaign = OUTREACH_UTM_CAMPAIGN_ES;
    const pressKitUrl = buildPlaymakerUtmUrl(
      '/es/marketing.html',
      utmSource,
      campaign,
      'press_kit'
    );

    if (categoryKey === 'creator') {
      const challengeUrl = buildPlaymakerUtmUrl(
        '/es/games/teammates.html',
        utmSource,
        campaign,
        'game_teammates'
      );
      return {
        subject: 'Reto diario "Supera mi puntuación" para la comunidad de ' + company,
        body:
          'Hola equipo de ' +
          company +
          ',\n\n' +
          'Seguimos el debate futbolero que generan en ' +
          domain +
          '. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026, sin registro y con resultados sin spoilers listos para compartir.\n\n' +
          'Un segmento rápido de "Supera mi puntuación" en Compañeros — compartiendo un enlace de Reto Abierto o creando una Liga Privada de Amigos (?league=CODE) con su audiencia, compitiendo en directo con Pasar y Jugar (2 jugadores) y comparando la Rareza de Elección en Vivo, la Vitrina de Trofeos, la Clasificación Global Diaria y Semanal, las Referencias Diarias de la Comunidad y el Archivo de 7 Días — encajaría al instante en sus directos, podcast o redes:\n' +
          challengeUrl +
          '\n\n' +
          'Aquí tienen nuestro kit de prensa con capturas y recursos visuales: ' +
          pressKitUrl +
          '\n\n' +
          '¿Les gustaría coordinar un reto diario con su comunidad?\n\n' +
          'Un saludo cordial,\n\n' +
          senderDisplayName +
          '\n\n' +
          complianceFooter,
      };
    }

    if (categoryKey === 'fantasy') {
      const lineupUrl = buildPlaymakerUtmUrl(
        '/es/games/linem_up.html',
        utmSource,
        campaign,
        'game_linem_up'
      );
      return {
        subject: 'Enlaces editoriales y reto diario de fútbol para ' + company,
        body:
          'Hola equipo de ' +
          company +
          ',\n\n' +
          'Seguimos la cobertura fantasy que publican en ' +
          domain +
          '. Creamos Playmaker, un arcade gratuito de juegos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin carga técnica.\n\n' +
          'Para activar a sus managers entre jornadas con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días, pueden enlazar hoy mismo Once Inicial en sus previas o newsletter:\n' +
          lineupUrl +
          '\n\n' +
          'Si necesitan capturas o logos, aquí está el kit de prensa: ' +
          pressKitUrl +
          '\n\n' +
          '¿Tendrían 5 minutos esta semana para explorar una mención editorial?\n\n' +
          'Un saludo cordial,\n\n' +
          senderDisplayName +
          '\n\n' +
          complianceFooter,
      };
    }

    if (categoryKey === 'enterprise_scores') {
      const scorersUrl = buildPlaymakerUtmUrl(
        '/es/games/top_scorers.html',
        utmSource,
        campaign,
        'game_top_scorers'
      );
      return {
        subject: 'Retos diarios de fútbol listos para enlazar en ' + company,
        body:
          'Hola equipo de ' +
          company +
          ',\n\n' +
          'Seguimos la cobertura de datos y resultados que construyen en ' +
          domain +
          '. Creamos Playmaker, un arcade gratuito de juegos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 y actualización automática cada mañana.\n\n' +
          'Su equipo editorial puede compartir hoy mismo un enlace directo a Máximos Goleadores — con 10 Hubs de Liga, 3 Hubs de Premios, 40 Hubs de Club, 16 Hubs de Selección, Pasar y Jugar (2 jugadores) en 12 de 12 modos, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días — en boletines o redes:\n' +
          scorersUrl +
          '\n\n' +
          'Nota: si más adelante quisieran valorar una integración co-brandeada, evaluamos pilotos dedicados únicamente tras una llamada inicial. Kit de prensa: ' +
          pressKitUrl +
          '\n\n' +
          '¿Podríamos conversar 10 minutos con su equipo editorial o de alianzas?\n\n' +
          'Un saludo cordial,\n\n' +
          senderDisplayName +
          '\n\n' +
          complianceFooter,
      };
    }

    const transfersUrl = buildPlaymakerUtmUrl(
      '/es/games/top_transfers.html',
      utmSource,
      campaign,
      'game_top_transfers'
    );
    return {
      subject: 'Pasatiempos diarios de fútbol listos para enlazar en ' + company,
      body:
        'Hola equipo de ' +
        company +
        ',\n\n' +
        'Seguimos el contenido futbolero que publican en ' +
        domain +
        '. Creamos Playmaker, una plataforma gratuita de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renuevan solos a las 00:00 UTC.\n\n' +
        'Pueden sumar un "Reto del Día" con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días en artículos o newsletter sin carga técnica enlazando Top Fichajes:\n' +
        transfersUrl +
        '\n\n' +
        'Aquí tienen nuestro kit de prensa con recursos listos: ' +
        pressKitUrl +
        '\n\n' +
        '¿Tendrían 5 minutos esta semana para explorar una mención editorial?\n\n' +
        'Un saludo cordial,\n\n' +
        senderDisplayName +
        '\n\n' +
        complianceFooter,
    };
  }

  // English dynamic pitches
  const campaignEn = OUTREACH_UTM_CAMPAIGN_EN;
  const pressKitUrlEn = buildPlaymakerUtmUrl('/marketing.html', utmSource, campaignEn, 'press_kit');

  if (categoryKey === 'creator') {
    const teammatesUrl = buildPlaymakerUtmUrl(
      '/games/teammates.html',
      utmSource,
      campaignEn,
      'game_teammates'
    );
    return {
      subject: 'Daily "Beat My Score" Football Challenge for ' + company,
      body:
        'Hi ' +
        company +
        ' Team,\n\n' +
        'We follow your football coverage on ' +
        domain +
        '. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 with spoiler-free share grids and zero sign-up.\n\n' +
        'A quick "Beat My Score" challenge on Teammates — sharing an Open Challenge link or spinning up Private Friend Leagues (?league=CODE) for your audience, going head-to-head on air with 2-Player Pass & Play, and comparing Live Pick Rarity, Trophy Shelf badges, the Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and 7-Day Archive — sparks instant debate in podcast, YouTube, or X replies:\n' +
        teammatesUrl +
        '\n\n' +
        'Brand assets and gameplay screenshots are ready in our press kit: ' +
        pressKitUrlEn +
        '\n\n' +
        'Would you be open to trying a daily challenge shoutout with your audience?\n\n' +
        'Best regards,\n\n' +
        senderDisplayName +
        '\n\n' +
        complianceFooter,
    };
  }

  if (categoryKey === 'fantasy') {
    const linemUpUrl = buildPlaymakerUtmUrl(
      '/games/linem_up.html',
      utmSource,
      campaignEn,
      'game_linem_up'
    );
    return {
      subject: 'Ready-to-Link Daily Football Puzzles for ' + company,
      body:
        'Hi ' +
        company +
        ' Team,\n\n' +
        'We follow your fantasy football analysis on ' +
        domain +
        '. We built Playmaker, a free daily football puzzle arcade powered by verified Transfermarkt records updated through June 2026 that resets automatically at 00:00 UTC.\n\n' +
        "Between gameweeks, your managers can compete in Private Friend Leagues (?league=CODE), track Live Pick Rarity and 18 Milestone Badges on the Trophy Shelf, climb the Global Daily & Weekly Leaderboard, check Daily Community Benchmarks, or catch up via the 7-Day Archive with a zero-setup daily link to Lin'em Up straight in articles or newsletters:\n" +
        linemUpUrl +
        '\n\n' +
        'Logos and preview assets are in our press kit: ' +
        pressKitUrlEn +
        '\n\n' +
        'Would you be open to featuring a daily challenge link in an upcoming issue?\n\n' +
        'Best regards,\n\n' +
        senderDisplayName +
        '\n\n' +
        complianceFooter,
    };
  }

  if (categoryKey === 'enterprise_scores') {
    const scorersUrl = buildPlaymakerUtmUrl(
      '/games/top_scorers.html',
      utmSource,
      campaignEn,
      'game_top_scorers'
    );
    return {
      subject: 'Daily Football Challenges Ready to Link for ' + company,
      body:
        'Hi ' +
        company +
        ' Partnerships Team,\n\n' +
        'We follow your match and stats coverage on ' +
        domain +
        '. We built Playmaker, a free daily football trivia arcade powered by verified Transfermarkt data updated through June 2026 that refreshes automatically every day at 00:00 UTC.\n\n' +
        'With zero engineering overhead, your editorial or social team can link directly to Top Scorers — backed by 10 League Hubs, 3 Award Hubs, 40 Club Hubs, 16 Nation Hubs, 2-Player Pass & Play across 12 of 12 modes, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive — between matchdays:\n' +
        scorersUrl +
        '\n\n' +
        'If your team later explores a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call. Press kit: ' +
        pressKitUrlEn +
        '\n\n' +
        'Would someone on your editorial or partnerships team be open to a quick 10-minute chat?\n\n' +
        'Best regards,\n\n' +
        senderDisplayName +
        '\n\n' +
        complianceFooter,
    };
  }

  const transfersUrl = buildPlaymakerUtmUrl(
    '/games/top_transfers.html',
    utmSource,
    campaignEn,
    'game_top_transfers'
  );
  return {
    subject: 'Daily Football Puzzles Ready to Link for ' + company,
    body:
      'Hi ' +
      company +
      ' Editorial Team,\n\n' +
      'We follow your football coverage on ' +
      domain +
      '. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC.\n\n' +
      'Editors and newsletter writers can link directly to Top Transfers — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), the Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and 7-Day Archive — with zero setup:\n' +
      transfersUrl +
      '\n\n' +
      'Logos and preview assets are available in our press kit: ' +
      pressKitUrlEn +
      '\n\n' +
      'Would you have 5 minutes to discuss featuring a daily challenge link in your articles or newsletter?\n\n' +
      'Best regards,\n\n' +
      senderDisplayName +
      '\n\n' +
      complianceFooter,
  };
}

// SPANISH PROSPECTS WITH VERIFIED FALLBACKS
const SPANISH_LEADS = [
  {
    company: 'Biwenger (Diario AS)',
    category: 'Fantasy Football [Parent Group: PRISA Media]',
    email: 'contacto@biwenger.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.biwenger.com/contacto/',
    subject:
      'Retos diarios de fútbol para Biwenger: enlaces listos para newsletter y comunidad entre jornadas',
    body: 'Hola equipo de Biwenger,\n\nEn Biwenger tienen la mayor comunidad fantasy de LaLiga en España, y sabemos que mantener a los managers activos de lunes a jueves entre jornadas es todo un reto. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Once Inicial en sus artículos, newsletter o redes sin carga técnica — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/linem_up.html?utm_source=biwenger_diario_as&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_linem_up\n\nSi más adelante quisieran valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial. Kit de prensa y recursos: https://playmaker.best/es/marketing.html?utm_source=biwenger_diario_as&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían 5 minutos esta semana para explorar una mención editorial o reto semanal para su comunidad?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Mister Fantasy (Champion Games)',
    category: 'Fantasy Football',
    email: 'marc@championgames.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://mister.mundodeportivo.com/contact',
    subject: 'Reto diario de fútbol para la comunidad de Mister Fantasy (cero carga técnica)',
    body: 'Hola Marc,\n\nTe escribo porque sigo el desarrollo de Mister Fantasy y la experiencia tan cuidada que han creado para los managers de fútbol. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Once Inicial en sus artículos, newsletter o redes sin carga técnica — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/linem_up.html?utm_source=mister_fantasy_champion_games&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_linem_up\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=mister_fantasy_champion_games&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Te interesaría que charlemos 10 minutos sobre una colaboración en su newsletter o redes?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'FútbolFantasy',
    category: 'Alineaciones & Fantasy',
    email: 'futbolfantasy@gmail.com',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/futbolfantasy',
    subject: 'Reto diario de alineaciones y fútbol listo para enlazar en FútbolFantasy',
    body: 'Hola equipo de FútbolFantasy,\n\nFútbolFantasy es la web de referencia absoluta para quienes seguimos LaLiga y el fantasy a diario. Sus lectores pasan mucho tiempo analizando previas y posibles alineaciones. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Once Inicial en sus artículos, newsletter o redes sin carga técnica — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/linem_up.html?utm_source=futbolfantasy&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_linem_up\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=futbolfantasy&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar una mención editorial o enlace diario para ver cómo responde su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Jornada Perfecta',
    category: 'Fantasy & Noticias',
    email: 'jornadaperfecta@gmail.com',
    fallbackChannel: 'Web Form',
    fallbackUrl: 'https://www.jornadaperfecta.com/blog/contacto/',
    subject: 'Colaboración editorial para Jornada Perfecta: Reto diario de fútbol en vivo',
    body: 'Hola equipo de Jornada Perfecta,\n\nSeguimos de cerca sus análisis, guías fantasy y podcasts para managers en España. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Más o Menos en sus artículos, newsletter o redes sin carga técnica — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/more_or_less.html?utm_source=jornada_perfecta&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_more_or_less\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=jornada_perfecta&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos para explorar una mención editorial o reto conjunto en su newsletter?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Comunio España',
    category: 'Fantasy Football',
    email: 'info@comunio.es',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/comunioEs',
    subject: 'Reto diario "Supera mi puntuación" para las comunidades de Comunio',
    body: 'Hola equipo de Comunio,\n\nComunio es la plataforma histórica por excelencia para ligas de amigos en el fútbol español. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Cualquiera Menos en sus artículos, newsletter o redes sin carga técnica — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/anyone_but.html?utm_source=comunio_espana&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_anyone_but\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=comunio_espana&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Sería posible coordinar unos minutos para comentarlo?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'BeSoccer / Resultados de Fútbol',
    category: 'Scores & Datos (España)',
    email: 'sponsoring@besoccer.com',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/besoccer_ES',
    subject: 'Retos diarios de datos futbolísticos listos para enlazar en BeSoccer',
    body: 'Hola equipo de BeSoccer,\n\nConocemos el ecosistema de BeSoccer y la enorme base de datos con la que alimentan a millones de aficionados tanto en España como en Latinoamérica. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Máximos Goleadores en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/top_scorers.html?utm_source=besoccer_resultados_de_futbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_top_scorers\n\nSi más adelante quisieran valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial. Kit de prensa y recursos: https://playmaker.best/es/marketing.html?utm_source=besoccer_resultados_de_futbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Con quién de su equipo editorial o de alianzas podríamos conversar unos minutos?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Promiedos',
    category: 'Scores & Tablas (Argentina)',
    email: 'contact@promiedos.com.ar',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/Promiedos',
    subject: 'El Juego del Día para la comunidad de Promiedos (enlace directo y cero vueltas)',
    body: 'Hola gente de Promiedos,\n\nTodos los que amamos el fútbol entramos a Promiedos a mirar las tablas, los historiales y los resultados al minuto. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Cadena de Jugadores en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/player_chain.html?utm_source=promiedos&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_player_chain\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=promiedos&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían 5 minutos esta semana para explorar una mención editorial o reto diario para su comunidad?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Relevo (Vocento)',
    category: 'Medio Deportivo (España)',
    email: 'redaccion_rel@relevo.com',
    fallbackChannel: 'Web Publicidad',
    fallbackUrl: 'https://www.relevo.com/publicidad/',
    subject: 'Propuesta editorial para Relevo: Pasatiempos diarios de fútbol listos para enlazar',
    body: 'Hola equipo de Relevo,\n\nNos encanta el tono fresco y la forma visual con la que conectan con los aficionados en Relevo. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Esto y Aquello en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/this_and_that.html?utm_source=relevo_vocento&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_this_and_that\n\nSi más adelante quisieran valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial. Kit de prensa y recursos: https://playmaker.best/es/marketing.html?utm_source=relevo_vocento&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos esta semana para ver si encaja en su sección digital, newsletter o redes?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Revista Panenka',
    category: 'Cultura & Revista (España)',
    email: 'publicidad@panenka.org',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/RevistaPanenka',
    subject:
      'Colaboración editorial para Panenka: Pasatiempos diarios de cultura y memoria futbolera',
    body: 'Hola equipo de Panenka,\n\nPanenka es el hogar de la memoria y la cultura futbolera en nuestro idioma. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo nuestros 3 Hubs de Premios (Balón de Oro, Ganadores de la Champions y Ganadores del Mundial) con retos diarios como Pasaporte FC — junto a 10 Hubs de Liga, 40 Hubs de Club, 16 Hubs de Selección, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/premios/?utm_source=revista_panenka&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=awards_hub\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=revista_panenka&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría que intercambiemos impresiones sobre una recomendación editorial o en su newsletter?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'ElDesmarque (Mediaset)',
    category: 'Medio Deportivo (España)',
    email: 'redaccion@eldesmarque.com',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/eldesmarque',
    subject: 'Enlaces diarios de trivia futbolera para la cobertura club a club de ElDesmarque',
    body: 'Hola equipo de ElDesmarque,\n\nNos ponemos en contacto para presentarles una propuesta editorial sin carga técnica orientada a enriquecer la cobertura diaria de sus lectores en ElDesmarque. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Conexión de Clubes en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/club_connect.html?utm_source=eldesmarque_mediaset&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_club_connect\n\nSi más adelante quisieran valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial. Kit de prensa y recursos: https://playmaker.best/es/marketing.html?utm_source=eldesmarque_mediaset&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Con qué persona de su equipo editorial o digital podríamos comentarlo?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Futbol Sites / Bolavip',
    category: 'Red de Medios (LatAm)',
    email: 'contact@futbolsites.net',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.futbolsites.net/contacto',
    subject:
      'Retos diarios de fútbol listos para enlazar en la red de Futbol Sites (Bolavip, RedGol)',
    body: 'Hola equipo de Futbol Sites,\n\nConocemos el alcance de su red de medios deportivos en América Latina y el mercado hispano de Estados Unidos (Bolavip, RedGol, DaleAlbo, etc.). Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo el Hub diario de Champions League (con retos diarios como Máximos Goleadores) sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/ligas/champions-league/?utm_source=futbol_sites_bolavip&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nSi más adelante quisieran valorar una integración co-brandeada a medida, evaluamos pilotos dedicados únicamente tras una llamada inicial. Kit de prensa y recursos: https://playmaker.best/es/marketing.html?utm_source=futbol_sites_bolavip&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Podríamos coordinar una breve llamada de 10 minutos con su equipo editorial o de alianzas?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Somos Invictos',
    category: 'Comunidad & Medios (México/LatAm)',
    email: 'contacto@somosinvictos.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/SomosInvictos',
    subject: 'Dinámica diaria "Supera mi puntuación" para la comunidad de Somos Invictos',
    body: 'Hola equipo de Somos Invictos,\n\nSeguimos a diario el contenido y los debates que generan con la comunidad futbolera más apasionada de redes. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Compañeros en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/teammates.html?utm_source=somos_invictos&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_teammates\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=somos_invictos&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Qué les parece si armamos un reto diario sencillo para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'JuanFutbol',
    category: 'Medio Joven (México)',
    email: 'hey@juanfutbol.com',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/juanfutbol',
    subject: 'Reto diario "Supera mi puntuación" para la comunidad de JuanFutbol',
    body: 'Hola compas de JuanFutbol,\n\nUstedes tienen la vibra más entretenida y cercana del fútbol digital en México y Latinoamérica. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Cualquiera Menos en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/anyone_but.html?utm_source=juanfutbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_anyone_but\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=juanfutbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les late que platiquemos 5 minutos para armar una dinámica juntos?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Estadio Deportivo',
    category: 'Medio Deportivo Digital (España)',
    email: 'redaccion@estadiodeportivo.com',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/Estadio_ED',
    subject: 'Reto diario de fútbol para la comunidad de Estadio Deportivo',
    body: 'Hola equipo de Estadio Deportivo,\n\nSeguimos muy de cerca la cobertura diaria de LaLiga y el fútbol español que realizan en Estadio Deportivo. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo nuestro Hub del Sevilla FC — con retos diarios como Compañeros junto a 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/clubes/sevilla/?utm_source=estadio_deportivo&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=hero\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=estadio_deportivo&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría que conversemos brevemente sobre un reto diario para sus lectores?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Play Fútbol (Cadena SER)',
    category: 'Podcast de Fútbol [Parent Group: PRISA Media]',
    email: 'playfutbol@prisa.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/PlayFutbolSER',
    subject:
      'Idea de sección de 2 minutos para Play Fútbol (Cadena SER): reto diario de fútbol en directo',
    body: 'Hola equipo de Play Fútbol,\n\nPlay Fútbol es una referencia imprescindible para quienes disfrutan del fútbol internacional, sus historias y sus datos. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Compañeros — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/teammates.html?utm_source=play_futbol_cadena_ser&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_teammates\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=play_futbol_cadena_ser&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o directo?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'El Partidazo de COPE',
    category: 'Podcast de Fútbol',
    email: 'elpartidazo@cope.es',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/partidazocope',
    subject:
      'Idea de sección de 2 minutos para El Partidazo de COPE: reto diario de fútbol en directo',
    body: 'Hola equipo de El Partidazo de COPE,\n\nEl Partidazo de COPE reúne cada noche a una de las audiencias futboleras más fieles y participativas en español. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Compañeros — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/teammates.html?utm_source=el_partidazo_de_cope&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_teammates\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=el_partidazo_de_cope&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o directo?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Radioestadio (Onda Cero)',
    category: 'Podcast de Fútbol',
    email: 'radioestadio@ondacero.es',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/Radioestadio',
    subject:
      'Idea de sección de 2 minutos para Radioestadio (Onda Cero): reto diario de fútbol en directo',
    body: 'Hola equipo de Radioestadio,\n\nRadioestadio conecta a diario con miles de oyentes apasionados por los datos, las alineaciones y el debate futbolero. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir nuestro Hub de la UEFA Europa League — con retos diarios como Compañeros, enlaces de Reto Abierto, Pasar y Jugar (2 jugadores), 10 Hubs de Liga, 3 Hubs de Premios, Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/ligas/europa-league/?utm_source=radioestadio_onda_cero&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=radioestadio_onda_cero&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o directo?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'La Pizarra de Quintana (Radio MARCA)',
    category: 'Podcast de Fútbol',
    email: 'radiomarca@marca.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/LaPizarraQM',
    subject:
      'Idea de sección de 2 minutos para La Pizarra de Quintana (Radio MARCA): reto diario de fútbol en directo',
    body: 'Hola equipo de La Pizarra de Quintana,\n\nLa Pizarra de Quintana destaca por su enfoque táctico y por una comunidad muy futbolera que disfruta poniendo a prueba su memoria. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Compañeros — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/teammates.html?utm_source=la_pizarra_de_quintana_radio_marca&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_teammates\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=la_pizarra_de_quintana_radio_marca&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o directo?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Olé Podcast (Argentina)',
    category: 'Podcast de Fútbol',
    email: 'redaccion@ole.com.ar',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/DiarioOle',
    subject:
      'Idea de sección de 2 minutos para Olé Podcast (Argentina): reto diario de fútbol en directo',
    body: 'Hola equipo de Olé,\n\nOlé acompaña a los fanáticos del fútbol argentino y sudamericano con el mejor ritmo informativo y debate diario. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Compañeros — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/teammates.html?utm_source=ole_podcast_argentina&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_teammates\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=ole_podcast_argentina&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o directo?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Apuntes de Rabona',
    category: 'Creador YouTube / Cultura',
    email: 'contacto@apuntesderabona.com',
    fallbackChannel: 'YouTube / Twitter',
    fallbackUrl: 'https://www.youtube.com/@ApuntesdeRabona',
    subject: 'Reto diario "Supera mi puntuación" para la audiencia de Apuntes de Rabona',
    body: 'Hola equipo de Apuntes de Rabona,\n\nApuntes de Rabona construye algunas de las mejores historias y crónicas culturales del fútbol en español. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Cadena de Jugadores — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/player_chain.html?utm_source=apuntes_de_rabona&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_player_chain\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=apuntes_de_rabona&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les encajaría compartir un enlace de reto diario en un próximo vídeo, directo o boletín?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'El Día Después (Movistar)',
    category: 'Creador YouTube / Video',
    email: 'contacto@movistarplus.es',
    fallbackChannel: 'YouTube / Twitter',
    fallbackUrl: 'https://www.youtube.com/@ElDiaDespues',
    subject: 'Reto diario "Supera mi puntuación" para la audiencia de El Día Después (Movistar)',
    body: 'Hola equipo de El Día Después,\n\nEl Día Después es un icono de la memoria futbolera en España y su audiencia en YouTube vive cada detalle histórico. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Cadena de Jugadores — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/player_chain.html?utm_source=el_dia_despues_movistar&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_player_chain\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=el_dia_despues_movistar&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les encajaría compartir un enlace de reto diario en un próximo vídeo, directo o boletín?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Ecos del Balón',
    category: 'Creador Newsletter / Análisis',
    email: 'contacto@ecosdelbalon.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/ecosdelbalon',
    subject: 'Reto diario "Supera mi puntuación" para la audiencia de Ecos del Balón',
    body: 'Hola equipo de Ecos del Balón,\n\nLa comunidad de Ecos del Balón valora el conocimiento profundo del juego, los nombres propios y la memoria táctica. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Cadena de Jugadores — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/player_chain.html?utm_source=ecos_del_balon&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_player_chain\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=ecos_del_balon&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les encajaría compartir un enlace de reto diario en un próximo vídeo, directo o boletín?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Sphera Sports',
    category: 'Creador Newsletter / Medios',
    email: 'redaccion@spherasports.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/SpheraSports',
    subject: 'Reto diario "Supera mi puntuación" para la audiencia de Sphera Sports',
    body: 'Hola equipo de Sphera Sports,\n\nSphera Sports combina periodismo independiente y cultura futbolera para lectores muy exigentes. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Cadena de Jugadores — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/player_chain.html?utm_source=sphera_sports&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_player_chain\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=sphera_sports&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les encajaría compartir un enlace de reto diario en un próximo vídeo, directo o boletín?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Líbero Revista',
    category: 'Creador Newsletter / Cultura',
    email: 'info@revistalibero.com',
    fallbackChannel: 'Web Editorial',
    fallbackUrl: 'https://revistalibero.com/pages/nosotros',
    subject: 'Reto diario "Supera mi puntuación" para la audiencia de Líbero Revista',
    body: 'Hola equipo de Revista Líbero,\n\nLíbero cuida la cultura y la historia del fútbol como pocos medios en nuestro idioma. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir nuestros 3 Hubs de Premios (Balón de Oro, Ganadores de la Champions y Ganadores del Mundial) con retos como Cadena de Jugadores — junto a 10 Hubs de Liga, Pasar y Jugar (2 jugadores), Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/premios/?utm_source=libero_revista&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=awards_hub\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=libero_revista&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les encajaría compartir un enlace de reto diario en un próximo vídeo, directo o boletín?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Comuniate',
    category: 'Comunidad Fantasy LaLiga',
    email: 'comuniate@gmail.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.comuniate.com/contacto',
    subject: 'Reto diario entre jornadas para los managers de Comuniate',
    body: 'Hola equipo de Comuniate,\n\nComuniate es una parada obligada cada semana para miles de managers que preparan sus alineaciones fantasy en LaLiga. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Once Inicial en sus artículos, newsletter o redes sin carga técnica — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/linem_up.html?utm_source=comuniate&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_linem_up\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=comuniate&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Podríamos explorar una recomendación o enlace diario para su comunidad fantasy entre jornadas?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Comuniazo',
    category: 'Comunidad Fantasy LaLiga',
    email: 'contacto@comuniazo.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.comuniazo.com/contacto',
    subject: 'Reto diario entre jornadas para los managers de Comuniazo',
    body: 'Hola equipo de Comuniazo,\n\nComuniazo es una de las referencias diarias clave para los managers de fútbol fantasy en España que siguen alineaciones, mercados y estadísticas toda la semana. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Once Inicial en sus artículos, newsletter o redes sin carga técnica — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/linem_up.html?utm_source=comuniazo&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_linem_up\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=comuniazo&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Podríamos explorar una recomendación o enlace diario para su comunidad fantasy entre jornadas?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Analítica Fantasy',
    category: 'Comunidad Fantasy LaLiga',
    email: 'info@analiticafantasy.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/AnaliticaFntsy',
    subject: 'Reto diario entre jornadas para los managers de Analítica Fantasy',
    body: 'Hola equipo de Analítica Fantasy,\n\nLos seguidores de Analítica Fantasy disfrutan comparando estadísticas, rachas y rendimientos jornada tras jornada. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Once Inicial en sus artículos, newsletter o redes sin carga técnica — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/linem_up.html?utm_source=analitica_fantasy&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_linem_up\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=analitica_fantasy&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Podríamos explorar una recomendación o enlace diario para su comunidad fantasy entre jornadas?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Mediotiempo (Fantasy Liga MX)',
    category: 'Comunidad Fantasy LatAm',
    email: 'contacto@mediotiempo.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/mediotiempo',
    subject: 'Reto diario entre jornadas para los managers de Mediotiempo (Fantasy Liga MX)',
    body: 'Hola equipo de Mediotiempo,\n\nMediotiempo impulsa una de las mayores comunidades futboleras y fantasy de México y Latinoamérica. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Once Inicial en sus artículos, newsletter o redes sin carga técnica — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/linem_up.html?utm_source=mediotiempo_fantasy_liga_mx&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_linem_up\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=mediotiempo_fantasy_liga_mx&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Podríamos explorar una recomendación o enlace diario para su comunidad fantasy entre jornadas?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Xataka',
    category: 'Blog de Juegos Diarios y Wordle',
    email: 'contacto@xataka.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.xataka.com/contacto',
    subject: 'Propuesta para Xataka: Arcade gratuito de 12 juegos diarios estilo Wordle de fútbol',
    body: 'Hola equipo editorial de Xataka,\n\nEn Xataka publican algunas de las mejores guías y recopilatorios de juegos diarios de navegador y alternativas a Wordle en español. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Top Fichajes en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/top_transfers.html?utm_source=xataka&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_top_transfers\n\nLogos, capturas de juego y ficha editorial listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=xataka&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Valorarían incluir Playmaker en su próximo recopilatorio de juegos diarios o alternativas a Wordle?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'AnaitGames',
    category: 'Blog de Juegos Diarios y Videojuegos',
    email: 'pistas@anaitgames.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.anaitgames.com/contacto',
    subject: 'Arcade diario de trivia futbolera para recomendar en AnaitGames',
    body: 'Hola equipo de AnaitGames,\n\nEn AnaitGames cuidan como pocos la curación de videojuegos independientes y juegos diarios en español. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Once Inicial en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/linem_up.html?utm_source=anaitgames&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_linem_up\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=anaitgames&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les interesaría echarle un vistazo a Playmaker para una mención breve o recomendación de fin de semana?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Vandal (El Español)',
    category: 'Blog de Juegos Diarios y Wordle',
    email: 'contacto@vandal.net',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/VandalOnline',
    subject:
      'Propuesta para Vandal (El Español): Arcade gratuito de 12 juegos diarios estilo Wordle de fútbol',
    body: 'Hola redacción de Vandal,\n\nVandal acerca cada semana a sus lectores los mejores juegos gratuitos, curiosidades y desafíos diarios online. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Top Fichajes en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/top_transfers.html?utm_source=vandal_el_espanol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_top_transfers\n\nLogos, capturas de juego y ficha editorial listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=vandal_el_espanol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Valorarían incluir Playmaker en su próximo recopilatorio de juegos diarios o alternativas a Wordle?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Hipertextual',
    category: 'Blog de Juegos Diarios y Cultura Digital',
    email: 'prensa@hipertextual.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://hipertextual.com/contacto/',
    subject: 'Juegos diarios de fútbol estilo Wordle listos para enlazar en Hipertextual',
    body: 'Hola equipo de Hipertextual,\n\nHipertextual reúne a lectores en España y Latinoamérica apasionados por la cultura digital y los juegos diarios. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Pasaporte FC en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/passport_fc.html?utm_source=hipertextual&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_passport_fc\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=hipertextual&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos para explorar una mención editorial en su sección de juegos diarios o newsletter?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'HobbyConsolas',
    category: 'Blog de Juegos Diarios y Wordle',
    email: 'cartas.hobbyconsolas@henneomagazines.com',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/hobby_consolas',
    subject:
      'Propuesta para HobbyConsolas: Arcade gratuito de 12 juegos diarios estilo Wordle de fútbol',
    body: 'Hola redacción de HobbyConsolas,\n\nHobbyConsolas cuenta con guías muy visitadas sobre juegos diarios gratuitos, trivials y retos de navegador. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Top Fichajes en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/top_transfers.html?utm_source=hobbyconsolas&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_top_transfers\n\nLogos, capturas de juego y ficha editorial listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=hobbyconsolas&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Valorarían incluir Playmaker en su próximo recopilatorio de juegos diarios o alternativas a Wordle?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'La Palabra del Día',
    category: 'Directorio de Juegos Diarios y Wordle',
    email: 'contacto@lapalabradeldia.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://lapalabradeldia.com/contacto/',
    subject:
      'Arcade gratuito de 12 juegos diarios de fútbol para la comunidad de La Palabra del Día',
    body: 'Hola equipo de La Palabra del Día,\n\nLa Palabra del Día es una referencia para los jugadores hispanohablantes que disfrutan cada mañana de retos diarios tipo Wordle. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Cadena de Jugadores en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/player_chain.html?utm_source=la_palabra_del_dia&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_player_chain\n\nLogos, capturas de juego y ficha editorial listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=la_palabra_del_dia&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría incluir o recomendar Playmaker en su directorio de juegos diarios o en una próxima guía?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Récord (México)',
    category: 'Medio Deportivo Digital (México / LatAm)',
    email: 'contacto@record.com.mx',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/record_mexico',
    subject: 'Retos diarios de fútbol gratis para la comunidad de Récord en México',
    body: 'Hola equipo de Récord,\n\nRécord conecta cada día con millones de aficionados al fútbol mexicano, Liga MX y el fútbol internacional. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Máximos Goleadores en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/top_scorers.html?utm_source=record_mexico&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_top_scorers\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=record_mexico&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría compartir un enlace diario de Playmaker en sus artículos o redes sociales?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'LevelUp',
    category: 'Blog y Directorio de Juegos (LatAm)',
    email: 'contacto@levelup.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.levelup.com/contacto/',
    subject: 'Recomendación de pasatiempos diarios de fútbol gratuitos para LevelUp',
    body: 'Hola equipo de LevelUp,\n\nLevelUp es uno de los medios de videojuegos y entretenimiento digital más leídos en México y Latinoamérica. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Cualquiera Menos en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/anyone_but.html?utm_source=levelup&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_anyone_but\n\nLogos, capturas de juego y ficha editorial listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=levelup&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría incluir o recomendar Playmaker en su directorio de juegos diarios o en una próxima guía?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'MuchoDeporte',
    category: 'Medio Deportivo Digital / Shorts (España)',
    email: 'redaccion@muchodeporte.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.muchodeporte.com/contacto/',
    subject: 'Reto diario "Supera mi puntuación" para vídeos cortos y comunidad de MuchoDeporte',
    body: 'Hola equipo de MuchoDeporte,\n\nSeguimos su cobertura futbolera diaria y el ritmo ágil con el que generan conversación entre aficionados en web y vídeo corto. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Compañeros — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/teammates.html?utm_source=muchodeporte&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_teammates\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=muchodeporte&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les encajaría probar un reto diario rápido en un próximo vídeo corto o publicación?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'TodoJuegosGratis (Juegos de Fútbol)',
    category: 'Directorio de Juegos de Fútbol y Trivia',
    email: 'contacto@todojuegosgratis.es',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.todojuegosgratis.es/juegos/futbol',
    subject: 'Nuevo arcade gratuito de retos diarios de fútbol para TodoJuegosGratis',
    body: 'Hola equipo de TodoJuegosGratis,\n\nTodoJuegosGratis es uno de los directorios en español de referencia para jugadores que buscan juegos de fútbol gratis online. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Esto y Aquello en su sección de juegos de fútbol sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/this_and_that.html?utm_source=todojuegosgratis_juegos_de_futbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_this_and_that\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=todojuegosgratis_juegos_de_futbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Podríamos incluir Playmaker en su catálogo de juegos de fútbol y trivia diaria en español?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Somos Fútbol',
    category: 'Creador TikTok / Shorts / Comunidad',
    email: 'contacto@somosfutbol.es',
    fallbackChannel: 'Web Editorial',
    fallbackUrl: 'https://www.somosfutbol.es/sobre-nosotros/',
    subject: 'Reto diario de 2 minutos para los vídeos cortos y redes de Somos Fútbol',
    body: 'Hola equipo de Somos Fútbol,\n\nSomos Fútbol reúne a una comunidad apasionada por la actualidad, los datos y los retos diarios del balón. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Más o Menos — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/more_or_less.html?utm_source=somos_futbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_more_or_less\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=somos_futbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les encajaría probar un reto diario rápido en un próximo vídeo corto o publicación?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Sonrían, que es Fútbol',
    category: 'Podcast y Newsletter de Fútbol (España)',
    email: 'contacto@daniabanda.com',
    fallbackChannel: 'Web / Newsletter',
    fallbackUrl: 'https://sonrianqueesfutbol.substack.com/about',
    subject: 'Idea de sección de 2 minutos para Sonrían, que es Fútbol: reto diario de fútbol',
    body: 'Hola equipo de Sonrían, que es Fútbol,\n\nSonrían, que es Fútbol combina entrevistas, historias y actualidad futbolera en podcast y newsletter para una comunidad muy fiel. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Compañeros — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/teammates.html?utm_source=sonrian_que_es_futbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_teammates\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=sonrian_que_es_futbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o entrega de la newsletter?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Podimo España',
    category: 'Red de Podcasts (España / LatAm)',
    email: 'press@podimo.com',
    fallbackChannel: 'Web / Acerca',
    fallbackUrl: 'https://podimo.com/es/about',
    subject: 'Sección interactiva diaria de fútbol para los podcasts deportivos de Podimo',
    body: 'Hola equipo de Podimo,\n\nPodimo impulsa algunos de los podcasts deportivos y de entretenimiento más escuchados en español. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Cadena de Jugadores — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/player_chain.html?utm_source=podimo_espana&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_player_chain\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=podimo_espana&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o entrega?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Grada3',
    category: 'Newsletter y Medio Deportivo (España)',
    email: 'info@grada3.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.grada3.com/contacto/',
    subject: 'Pasatiempos diarios de fútbol listos para enlazar en Grada3',
    body: 'Hola equipo de Grada3,\n\nGrada3 ofrece una cobertura diaria muy cercana del fútbol español e internacional con una comunidad fiel. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo nuestro Hub de la UEFA Europa League — con retos diarios como Once Inicial, 10 Hubs de Liga, 3 Hubs de Premios, 40 Hubs de Club, 16 Hubs de Selección, Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/ligas/europa-league/?utm_source=grada3&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=grada3&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'VIP Deportivo',
    category: 'Newsletter y Medio Deportivo (España)',
    email: 'comunicacion@vipdeportivo.es',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://vipdeportivo.es/contacto/',
    subject: 'Enlaces diarios de trivia futbolera para lectores de VIP Deportivo',
    body: 'Hola equipo de VIP Deportivo,\n\nSeguimos el crecimiento de VIP Deportivo cubriendo LaLiga, Champions y fútbol europeo cada día. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo nuestro Hub del FC Barcelona — con retos diarios como Máximos Goleadores, 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/clubes/barcelona/?utm_source=vip_deportivo&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=hero\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=vip_deportivo&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'El Gol Digital',
    category: 'Medio Deportivo Digital (España)',
    email: 'info@elgoldigital.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.elgoldigital.com/contacto/',
    subject: 'Retos diarios de fichajes y fútbol listos para enlazar en El Gol Digital',
    body: 'Hola equipo de El Gol Digital,\n\nLos lectores de El Gol Digital siguen cada rumor de fichajes y movimiento de mercado en España y Europa. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo nuestro Hub del Real Madrid — con retos diarios como Top Fichajes junto a 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/clubes/real-madrid/?utm_source=el_gol_digital&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=hero\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=el_gol_digital&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'FutbolArgentino.com',
    category: 'Medio Deportivo (Argentina / LatAm)',
    email: 'publicidad@interlatin.com',
    fallbackChannel: 'Web Publicidad',
    fallbackUrl: 'https://www.futbolargentino.com/publicidad/',
    subject:
      'El Juego del Día: 12 retos diarios de fútbol para la comunidad de FutbolArgentino.com',
    body: 'Hola equipo de FutbolArgentino.com,\n\nFutbolArgentino.com acompaña cada jornada a miles de fanáticos del fútbol argentino y sudamericano. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo nuestro Hub de la Selección de Argentina — con retos diarios como Jugó Con junto a 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/selecciones/argentina/?utm_source=futbolargentino_com&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=hero\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=futbolargentino_com&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'El Desconcierto (Chile)',
    category: 'Medio Digital y Deportes (Chile / LatAm)',
    email: 'gonzalobadal@eldesconcierto.cl',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://eldesconcierto.cl/contacto',
    subject: 'Retos diarios de fútbol gratuitos para los lectores de El Desconcierto en Chile',
    body: 'Hola Gonzalo,\n\nEl Desconcierto ofrece una cobertura digital independiente muy seguida en Chile, incluyendo fútbol y cultura deportiva. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Cadena de Jugadores en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/player_chain.html?utm_source=el_desconcierto_chile&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_player_chain\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=el_desconcierto_chile&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Te interesaría explorar un enlace editorial o reto diario para sus lectores entre jornadas?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'El Ciudadano (Chile)',
    category: 'Medio Digital y Deportes (Chile / LatAm)',
    email: 'jpineda@elciudadano.cl',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.elciudadano.com/contacto/',
    subject: 'Trivia diaria de fútbol lista para enlazar en El Ciudadano (Chile)',
    body: 'Hola equipo editorial de El Ciudadano,\n\nEl Ciudadano cuenta con una gran comunidad lectora en Chile y Latinoamérica interesada en actualidad y deportes. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Compañeros en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/teammates.html?utm_source=el_ciudadano_chile&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_teammates\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=el_ciudadano_chile&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían 5 minutos para valorar incluir un reto diario de fútbol en sus notas o redes?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Infobae Deportes',
    category: 'Medio Deportivo (LatAm / US Hispanic)',
    email: 'redaccion@infobae.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.infobae.com/contacto/',
    subject: 'Pasatiempos diarios de fútbol listos para enlazar en Infobae Deportes',
    body: 'Hola equipo de Infobae Deportes,\n\nInfobae Deportes alcanza a millones de lectores futboleros en Argentina, México, Colombia y Estados Unidos. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Pasaporte FC en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/passport_fc.html?utm_source=infobae_deportes&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_passport_fc\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=infobae_deportes&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'La Opinión (US Hispanic)',
    category: 'Medio Deportivo (US Hispanic)',
    email: 'advertise@impremedia.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://laopinion.com/contacto/',
    subject: 'Retos diarios de fútbol en español para la audiencia de La Opinión',
    body: 'Hola equipo de La Opinión,\n\nLa Opinión es el diario en español de referencia en Estados Unidos, con una comunidad apasionada por el fútbol internacional y el Mundial. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara conectar con su audiencia futbolera todo el año, pueden enlazar hoy mismo nuestro Hub del Mundial — con juegos diarios como Más o Menos, 40 Hubs de Club, 16 Hubs de Selección, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/ligas/mundial/?utm_source=la_opinion_us_hispanic&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=world_cup_hub\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=la_opinion_us_hispanic&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Deporte Total USA',
    category: 'Medio y Podcast de Fútbol (US Hispanic)',
    email: 'info@deportetotalusa.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://deportetotalusa.com/contacto/',
    subject: 'Sección diaria de trivia futbolera para la audiencia de Deporte Total USA',
    body: 'Hola equipo de Deporte Total USA,\n\nDeporte Total USA cubre con gran cercanía la MLS, la Liga MX y el fútbol internacional para la audiencia hispana en EE. UU. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación" sobre fútbol internacional, pueden compartir nuestro Hub del Mundial — con retos diarios como Compañeros, enlaces de Reto Abierto, Pasar y Jugar (2 jugadores), Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/ligas/mundial/?utm_source=deporte_total_usa&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=world_cup_hub\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=deporte_total_usa&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar una sección breve de reto diario en un próximo episodio o entrega?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Pulzo Deportes (Colombia)',
    category: 'Medio Deportivo Digital (Colombia / LatAm)',
    email: 'contactenos@pulzo.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.pulzo.com/contacto',
    subject: 'Retos diarios de fútbol sin registro para la audiencia de Pulzo Deportes en Colombia',
    body: 'Hola equipo de Pulzo Deportes,\n\nPulzo Deportes es uno de los medios digitales independientes con mayor alcance entre los futboleros en Colombia. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Más o Menos en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/more_or_less.html?utm_source=pulzo_deportes_colombia&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_more_or_less\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=pulzo_deportes_colombia&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar una mención editorial o enlace diario en su sección de deportes?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Tenfield (Uruguay)',
    category: 'Medio Deportivo (Uruguay / LatAm)',
    email: 'comunicaciones@tenfield.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.tenfield.com.uy/contacto/',
    subject: 'Retos diarios de historia y memoria futbolera para la audiencia de Tenfield',
    body: 'Hola equipo de Tenfield,\n\nTenfield es la casa del fútbol uruguayo, con una audiencia que vive la historia mundialista y sudamericana con pasión. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo nuestro Hub de la Selección de Uruguay — con retos diarios como Pasaporte FC junto a 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/selecciones/uruguay/?utm_source=tenfield_uruguay&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=hero\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=tenfield_uruguay&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario para su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'futvox (México)',
    category: 'Podcast de Fútbol (México / LatAm)',
    email: 'trafico@futvox.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl: 'https://podcasts.apple.com/mx/podcast/futvox/id1580441432',
    subject: 'Reto diario de fútbol para los episodios y comunidad de futvox en México',
    body: 'Hola equipo de futvox,\n\nfutvox reúne algunos de los podcasts de fútbol más activos y escuchados en México y Latinoamérica. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Once Inicial — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/linem_up.html?utm_source=futvox_mexico&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_linem_up\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=futvox_mexico&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar un segmento rápido de trivia diaria de Playmaker con su audiencia?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Los Mero Meros de la Raza (Unanimo Deportes)',
    category: 'Podcast de Fútbol (México / LatAm)',
    email: 'unanimopodcast@gmail.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl:
      'https://podcasts.apple.com/mx/podcast/los-mero-meros-de-la-raza-unanimo-deportes/id1567990405',
    subject: 'Trivia diaria de fútbol para Los Mero Meros de la Raza y oyentes de Liga MX',
    body: 'Hola equipo de Unanimo Deportes,\n\nLos Mero Meros de la Raza acompaña cada semana a la afición de la Liga MX y el fútbol latinoamericano. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Máximos Goleadores — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/top_scorers.html?utm_source=los_mero_meros_de_la_raza_unanimo_deportes&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_top_scorers\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=los_mero_meros_de_la_raza_unanimo_deportes&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría compartir un reto diario de Playmaker con sus oyentes en un próximo episodio?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'CrazyGames (Juegos de Fútbol)',
    category: 'Directorio de Juegos de Fútbol y Trivia',
    email: 'general@crazygames.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.crazygames.com/es/t/soccer',
    subject: 'Nuevo arcade gratuito de retos diarios de fútbol para CrazyGames en español',
    body: 'Hola equipo de CrazyGames,\n\nCrazyGames es uno de los directorios en español de referencia para jugadores que buscan juegos de fútbol y retos diarios online. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Esto y Aquello en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/this_and_that.html?utm_source=crazygames_juegos_de_futbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_this_and_that\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=crazygames_juegos_de_futbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Podríamos incluir Playmaker en su catálogo de juegos de fútbol y retos diarios en español?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Fútbol de Primera Daily Show',
    category: 'Podcast de Fútbol (Argentina / LatAm)',
    email: 'info@sonoromedia.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl: 'https://podcasts.apple.com/ar/podcast/futbol-de-primera-daily-show/id1450309384',
    subject: 'Retos diarios de fútbol en vivo para la comunidad de Fútbol de Primera Daily Show',
    body: 'Hola equipo de Fútbol de Primera y Sonoro,\n\nFútbol de Primera Daily Show es una cita diaria imprescindible para los seguidores del fútbol argentino y latinoamericano. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Cadena de Jugadores — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/player_chain.html?utm_source=futbol_de_primera_daily_show&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_player_chain\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=futbol_de_primera_daily_show&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían 5 minutos para explorar una mención o reto semanal con sus oyentes?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'La Número 12',
    category: 'Medio y Comunidad Futbolera (Argentina / LatAm)',
    email: 'lanumero12comar@gmail.com',
    fallbackChannel: 'Web Publicidad',
    fallbackUrl: 'https://lanumero12.com.ar/publicidad/',
    subject:
      '12 juegos diarios de Copa Libertadores y fútbol listos para compartir en La Número 12',
    body: 'Hola equipo de La Número 12,\n\nLa Número 12 mueve a una de las comunidades futboleras más activas de Argentina con cobertura diaria y debate constante. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo nuestro Hub de la Copa Libertadores con retos diarios como Máximos Goleadores en sus artículos, newsletter o redes sin carga técnica — junto a 10 Hubs de Liga, 3 Hubs de Premios, 40 Hubs de Club, 16 Hubs de Selección, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/ligas/copa-libertadores/?utm_source=la_numero_12&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=la_numero_12&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos para explorar una mención editorial o reto diario para sus lectores?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'El Destape Deportes',
    category: 'Medio Deportivo Digital (Argentina / LatAm)',
    email: 'redaccion@eldestapeweb.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.eldestapeweb.com/contacto',
    subject: 'Pasatiempos diarios de fútbol gratuitos para lectores de El Destape Deportes',
    body: 'Hola equipo de El Destape Deportes,\n\nEl Destape Deportes informa cada día a millones de lectores en Argentina sobre fútbol local, selección y torneos internacionales. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Conexión de Clubes en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/club_connect.html?utm_source=el_destape_deportes&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_club_connect\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=el_destape_deportes&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría explorar una mención editorial o enlace diario para su audiencia deportiva?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Blu Radio Deportes (Colombia)',
    category: 'Radio y Medio Deportivo (Colombia / LatAm)',
    email: 'contacto@bluradio.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.bluradio.com/contacto',
    subject: 'Retos diarios de memoria futbolera para la audiencia de Blu Radio Deportes',
    body: 'Hola equipo de Blu Radio Deportes,\n\nBlu Radio Deportes es un referente informativo del fútbol en Colombia, siguiendo de cerca la Liga BetPlay, la Selección y Europa. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo nuestro Hub de la Selección de Colombia — con retos diarios como Pasaporte FC junto a 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/selecciones/colombia/?utm_source=blu_radio_deportes_colombia&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=hero\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=blu_radio_deportes_colombia&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les encajaría probar una mención o enlace de reto diario en su cobertura digital?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'ReVolver Podcasts (Fútbol Hoy)',
    category: 'Red de Podcasts de Fútbol (Colombia / LatAm)',
    email: 'revolverpodcasts@gmail.com',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/reVolverPod',
    subject: 'Sección interactiva diaria de fútbol para los podcasts deportivos de ReVolver',
    body: 'Hola equipo de ReVolver Podcasts,\n\nReVolver Podcasts impulsa programas deportivos como Fútbol Hoy con gran alcance en Colombia, Latinoamérica y audiencia hispana. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Compañeros — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/teammates.html?utm_source=revolver_podcasts_futbol_hoy&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_teammates\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=revolver_podcasts_futbol_hoy&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar una dinámica breve de reto diario en un próximo episodio deportivo?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Diario Depor (Perú)',
    category: 'Medio Deportivo Digital (Perú / LatAm)',
    email: 'depor@depor.pe',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/deportuit_peru',
    subject: '12 juegos diarios de Copa Libertadores y fútbol listos para enlazar en Diario Depor',
    body: 'Hola equipo de Diario Depor,\n\nDiario Depor es el medio deportivo digital líder en Perú, con una audiencia muy activa en fútbol peruano, sudamericano y europeo. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo nuestro Hub de la Copa Libertadores con retos diarios como Once Inicial en sus artículos, newsletter o redes sin carga técnica — junto a 10 Hubs de Liga, 3 Hubs de Premios, 40 Hubs de Club, 16 Hubs de Selección, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/ligas/copa-libertadores/?utm_source=diario_depor_peru&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=diario_depor_peru&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos para explorar una mención editorial o enlace diario en Depor?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Diario Líbero (Perú)',
    category: 'Medio Deportivo Digital (Perú / LatAm)',
    email: 'infolibero@glr.pe',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://libero.pe/contacto',
    subject: 'Pasatiempos diarios de Copa Libertadores y fútbol para lectores de Diario Líbero',
    body: 'Hola equipo de Diario Líbero,\n\nDiario Líbero acompaña cada día a los hinchas en Perú con actualidad de la Liga 1, Copa Libertadores y fútbol internacional. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo nuestro Hub de la Copa Libertadores con retos diarios como Destino de Fichaje en sus artículos, newsletter o redes sin carga técnica — junto a 10 Hubs de Liga, 3 Hubs de Premios, 40 Hubs de Club, 16 Hubs de Selección, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/ligas/copa-libertadores/?utm_source=diario_libero_peru&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=league_hub\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=diario_libero_peru&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría incluir un enlace diario de Playmaker en su cobertura digital o redes?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'RPP Deportes (Perú)',
    category: 'Radio y Portal de Fútbol (Perú / LatAm)',
    email: 'prensa@gruporpp.com.pe',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/RPPDeportes',
    subject: 'Retos diarios de fútbol gratuitos para la comunidad de RPP Deportes',
    body: 'Hola equipo de RPP Deportes,\n\nRPP Deportes es una de las plataformas informativas más confiables de Perú para seguir la Selección y el fútbol internacional. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Conexión de Clubes en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/club_connect.html?utm_source=rpp_deportes_peru&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_club_connect\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=rpp_deportes_peru&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían espacio para explorar una mención editorial o enlace diario para sus lectores?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Ladra el Fútbol (Perú)',
    category: 'Podcast de Fútbol (Perú / LatAm)',
    email: 'luis.pineda@ladraeldeporte.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl: 'https://podcasts.apple.com/pe/podcast/ladra-el-futbol/id1591478607',
    subject: 'Reto diario de fútbol para la comunidad de Ladra el Fútbol en Perú',
    body: 'Hola equipo de Ladra el Fútbol,\n\nLadra el Fútbol mantiene una comunidad muy activa de hinchas y analistas del fútbol en Perú y Latinoamérica. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Compañeros — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/teammates.html?utm_source=ladra_el_futbol_peru&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_teammates\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=ladra_el_futbol_peru&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría lanzar un reto diario de Playmaker con su comunidad de oyentes?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Los Tenores de ADN (Chile)',
    category: 'Podcast de Fútbol (Chile / LatAm) [Parent Group: PRISA Media]',
    email: 'bliberona@prisamedia.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl: 'https://podcasts.apple.com/cl/podcast/los-tenores-de-adn/id1587747037',
    subject: 'Sección breve de trivia diaria de fútbol para Los Tenores de ADN en Chile',
    body: 'Hola equipo de Los Tenores de ADN,\n\nLos Tenores de ADN es una cita diaria imprescindible para los hinchas del fútbol chileno y sudamericano. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Pasaporte FC — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/passport_fc.html?utm_source=los_tenores_de_adn_chile&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_passport_fc\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=los_tenores_de_adn_chile&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría probar una sección corta de reto diario con su comunidad de oyentes en Chile?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Cooperativa Deportes (Chile)',
    category: 'Podcast de Fútbol (Chile / LatAm)',
    email: 'podcast@cooperativa.cl',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl: 'https://podcasts.apple.com/cl/podcast/cooperativa-deportes/id1496945003',
    subject:
      'Retos diarios de historia futbolera para la audiencia de Cooperativa Deportes (Chile)',
    body: 'Hola equipo de Cooperativa Deportes,\n\nCooperativa Deportes acompaña cada día a los hinchas del fútbol chileno con análisis y actualidad en directo. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Cadena de Jugadores — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos, Clasificación Global Diaria y Semanal, Referencias Diarias de la Comunidad y Archivo de 7 Días:\nhttps://playmaker.best/es/games/player_chain.html?utm_source=cooperativa_deportes_chile&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_player_chain\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=cooperativa_deportes_chile&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría compartir un reto diario de Playmaker con su comunidad de oyentes en Chile?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'FanDeJuegos (Juegos de Fútbol)',
    category: 'Directorio de Juegos de Fútbol y Trivia',
    email: 'viasitesl@gmail.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.fandejuegos.com/juegos/futbol',
    subject: 'Retos diarios gratuitos de trivia de fútbol para FanDeJuegos',
    body: 'Hola equipo de FanDeJuegos,\n\nFanDeJuegos reúne a miles de jugadores hispanohablantes que disfrutan cada día con su catálogo de juegos de fútbol online. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Máximos Goleadores en su catálogo de fútbol sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal y Archivo de 7 Días:\nhttps://playmaker.best/es/games/top_scorers.html?utm_source=fandejuegos_juegos_de_futbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_top_scorers\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=fandejuegos_juegos_de_futbol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría añadir Playmaker a su directorio de juegos de fútbol y retos diarios?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'ProdeMaster (Argentina / LatAm)',
    category: 'Comunidad Fantasy y Prode (Argentina / LatAm)',
    email: 'hola@prodemaster.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.prodemaster.com/page/terminos-uso/',
    subject: 'Reto diario entre fechas para la comunidad de ProdeMaster',
    body: 'Hola equipo de ProdeMaster,\n\nProdeMaster impulsa una de las comunidades de prode y torneos de pronósticos futboleros más activas de Argentina y Latinoamérica. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Once Inicial en su newsletter o redes entre fechas sin carga técnica — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal y Archivo de 7 Días:\nhttps://playmaker.best/es/games/linem_up.html?utm_source=prodemaster_argentina_latam&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_linem_up\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=prodemaster_argentina_latam&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Podríamos explorar un enlace diario o reto amistoso para su comunidad entre jornadas?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Gran DT (Clarín Argentina)',
    category: 'Plataforma Fantasy (Argentina / LatAm)',
    email: 'contactenos@clarin.com',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://www.clarin.com/preguntas-frecuentes',
    subject: 'Retos diarios de fútbol entre fechas para los técnicos de Gran DT',
    body: 'Hola equipo de Gran DT y Clarín Deportes,\n\nGran DT es el juego fantasy de fútbol más emblemático de Argentina, con miles de técnicos pendientes de cada fecha. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Más o Menos en sus notas, newsletter o redes entre fechas sin carga técnica — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal y Archivo de 7 Días:\nhttps://playmaker.best/es/games/more_or_less.html?utm_source=gran_dt_clarin_argentina&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_more_or_less\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=gran_dt_clarin_argentina&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Tendrían unos minutos para explorar una mención editorial o reto diario para la comunidad de Gran DT?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Fantasy Fútbol Cuba (FFC)',
    category: 'Comunidad y Podcast Fantasy (LatAm)',
    email: 'futbolfantasycuba@gmail.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl: 'https://podcasts.apple.com/mx/podcast/fantasy-futbol-cuba-ffc/id1587530491',
    subject: 'Reto diario "Supera mi puntuación" para la comunidad de Fantasy Fútbol Cuba',
    body: 'Hola equipo de Fantasy Fútbol Cuba,\n\nFantasy Fútbol Cuba reúne a una comunidad muy apasionada de managers fantasy en Latinoamérica semana tras semana. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con sus oyentes o competir en directo con Pasar y Jugar (2 jugadores) en Cadena de Jugadores — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal y Archivo de 7 Días:\nhttps://playmaker.best/es/games/player_chain.html?utm_source=fantasy_futbol_cuba_ffc&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_player_chain\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=fantasy_futbol_cuba_ffc&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría compartir un reto diario de Playmaker en un próximo episodio o grupo de managers?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Kodro Magazine',
    category: 'Revista y Newsletter de Fútbol (España)',
    email: 'info@kodromagazine.com',
    fallbackChannel: 'Web Editorial',
    fallbackUrl: 'https://www.kodromagazine.com/aviso-legal/',
    subject:
      'Arcade gratuito de historia y trivia diaria de fútbol para lectores de Kodro Magazine',
    body: 'Hola equipo de Kodro Magazine,\n\nKodro Magazine reúne a lectores que disfrutan de la historia, la cultura y las grandes trayectorias del fútbol internacional. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Conexión de Clubes en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal y Archivo de 7 Días:\nhttps://playmaker.best/es/games/club_connect.html?utm_source=kodro_magazine&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_club_connect\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=kodro_magazine&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les interesaría incluir un enlace diario a Playmaker en su próxima newsletter o selección editorial?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    company: 'Fútbol Retro',
    category: 'Historia y Newsletter de Fútbol (España)',
    email: 'info@futbolretro.es',
    fallbackChannel: 'Web Contacto',
    fallbackUrl: 'https://futbolretro.es/contacto/',
    subject: 'Reto diario de historia del fútbol para la comunidad de Fútbol Retro',
    body: 'Hola equipo de Fútbol Retro,\n\nFútbol Retro mantiene viva la memoria de las grandes camisetas, clubes y leyendas del fútbol clásico. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPueden enlazar hoy mismo Once Inicial en sus artículos, newsletter o redes sin carga técnica — con 40 Hubs de Club, 16 Hubs de Selección, 10 Hubs de Liga, 3 Hubs de Premios, Rareza de Elección en Vivo, Ligas Privadas de Amigos (?league=CODE), Clasificación Global Diaria y Semanal y Archivo de 7 Días:\nhttps://playmaker.best/es/games/linem_up.html?utm_source=futbol_retro&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_linem_up\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=futbol_retro&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría compartir un reto diario de Playmaker con la comunidad de Fútbol Retro?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'La Media Inglesa',
    category: 'Podcast y Media de Fútbol (España)',
    email: 'info@lamediainglesa.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl: 'https://podcasts.apple.com/es/podcast/la-media-inglesa/id1743462562',
    subject: 'Reto diario "Supera mi puntuación" para la comunidad de La Media Inglesa',
    body: 'Hola equipo de La Media Inglesa,\n\nLa Media Inglesa es la referencia en español para todo el fútbol inglés, sus curiosidades históricas y su comunidad de podcast y vídeo. Creamos Playmaker, un arcade gratuito de retos diarios de fútbol con datos verificados de Transfermarkt actualizados a junio de 2026 que se renueva cada día a las 00:00 UTC sin registro.\n\nPara un segmento rápido de "Supera mi puntuación", pueden compartir un enlace de Reto Abierto con su audiencia o competir en directo con Pasar y Jugar (2 jugadores) en Compañeros — con Ligas Privadas de Amigos (?league=CODE), Rareza de Elección en Vivo, Vitrina de Trofeos (18 Insignias), Clasificación Global Diaria y Semanal y Archivo de 7 Días:\nhttps://playmaker.best/es/games/teammates.html?utm_source=la_media_inglesa&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_teammates\n\nLogos, capturas y recursos listos en nuestro kit de prensa: https://playmaker.best/es/marketing.html?utm_source=la_media_inglesa&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=press_kit\n\n¿Les gustaría lanzar un reto diario de Playmaker con la comunidad de oyentes de La Media Inglesa?\n\nUn saludo cordial,\n\nPlaymaker Team\n\nRecibes este correo B2B en una dirección profesional pública por interés legítimo (RGPD art. 6.1.f); solo conservamos tus datos de contacto profesional para colaboraciones editoriales y atendemos cualquier solicitud de baja o supresión de inmediato.\nSi prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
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
    body: 'Hi FotMob Partnerships Team,\n\nFotMob provides the cleanest match stats experience in world football, and we know sports apps always look for compelling mid-week hooks between major fixtures. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Top Scorers — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/top_scorers.html?utm_source=fotmob&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_top_scorers\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call. Press kit & brand assets: https://playmaker.best/marketing.html?utm_source=fotmob&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould someone on your partnerships or editorial team be open to a quick 10-minute chat?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Football365 (Planet Sport)',
    category: 'Digital Football Media (UK) [Parent Group: Planet Sport Group]',
    email: 'theeditor@football365.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.football365.com/contact-us',
    subject: 'Ready-to-Link Daily Football Puzzles for Football365 & Mailbox Readers',
    body: 'Hi Football365 Editorial Team,\n\nFootball365 has long been home to the sharpest debate and opinion in football journalism. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to This & That — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/this_and_that.html?utm_source=football365_planet_sport&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_this_and_that\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call. Press kit & brand assets: https://playmaker.best/marketing.html?utm_source=football365_planet_sport&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you have 5 minutes to discuss featuring a daily editorial link?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'This Is Anfield',
    category: 'Club Fan Media (Liverpool FC)',
    email: 'thisisanfield@thisisanfield.com',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/thisisanfield',
    subject: 'Daily "Beat My Score" Football Challenges for This Is Anfield Readers',
    body: 'Hi This Is Anfield Team,\n\nThis Is Anfield is the premier independent community for Liverpool supporters worldwide. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nYour supporters can jump straight into our dedicated Liverpool FC Club Hub (part of 40 Club Hubs and 16 Nation Hubs), spin up Private Friend Leagues (?league=CODE), compare Live Pick Rarity and 18 Milestone Badges on the Trophy Shelf, and play Teammates alongside the Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and 7-Day Archive:\nhttps://playmaker.best/clubs/liverpool/?utm_source=this_is_anfield&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=hero\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=this_is_anfield&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring a daily challenge link in an upcoming newsletter or podcast episode?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Sofascore',
    category: 'Live Scores & Ratings (Global)',
    email: 'partnerships@sofascore.com',
    fallbackChannel: 'Corporate Contact Form',
    fallbackUrl: 'https://corporate.sofascore.com/contact',
    subject: 'Daily Football Challenges Ready to Link for Sofascore (Non-Matchday Engagement)',
    body: 'Hi Sofascore Partnerships Team,\n\nSofascore is the global leader in player ratings and statistical depth. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to More or Less — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/more_or_less.html?utm_source=sofascore&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_more_or_less\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call. Press kit & brand assets: https://playmaker.best/marketing.html?utm_source=sofascore&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould someone on your editorial or partnerships team be open to a quick 10-minute chat?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: '365Scores',
    category: 'Live Scores & Alerts',
    email: 'Partners@365scores.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.365scores.com/about-us',
    subject: 'Daily Football Puzzles Ready to Link for 365Scores Fans',
    body: 'Hi 365Scores Partnerships Team,\n\n365Scores commands one of the most engaged sports notification audiences in the world. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Player Chain — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/player_chain.html?utm_source=365scores&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_player_chain\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call. Press kit & brand assets: https://playmaker.best/marketing.html?utm_source=365scores&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nCould we schedule a brief introductory call with your editorial or partnerships team?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Livesport / Flashscore',
    category: 'Live Scores & Media',
    email: 'info@livesport.eu',
    fallbackChannel: 'Sales Portal',
    fallbackUrl: 'https://www.livesport.eu/sales',
    subject: 'Editorial Links: 12 Daily Football Trivia Puzzles for Flashscore News',
    body: 'Hi Livesport Team,\n\nAs the network powering Flashscore across global markets, you deliver real-time match data and news to millions of fans. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Club Connect — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/club_connect.html?utm_source=livesport_flashscore&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_club_connect\n\nIf your team later wants to explore a custom co-branded integration, we scope dedicated opt-in pilots only after an initial call. Press kit & brand assets: https://playmaker.best/marketing.html?utm_source=livesport_flashscore&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to connecting us with the relevant person on your editorial or business development team?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Football Ramble',
    category: 'Football Podcast',
    email: 'show@stak.london',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/FootballRamble',
    subject: '2-Minute Listener Quiz Segment Idea for Football Ramble ("Beat the Hosts")',
    body: 'Hi Football Ramble Team,\n\nFootball Ramble\'s blend of sharp humour and deep football nostalgia makes every episode a highlight of the week. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on Teammates — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/teammates.html?utm_source=football_ramble&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_teammates\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=football_ramble&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to testing a quick daily puzzle segment on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Arseblog (Arsecast)',
    category: 'Football Podcast',
    email: 'arseblog@arseblog.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/arseblog',
    subject: '2-Minute Listener Quiz Segment Idea for Arseblog (Arsecast) ("Beat the Hosts")',
    body: 'Hi Arseblog Team,\n\nArseblog and the Arsecast have set the gold standard for independent club journalism and supporter podcasts. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nYour supporters can jump straight into our dedicated Arsenal Club Hub (part of 40 Club Hubs and 16 Nation Hubs), spin up Private Friend Leagues (?league=CODE), compare Live Pick Rarity and 18 Milestone Badges on the Trophy Shelf, and play Teammates alongside the Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and 7-Day Archive:\nhttps://playmaker.best/clubs/arsenal/?utm_source=arseblog_arsecast&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=hero\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=arseblog_arsecast&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to testing a quick daily puzzle segment on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Anfield Wrap',
    category: 'Football Podcast',
    email: 'john@theanfieldwrap.com',
    fallbackChannel: 'Web Form',
    fallbackUrl: 'https://www.theanfieldwrap.com/contact/',
    subject: '2-Minute Listener Quiz Segment Idea for The Anfield Wrap ("Beat the Hosts")',
    body: 'Hi Anfield Wrap Team,\n\nThe Anfield Wrap brings unmatched passion and daily football conversation to Liverpool supporters around the world. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nYour supporters can jump straight into our dedicated Liverpool FC Club Hub (part of 40 Club Hubs and 16 Nation Hubs), spin up Private Friend Leagues (?league=CODE), compare Live Pick Rarity and 18 Milestone Badges on the Trophy Shelf, and play Teammates alongside the Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and 7-Day Archive:\nhttps://playmaker.best/clubs/liverpool/?utm_source=the_anfield_wrap&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=hero\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=the_anfield_wrap&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to testing a quick daily puzzle segment on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Rest Is Football',
    category: 'Football Podcast',
    email: 'info@goalhanger.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/RestIsFootball',
    subject: '2-Minute Listener Quiz Segment Idea for The Rest Is Football ("Beat the Hosts")',
    body: 'Hi Rest Is Football Production Team,\n\nThe Rest Is Football has quickly become essential listening for fans who love stories from inside the game. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on Teammates — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/teammates.html?utm_source=the_rest_is_football&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_teammates\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=the_rest_is_football&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to testing a quick daily puzzle segment on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Guardian Football Weekly',
    category: 'Football Podcast',
    email: 'football.weekly@theguardian.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/guardian_sport',
    subject: '2-Minute Listener Quiz Segment Idea for Guardian Football Weekly ("Beat the Hosts")',
    body: 'Hi Football Weekly Team,\n\nGuardian Football Weekly is a staple for listeners who enjoy smart analysis mixed with quick-fire football trivia. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on Teammates — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/teammates.html?utm_source=guardian_football_weekly&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_teammates\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=guardian_football_weekly&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to testing a quick daily puzzle segment on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Men in Blazers',
    category: 'Football Podcast',
    email: 'info@meninblazers.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/MenInBlazers',
    subject: '2-Minute Listener Quiz Segment Idea for Men in Blazers ("Beat the Hosts")',
    body: 'Hi Men in Blazers Team,\n\nMen in Blazers has built one of the most loyal and playful football communities in North America and beyond. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment celebrating World Cup history and current seasons, share our World Cup hub — featuring daily challenges like Teammates with Open Challenge links, 2-Player Pass & Play, Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/leagues/world-cup/?utm_source=men_in_blazers&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=world_cup_hub\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=men_in_blazers&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to testing a quick daily puzzle segment on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Tifo Football',
    category: 'YouTube / Video Creator',
    email: 'business@theathletic.com',
    fallbackChannel: 'YouTube / Twitter',
    fallbackUrl: 'https://www.youtube.com/@Tifo',
    subject: '"Beat My Score" Daily Football Challenge Links for Tifo Football',
    body: 'Hi Tifo Football Team,\n\nTifo\'s tactical breakdowns and transfer histories attract fans who genuinely love testing their football knowledge. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on Player Chain — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/player_chain.html?utm_source=tifo_football&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_player_chain\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=tifo_football&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to feature a daily challenge link in an upcoming video, thread, or newsletter issue?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'FourFourTwo (YouTube & Editorial)',
    category: 'YouTube / Video Creator',
    email: 'editorial@fourfourtwo.com',
    fallbackChannel: 'YouTube / Twitter',
    fallbackUrl: 'https://www.youtube.com/@FourFourTwo',
    subject: '"Beat My Score" Daily Football Challenge Links for FourFourTwo (YouTube & Editorial)',
    body: 'Hi FourFourTwo Team,\n\nFourFourTwo has always been famous for iconic football quizzes, lists, and YouTube debates that keep fans commenting. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share our 3 Award Hubs (Ballon d\'Or, Champions League Winners, and World Cup Winners) alongside daily challenges like Player Chain — backed by 10 League Hubs, 2-Player Pass & Play, Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/awards/?utm_source=fourfourtwo_youtube_editorial&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=awards_hub\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=fourfourtwo_youtube_editorial&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to feature a daily challenge link in an upcoming video, thread, or newsletter issue?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Copa90',
    category: 'YouTube / Video Creator',
    email: 'hello@copa90.com',
    fallbackChannel: 'YouTube / Twitter',
    fallbackUrl: 'https://www.youtube.com/@COPA90',
    subject: '"Beat My Score" Daily Football Challenge Links for Copa90',
    body: 'Hi Copa90 Team,\n\nCopa90\'s storytelling around global football culture resonates with supporters who live and breathe the history of the sport. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on Player Chain — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/player_chain.html?utm_source=copa90&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_player_chain\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=copa90&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to feature a daily challenge link in an upcoming video, thread, or newsletter issue?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Grace on Football (Substack)',
    category: 'Substack / Newsletter Creator',
    email: 'graceonfootball@gmail.com',
    fallbackChannel: 'Substack',
    fallbackUrl: 'https://www.graceonfootball.com/about',
    subject: '"Beat My Score" Daily Football Challenge Links for Grace on Football (Substack)',
    body: 'Hi Grace,\n\nYour analytical writing on Grace on Football consistently sparks thoughtful discussion among data-minded readers. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on Player Chain — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/player_chain.html?utm_source=grace_on_football_substack&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_player_chain\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=grace_on_football_substack&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to feature a daily challenge link in an upcoming video, thread, or newsletter issue?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Sweeper',
    category: 'Substack / Podcast Creator',
    email: 'hello@sweeperpod.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/SweeperPod',
    subject: '"Beat My Score" Daily Football Challenge Links for The Sweeper',
    body: 'Hi The Sweeper Team,\n\nThe Sweeper\'s coverage of world football stories and hidden gems is a favorite among hardcore global football fans. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on Player Chain — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/player_chain.html?utm_source=the_sweeper&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_player_chain\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=the_sweeper&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to feature a daily challenge link in an upcoming video, thread, or newsletter issue?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Blizzard',
    category: 'Newsletter / Culture Creator',
    email: 'info@theblizzard.co.uk',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://theblizzard.co.uk/contact/',
    subject: '"Beat My Score" Daily Football History Challenges for The Blizzard Readers',
    body: 'Hi The Blizzard Team,\n\nThe Blizzard sets the gold standard for long-form football culture, history, and storytelling. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share our 3 Award Hubs (Ballon d\'Or, Champions League Winners, and World Cup Winners) alongside daily challenges like Player Chain — backed by 10 League Hubs, 2-Player Pass & Play, Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf (18 Milestone Badges), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/awards/?utm_source=the_blizzard&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=awards_hub\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=the_blizzard&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to feature a daily football history challenge link in an upcoming newsletter or issue?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Fantasy Football Fix',
    category: 'Fantasy Premier League',
    email: 'info@fantasyfootballfix.com',
    fallbackChannel: 'Twitter DM',
    fallbackUrl: 'https://x.com/FantasyFootyFix',
    subject: 'Mid-Week FPL & Football Trivia Challenge Links for Fantasy Football Fix Managers',
    body: 'Hi Fantasy Football Fix Team,\n\nFantasy Football Fix is a go-to toolkit for FPL managers obsessed with form, transfers, and squad data. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Lin\'em Up — backed by the Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf (18 Milestone Badges), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and 7-Day Archive:\nhttps://playmaker.best/games/linem_up.html?utm_source=fantasy_football_fix&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_linem_up\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=fantasy_football_fix&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nCould we explore featuring a daily challenge link for your fantasy community between gameweeks?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'LiveFPL',
    category: 'Fantasy Premier League',
    email: 'ragabolly@livefpl.net',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/LiveFPLnet',
    subject: 'Mid-Week FPL & Football Trivia Challenge Links for LiveFPL Managers',
    body: 'Hi LiveFPL Team,\n\nEvery serious FPL manager refreshes LiveFPL all weekend—and looks for something just as addictive between gameweeks. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Lin\'em Up — backed by the Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf (18 Milestone Badges), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and 7-Day Archive:\nhttps://playmaker.best/games/linem_up.html?utm_source=livefpl&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_linem_up\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=livefpl&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nCould we explore featuring a daily challenge link for your fantasy community between gameweeks?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'AllAboutFPL',
    category: 'Fantasy Premier League',
    email: 'allaboutfpl@gmail.com',
    fallbackChannel: 'Web Form',
    fallbackUrl: 'https://allaboutfpl.com/contact-us-allaboutfpl/',
    subject: 'Mid-Week FPL & Football Trivia Challenge Links for AllAboutFPL Managers',
    body: 'Hi AllAboutFPL Team,\n\nAllAboutFPL\'s weekly guides, blogs, and captaincy polls keep thousands of FPL managers engaged every gameweek. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Lin\'em Up — backed by the Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf (18 Milestone Badges), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and 7-Day Archive:\nhttps://playmaker.best/games/linem_up.html?utm_source=allaboutfpl&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_linem_up\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=allaboutfpl&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nCould we explore featuring a daily challenge link for your fantasy community between gameweeks?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Mashable Games',
    category: 'Daily Trivia & Wordle Blog',
    email: 'tips@mashable.com',
    fallbackChannel: 'X DM',
    fallbackUrl: 'https://x.com/mashable',
    subject:
      'Listing Idea for Mashable Games: Free Daily Football Wordle & Trivia Arcade (12 Modes)',
    body: 'Hi Mashable Games Editorial Team,\n\nMashable\'s daily coverage of Wordle and browser puzzle games is one of the first places readers look for fresh daily challenges. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Top Transfers — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/top_transfers.html?utm_source=mashable_games&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_top_transfers\n\nLogos, gameplay screenshots, and boilerplate copy are ready in our press kit: https://playmaker.best/marketing.html?utm_source=mashable_games&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you consider including Playmaker in your next daily games or sports trivia roundup?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Puzzmo',
    category: 'Daily Games & Puzzle Platform',
    email: 'partner@puzzmo.com',
    fallbackChannel: 'Web Press',
    fallbackUrl: 'https://www.puzzmo.com/press',
    subject: "Daily Football Puzzle Arcade to Feature Alongside Puzzmo's Daily Games",
    body: 'Hi Puzzmo Partnerships Team,\n\nPuzzmo has built one of the most thoughtful daily puzzle communities on the web. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Player Chain — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/player_chain.html?utm_source=puzzmo&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_player_chain\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=puzzmo&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring Playmaker in a community roundup or daily games spotlight?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'WordFinder (YourDictionary)',
    category: 'Daily Trivia & Wordle Blog',
    email: 'wordfinder@yourdictionary.com',
    fallbackChannel: 'Web About',
    fallbackUrl: 'https://wordfinder.yourdictionary.com/about/',
    subject: "Free Daily Football Trivia Games for WordFinder's Wordle & Daily Puzzle Readers",
    body: 'Hi WordFinder Editorial Team,\n\nWordFinder is a daily stop for Wordle and puzzle fans looking for their next daily brain-teaser. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Passport FC — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/passport_fc.html?utm_source=wordfinder_yourdictionary&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_passport_fc\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=wordfinder_yourdictionary&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you consider including Playmaker in your daily puzzle and Wordle-alternative roundups?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'AFTV (Arsenal Fan TV)',
    category: 'YouTube / Video Creator',
    email: 'content@aftv.co.uk',
    fallbackChannel: 'YouTube',
    fallbackUrl: 'https://www.youtube.com/@AFTVmedia',
    subject: 'Daily "Beat My Score" Arsenal & Football Trivia Challenges for AFTV',
    body: 'Hi AFTV Team,\n\nAFTV drives some of the biggest daily football debates and matchday reactions on YouTube. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nYour fans can jump straight into our dedicated Arsenal Club Hub (part of 40 Club Hubs and 16 Nation Hubs), launch Private Friend Leagues (?league=CODE), compare Live Pick Rarity and 18 Milestone Badges on the Trophy Shelf, and play Teammates alongside the Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and 7-Day Archive:\nhttps://playmaker.best/clubs/arsenal/?utm_source=aftv_arsenal_fan_tv&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=hero\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=aftv_arsenal_fan_tv&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring a quick daily challenge segment in an upcoming livestream, Short, or podcast?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'FPL Harry (Fantasy Football Scout)',
    category: 'Fantasy Premier League / YouTube Creator',
    email: 'chris@fantasyfootballscout.co.uk',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl: 'https://podcasts.apple.com/gb/podcast/fpl-harry/id1663960950',
    subject: 'Mid-Week FPL & Premier League Trivia Challenge Links for FPL Harry',
    body: 'Hi Chris and FPL Harry Team,\n\nFPL Harry is one of the go-to YouTube and podcast destinations for Fantasy Premier League managers every gameweek. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, you can share a direct daily link to Lin\'em Up between deadlines — complete with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf (18 Milestone Badges), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/linem_up.html?utm_source=fpl_harry_fantasy_football_scout&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_linem_up\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=fpl_harry_fantasy_football_scout&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to test a daily challenge link with your FPL audience ahead of the next gameweek?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'All In Football FPL Show',
    category: 'Fantasy Premier League',
    email: 'allinfootballpod@gmail.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl: 'https://podcasts.apple.com/gb/podcast/all-in-football-fpl-show/id1580466959',
    subject: 'Mid-Week FPL Trivia Challenge Links for All In Football FPL Show',
    body: 'Hi All In Football FPL Show Team,\n\nAll In Football FPL Show keeps Fantasy Premier League managers sharp every week with tactical picks and differentials. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, you can share a direct daily link to More or Less in your show notes or community — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf (18 Milestone Badges), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/more_or_less.html?utm_source=all_in_football_fpl_show&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_more_or_less\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=all_in_football_fpl_show&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring a quick mid-week trivia challenge on an upcoming episode?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Poki',
    category: 'Daily Game & Browser Directory',
    email: 'hello@poki.com',
    fallbackChannel: 'Web Platform',
    fallbackUrl: 'https://poki.com/en/c/contact',
    subject: '12 Daily Football Trivia Games for Poki Sports & Puzzle Players',
    body: 'Hi Poki Team,\n\nPoki connects millions of browser gamers every day with fast, zero-friction games. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to More or Less — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/more_or_less.html?utm_source=poki&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_more_or_less\n\nLogos, gameplay screenshots, and boilerplate copy are ready in our press kit: https://playmaker.best/marketing.html?utm_source=poki&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to listing or featuring Playmaker in your daily games directory or upcoming roundup?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'FML FPL (Fantasy Premier League Podcast)',
    category: 'Fantasy Premier League',
    email: 'fmlfpl@gmail.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl:
      'https://podcasts.apple.com/gb/podcast/fml-fpl-fantasy-premier-league-podcast/id1024068765',
    subject: 'Daily "Beat My Score" Football Trivia Links for FML FPL Listeners',
    body: 'Hi FML FPL Team,\n\nFML FPL has built one of the most loyal, engaged Fantasy Premier League podcast communities in the world. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your listeners can jump into Lin\'em Up between gameweeks — complete with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf (18 Milestone Badges), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/linem_up.html?utm_source=fml_fpl_fantasy_premier_league_podcast&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_linem_up\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=fml_fpl_fantasy_premier_league_podcast&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to sharing a daily challenge link with your Discord or podcast community?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'TriviaQuestions4U',
    category: 'Daily Trivia Directory',
    email: 'info@triviaquestions4u.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://triviaquestions4u.com/contact-us/',
    subject: 'Free Daily Football Trivia Arcade to Feature on TriviaQuestions4U',
    body: 'Hi TriviaQuestions4U Team,\n\nTriviaQuestions4U is a great hub for quiz fans looking for fresh sports and trivia challenges. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Top Scorers — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/top_scorers.html?utm_source=triviaquestions4u&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_top_scorers\n\nLogos, gameplay screenshots, and boilerplate copy are ready in our press kit: https://playmaker.best/marketing.html?utm_source=triviaquestions4u&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to listing or featuring Playmaker in your daily games directory or upcoming roundup?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'SpeedQuizzing',
    category: 'Trivia & Quiz Platform',
    email: 'info@speedquizzing.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.speedquizzing.com/contact/',
    subject: 'Daily Football Trivia Links for SpeedQuizzing Hosts & Sports Quiz Fans',
    body: 'Hi SpeedQuizzing Team,\n\nSpeedQuizzing brings fast-paced live trivia energy to sports fans and quiz nights across the UK. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Anyone But — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/anyone_but.html?utm_source=speedquizzing&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_anyone_but\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=speedquizzing&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to listing or featuring Playmaker in your daily games directory or upcoming roundup?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Backheeled Show (US / MLS)',
    category: 'US Soccer Podcast (US / MLS)',
    email: 'josephclowery@gmail.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl:
      'https://podcasts.apple.com/us/podcast/the-backheeled-show-mls-usmnt-usl-and-more-soccer-coverage/id1652972322',
    subject: 'Daily Soccer Trivia Challenges for The Backheeled Show (MLS & USMNT)',
    body: 'Hi Joseph and The Backheeled Show Team,\n\nThe Backheeled Show delivers sharp, independent MLS, USMNT, and North American soccer analysis every week. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with listeners or go head-to-head on air with 2-Player Pass & Play on Player Chain — backed by 40 Club Hubs, 16 Nation Hubs, Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, and a 7-Day Archive:\nhttps://playmaker.best/games/player_chain.html?utm_source=the_backheeled_show_us_mls&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_player_chain\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=the_backheeled_show_us_mls&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring a daily soccer challenge link in an upcoming episode or newsletter?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Stateside Soccer Show (US / MLS)',
    category: 'US Soccer Podcast (US / MLS)',
    email: 'statesideshow@gmail.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl:
      'https://podcasts.apple.com/us/podcast/the-stateside-soccer-show-mls-usmnt-uswnt-nwsl-and-usl-talk/id1550836144',
    subject:
      'Daily Football Trivia & International Soccer Challenges for The Stateside Soccer Show',
    body: 'Hi The Stateside Soccer Show Team,\n\nThe Stateside Soccer Show brings dedicated coverage of MLS, USMNT, USWNT, and North American soccer fans. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, you can share a daily link to This & That in your show notes or community — with 40 Club Hubs, 16 Nation Hubs, Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf (18 Milestone Badges), Global Daily & Weekly Leaderboard, and a 7-Day Archive:\nhttps://playmaker.best/games/this_and_that.html?utm_source=the_stateside_soccer_show_us_mls&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_this_and_that\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=the_stateside_soccer_show_us_mls&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to share a daily challenge link with your listeners ahead of upcoming fixtures?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'World Football Index',
    category: 'Digital Football Media & Podcast (Global)',
    email: 'contact@worldfootballindex.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://worldfootballindex.com/contact/',
    subject: 'Ready-to-Link Daily Football Trivia Challenges for World Football Index',
    body: 'Hi World Football Index Team,\n\nWorld Football Index covers global football leagues, tactics, and stories with an audience that loves deep football knowledge. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your editors and podcasters can link directly to our UEFA Europa League Hub — featuring daily challenges like Top Scorers alongside 10 League Hubs, 3 Award Hubs, 40 Club Hubs, 16 Nation Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/leagues/europa-league/?utm_source=world_football_index&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=league_hub\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=world_football_index&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring a daily challenge link in an upcoming article or podcast episode?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'SPORF',
    category: 'TikTok & YouTube Shorts Creator',
    email: 'contact@shoutloud.com',
    fallbackChannel: 'Web Contact / TikTok',
    fallbackUrl: 'https://www.sporf.com/contact/ | https://www.tiktok.com/@sporf',
    subject: 'Short-Form "Beat My Score" Football Trivia Hook for SPORF TikTok & Shorts',
    body: 'Hi SPORF Team,\n\nSPORF\'s viral football clips and debates across TikTok, Instagram Reels, and YouTube Shorts keep millions of fans commenting daily. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on More or Less — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/more_or_less.html?utm_source=sporf&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_more_or_less\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=sporf&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to test a quick daily challenge clip or pinned link with your audience?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'JOE.co.uk (FootballJOE)',
    category: 'TikTok & YouTube Shorts Creator',
    email: 'partnerships@joe.co.uk',
    fallbackChannel: 'Web Contact / TikTok',
    fallbackUrl: 'https://www.joe.co.uk/contact | https://www.tiktok.com/@footballjoe',
    subject: '2-Minute Daily Football Quiz Segment for FootballJOE Shorts & TikTok',
    body: 'Hi FootballJOE Partnerships Team,\n\nFootballJOE\'s quizzes and short-form video debates are some of the most shareable football content in the UK. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on Teammates — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/teammates.html?utm_source=joe_co_uk_footballjoe&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_teammates\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=joe_co_uk_footballjoe&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to test a quick daily challenge clip or pinned link with your audience?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    status: 'NEEDS_FALLBACK',
    company: 'Sidemen',
    category: 'TikTok & YouTube Shorts Creator',
    email: 'enquiries@sidemen-ent.com',
    fallbackChannel: 'YouTube / TikTok',
    fallbackUrl: 'https://www.youtube.com/@Sidemen | https://www.tiktok.com/@sidemen',
    subject: 'Fast "Beat My Score" Football Trivia Challenge for Sidemen Shorts & Reacts',
    body: 'Hi Sidemen Team,\n\nFrom charity matches to football trivia debates, your audience loves quick competitive football challenges. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on Anyone But — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/anyone_but.html?utm_source=sidemen&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_anyone_but\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=sidemen&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to test a quick daily challenge clip or pinned link with your audience?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'BenchWarmers',
    category: 'TikTok & YouTube Shorts Creator',
    email: 'advertising@fanatix.com',
    fallbackChannel: 'Web / Advertise',
    fallbackUrl: 'https://www.benchwarmers.ie/advertise-with-us/',
    subject: 'Daily Football Trivia Challenge Hook for BenchWarmers Social & Shorts',
    body: 'Hi BenchWarmers Team,\n\nBenchWarmers drives huge engagement with fast football clips, banter, and matchday debates. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on Teammates — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/teammates.html?utm_source=benchwarmers&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_teammates\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=benchwarmers&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to test a quick daily challenge clip or pinned link with your audience?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Fan Banter',
    category: 'TikTok & YouTube Shorts Creator',
    email: 'info@fanbanter.co.uk',
    fallbackChannel: 'Web / About',
    fallbackUrl: 'https://fanbanter.co.uk/about-us/',
    subject: 'Daily "Beat My Score" Football Trivia Links for Fan Banter Followers',
    body: 'Hi Fan Banter Team,\n\nFan Banter\'s UK football community thrives on viral clips, EFL/Premier League nostalgia, and daily fan debate. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on Transfer Destination — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/transfer_destination.html?utm_source=fan_banter&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_transfer_destination\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=fan_banter&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you like to test a quick daily challenge clip or pinned link with your audience?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'When Saturday Comes',
    category: 'Digital Football Media (UK)',
    email: 'editorial@wsc.co.uk',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.wsc.co.uk/contact/',
    subject: 'Daily Football History & Trivia Challenges for When Saturday Comes Readers',
    body: 'Hi When Saturday Comes Editorial Team,\n\nWhen Saturday Comes has set the benchmark for independent football writing and culture in the UK. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to This & That — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/this_and_that.html?utm_source=when_saturday_comes&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_this_and_that\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=when_saturday_comes&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to sharing a daily trivia link in your newsletter or matchday roundup?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Football Whispers',
    category: 'Digital Football Media (UK)',
    email: 'websites@north-star.network',
    fallbackChannel: 'Web About',
    fallbackUrl: 'https://footballwhispers.com/about-us/',
    subject: 'Daily Transfer & Career Football Trivia Ready to Link for Football Whispers',
    body: 'Hi Football Whispers Team,\n\nFootball Whispers attracts data-minded football fans who love transfer history and player stats. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share our UEFA Europa League Hub — featuring daily challenges like More or Less alongside 10 League Hubs, 3 Award Hubs, 40 Club Hubs, 16 Nation Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/leagues/europa-league/?utm_source=football_whispers&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=league_hub\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=football_whispers&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you have 5 minutes to explore linking a daily challenge alongside your transfer coverage?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'GOAL (Footballco)',
    category: 'Digital Football Media (Global)',
    email: 'sales@footballco.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.goal.com/en-us/contact',
    subject: '12 Daily Football Trivia Puzzles Ready to Link for GOAL Readers',
    body: 'Hi GOAL Partnerships Team,\n\nGOAL reaches one of the largest global football audiences, and daily trivia is a proven habit builder between matchdays. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Top Scorers — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/top_scorers.html?utm_source=goal_footballco&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_top_scorers\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=goal_footballco&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Get German Football News',
    category: 'Digital Football Media (Europe)',
    email: 'team@getgermanfootballnews.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.getfootballnewsgermany.com/contact-us/',
    subject: 'Daily Football Trivia Challenge Links for Get German Football News',
    body: 'Hi Get German Football News Team,\n\nYour daily Bundesliga coverage attracts deeply knowledgeable European football fans. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share our dedicated Germany Nation Hub — featuring daily challenges like Club Connect, 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/nations/germany/?utm_source=get_german_football_news&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=hero\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=get_german_football_news&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Football-Oranje',
    category: 'Digital Football Media (Europe)',
    email: 'footballoranje@hotmail.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.football-oranje.com/about/contact-us/',
    subject: 'Daily European Football Trivia Challenges for Football-Oranje Readers',
    body: 'Hi Football-Oranje Team,\n\nFootball-Oranje is the go-to English-language home for Eredivisie and Dutch football fans. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share our dedicated Netherlands Nation Hub — featuring daily challenges like Played With, 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/nations/netherlands/?utm_source=football_oranje&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=hero\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=football_oranje&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to sharing a daily challenge link with your readers between matchdays?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Soccer America',
    category: 'Digital Football Media (US)',
    email: 'info@socceramerica.com',
    fallbackChannel: 'Web / Advertise',
    fallbackUrl: 'https://www.socceramerica.com/advertise/',
    subject: 'Daily World Cup & Global Football Trivia Links for Soccer America',
    body: 'Hi Soccer America Team,\n\nSoccer America has been a trusted voice for US soccer readers and newsletters for decades. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Passport FC — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/passport_fc.html?utm_source=soccer_america&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_passport_fc\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=soccer_america&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'SoccerBible',
    category: 'Digital Football Media (Culture)',
    email: 'u2us@soccerbible.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.soccerbible.com/contact/',
    subject: 'Daily Football Culture & History Puzzles for SoccerBible Readers',
    body: 'Hi SoccerBible Team,\n\nSoccerBible celebrates football culture, iconic kits, and the unforgettable players behind the game. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Lin\'em Up — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/linem_up.html?utm_source=soccerbible&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_linem_up\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=soccerbible&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Football Transfer Tavern',
    category: 'Digital Football Media (UK)',
    email: 'advertising@snack-media.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.footballtransfertavern.com/contact/',
    subject: 'Daily Transfer Trivia Links for Football Transfer Tavern Readers',
    body: 'Hi Football Transfer Tavern Editorial Team,\n\nYour transfer news and club coverage draw fans who live for transfer history and club debates. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Top Transfers — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/top_transfers.html?utm_source=football_transfer_tavern&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_top_transfers\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=football_transfer_tavern&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould someone on your editorial or partnerships team be open to a brief chat about featuring a daily challenge link?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Football Writer (Substack)',
    category: 'Substack / Newsletter Creator',
    email: 'mpromptu@gmail.com',
    fallbackChannel: 'Substack',
    fallbackUrl: 'https://thefootballwriter.substack.com/about',
    subject: 'Daily Football Trivia Sign-Off Link for The Football Writer Substack',
    body: 'Hi Team at The Football Writer,\n\nYour Substack essays on football history and the modern game are a great fit for readers who enjoy daily football trivia. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment, share an Open Challenge link with your audience or go head-to-head on air with 2-Player Pass & Play on Player Chain — with Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/player_chain.html?utm_source=the_football_writer_substack&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_player_chain\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=the_football_writer_substack&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring a daily challenge link in an upcoming newsletter issue?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Front Office Sports',
    category: 'Sports Newsletter & Media',
    email: 'editors@frontofficesports.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://frontofficesports.com/contact-us/',
    subject: 'Daily Global Football Trivia Arcade for Front Office Sports Readers',
    body: 'Hi Front Office Sports Editorial Team,\n\nFront Office Sports reaches millions of sports-business and global football newsletter readers every morning. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to More or Less — backed by Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/more_or_less.html?utm_source=front_office_sports&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_more_or_less\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=front_office_sports&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring a daily challenge link in an upcoming newsletter issue?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The FPL Wire',
    category: 'Fantasy Premier League',
    email: 'hello@fplwire.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.fplwire.com/contact/',
    subject: 'Mid-Week FPL & Football Trivia Challenge Links for The FPL Wire',
    body: 'Hi The FPL Wire Team,\n\nThe FPL Wire is essential listening and reading for FPL managers who obsess over Premier League stats and lineups. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Lin\'em Up — backed by the Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf (18 Milestone Badges), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and 7-Day Archive:\nhttps://playmaker.best/games/linem_up.html?utm_source=the_fpl_wire&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_linem_up\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=the_fpl_wire&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring a daily challenge link in an upcoming newsletter issue?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'PlayFootball.Games',
    category: 'Football Trivia & Daily Football Game Directory',
    email: 'dan@playfootball.games',
    fallbackChannel: 'YouTube Channel',
    fallbackUrl: 'https://www.youtube.com/@PlayFootball_Games',
    subject: 'Listing & Cross-Link Idea: Playmaker (12 Daily Football Trivia Games)',
    body: 'Hi PlayFootball.Games Team,\n\nPlayFootball.Games has built one of the best daily football puzzle hubs on the web, from Missing 11 to daily grids. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Passport FC — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/passport_fc.html?utm_source=playfootball_games&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_passport_fc\n\nLogos, gameplay screenshots, and boilerplate copy are ready in our press kit: https://playmaker.best/marketing.html?utm_source=playfootball_games&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to including Playmaker in your daily football games directory or swapping a featured link?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'FootballTrivia.co.uk',
    category: 'Football Trivia & Daily Football Game Directory',
    email: 'info@footballtrivia.co.uk',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.footballtrivia.co.uk/contact/',
    subject: '12 Free Daily Football Trivia Games to Feature on FootballTrivia.co.uk',
    body: 'Hi FootballTrivia.co.uk Team,\n\nFootballTrivia.co.uk is a dedicated destination for fans who love testing their football memory across eras and competitions. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Player Chain — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/player_chain.html?utm_source=footballtrivia_co_uk&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_player_chain\n\nLogos, gameplay screenshots, and boilerplate copy are ready in our press kit: https://playmaker.best/marketing.html?utm_source=footballtrivia_co_uk&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring Playmaker in your football trivia links or daily quiz roundup?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Sporcle (Football & Soccer Quizzes)',
    category: 'Football Trivia & Daily Football Game Directory',
    email: 'partnerships@sporcle.com',
    fallbackChannel: 'Web About',
    fallbackUrl: 'https://www.sporcle.com/about/',
    subject: "Daily Football Trivia Arcade Partnership Idea for Sporcle's Soccer Quiz Community",
    body: 'Hi Sporcle Partnerships Team,\n\nSporcle\'s football and soccer quiz hub is where millions of fans go to test their career and club knowledge. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Lin\'em Up — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/linem_up.html?utm_source=sporcle_football_soccer_quizzes&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_linem_up\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=sporcle_football_soccer_quizzes&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould your partnerships or editorial team be open to a quick chat about cross-promoting daily football trivia?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Planet Football (Football Quizzes)',
    category: 'Football Trivia & Daily Football Game Directory [Parent Group: Planet Sport Group]',
    email: 'contact@planetfootball.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.planetfootball.com/contact',
    subject: "Free Daily Football Quiz Addition for Planet Football's Quizzes Section",
    body: 'Hi Planet Football Team,\n\nPlanet Football\'s quizzes hub is one of the best destinations for fans who love testing their football knowledge every day. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Anyone But — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/anyone_but.html?utm_source=planet_football_football_quizzes&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_anyone_but\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=planet_football_football_quizzes&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you consider adding Playmaker as a featured daily football trivia link for your quiz readers?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'World Soccer Talk',
    category: 'Digital Football Media (US / North America)',
    email: 'contactweb@worldsoccertalk.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://worldsoccertalk.com/contact-epl-talk/',
    subject: 'Daily Global & Premier League Soccer Trivia Links for World Soccer Talk Readers',
    body: 'Hi World Soccer Talk Team,\n\nWorld Soccer Talk is a daily staple for US and North American soccer fans tracking Premier League, MLS, and international football coverage. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Top Transfers — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/top_transfers.html?utm_source=world_soccer_talk&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_top_transfers\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=world_soccer_talk&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring a daily Playmaker challenge link in an upcoming newsletter or matchday post?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'American Soccer Analysis',
    category: 'Soccer Analytics & Newsletter (US / MLS)',
    email: 'media@americansocceranalysis.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.americansocceranalysis.com/contact-us',
    subject: 'Data-Backed Daily Soccer Puzzles for American Soccer Analysis Readers',
    body: 'Hi American Soccer Analysis Team,\n\nAmerican Soccer Analysis attracts data-minded US soccer fans who appreciate verified stats and smart matchday debates. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to More or Less — backed by Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/more_or_less.html?utm_source=american_soccer_analysis&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_more_or_less\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=american_soccer_analysis&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to sharing a daily Playmaker challenge link in an upcoming ASA column or newsletter?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Protagonist Soccer',
    category: 'US Soccer & Independent Football Media (US / North America)',
    email: 'contact@protagonistsoccer.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.protagonistsoccer.com/about-us',
    subject: 'Ready-to-Link Daily Soccer Trivia for Protagonist Soccer Readers',
    body: 'Hi Protagonist Soccer Team,\n\nProtagonist Soccer has built a dedicated home for independent US soccer, USL, and North American football storytelling year-round. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Player Chain — backed by the 40 Club Hubs, 16 Nation Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and 7-Day Archive:\nhttps://playmaker.best/games/player_chain.html?utm_source=protagonist_soccer&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_player_chain\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=protagonist_soccer&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring a daily Playmaker challenge link in a future Protagonist Soccer story or episode?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'US Soccer Players',
    category: 'USMNT & US Soccer Media (US / North America)',
    email: 'editor@usnstpa.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://ussoccerplayers.com/contact-us',
    subject: 'Daily USMNT & Global Soccer Trivia Links for US Soccer Players',
    body: 'Hi US Soccer Players Editorial Team,\n\nUS Soccer Players reaches dedicated USMNT supporters and American soccer readers who follow the game year-round. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor USMNT readers year-round, your team can share our dedicated USA Nation Hub — featuring daily games like Passport FC, 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/nations/usa/?utm_source=us_soccer_players&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=hero\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=us_soccer_players&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to linking a daily USMNT and international football trivia challenge in an upcoming newsletter or morning roundup?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Total Soccer Show',
    category: 'US Soccer & International Football Podcast (US)',
    email: 'contact@totalsoccershow.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.totalsoccershow.com/contact',
    subject: '2-Minute Daily Trivia Segment Idea for Total Soccer Show',
    body: 'Hi Total Soccer Show Team,\n\nTotal Soccer Show is one of the most trusted voices in US soccer, USMNT, MLS, and international football podcasting. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment on World Cup history and global football, share our World Cup hub — featuring daily challenges like Teammates with Open Challenge links, 2-Player Pass & Play, Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/leagues/world-cup/?utm_source=total_soccer_show&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=world_cup_hub\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=total_soccer_show&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be up for testing a quick daily Playmaker challenge in an upcoming episode or bonus segment?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'OneSoccer',
    category: 'Canadian Soccer Media & Broadcast (Canada / North America)',
    email: 'info@onesoccer.ca',
    fallbackChannel: 'YouTube',
    fallbackUrl: 'https://www.youtube.com/@OneSoccer',
    subject: 'Daily International & Global Football Trivia Links for OneSoccer Fans',
    body: 'Hi OneSoccer Team,\n\nOneSoccer is the home of Canadian soccer coverage, bringing together CPL, CanMNT, and North American international football fans. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Anyone But — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/anyone_but.html?utm_source=onesoccer&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_anyone_but\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=onesoccer&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring a daily Playmaker trivia link for OneSoccer readers and viewers?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Sounder at Heart',
    category: 'MLS Fan Media & Newsletter (US)',
    email: 'partners@pnwsoccermedia.com',
    fallbackChannel: 'Web Official',
    fallbackUrl: 'https://www.sounderatheart.com/about/',
    subject: 'Daily Soccer Trivia Challenge Links for Sounder at Heart Readers',
    body: 'Hi Sounder at Heart Team,\n\nSounder at Heart has built one of the most loyal independent MLS supporter communities in North America. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Teammates — backed by Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/teammates.html?utm_source=sounder_at_heart&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_teammates\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=sounder_at_heart&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to sharing a daily Playmaker link in an upcoming Sounder at Heart newsletter or community thread?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Urban Pitch',
    category: 'US Soccer Culture & Global Football Media (US)',
    email: 'info@urbanpitch.com',
    fallbackChannel: 'Web Official',
    fallbackUrl: 'https://urbanpitch.com/about/',
    subject: 'Daily Football Trivia Arcade for Urban Pitch Readers & Social Channels',
    body: 'Hi Urban Pitch Team,\n\nUrban Pitch captures US soccer culture, kits, street football, and international tournament culture with a distinct voice. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor football culture and international tournament fans year-round, your team can share our World Cup hub — featuring daily games like Passport FC, 40 Club Hubs, 16 Nation Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/leagues/world-cup/?utm_source=urban_pitch&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=world_cup_hub\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=urban_pitch&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring Playmaker in an upcoming Urban Pitch roundup or social post?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'MLSsoccer.com',
    category: 'Major League Soccer Official Media (US / North America)',
    email: 'brandalliances@mlssoccer.com',
    fallbackChannel: 'Web Partnerships',
    fallbackUrl: 'https://www.mlssoccer.com/about/advertise-or-partner-with-us',
    subject: 'Daily Global & International Football Trivia Links for MLS Fans',
    body: 'Hi MLSsoccer.com Partnerships Team,\n\nMLSsoccer.com reaches millions of North American soccer fans across MLS, Leagues Cup, and international football. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Top Scorers — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/top_scorers.html?utm_source=mlssoccer_com&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_top_scorers\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=mlssoccer_com&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould your digital editorial or partnerships team be open to exploring a featured daily trivia link?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Second Captains',
    category: 'Football Podcast & Newsletter (Ireland / UK)',
    email: 'editor@secondcaptains.com',
    fallbackChannel: 'Web Contact',
    fallbackUrl: 'https://www.secondcaptains.com/about/',
    subject: 'Daily Football Trivia Challenge for Second Captains Listeners & Members',
    body: 'Hi Second Captains Team,\n\nSecond Captains has built one of the sharpest, most engaged football podcast and World Service listener communities anywhere. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment or newsletter sign-off, you can share a daily Open Challenge link or go head-to-head on air with Pass & Play (2-player) in Passport FC — backed by Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/passport_fc.html?utm_source=second_captains&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_passport_fc\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=second_captains&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to trying a daily Playmaker challenge with your listeners or World Service members?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'The Price of Football',
    category: 'Football Podcast & Newsletter (UK)',
    email: 'questions@priceoffootball.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl: 'https://podcasts.apple.com/gb/podcast/the-price-of-football/id1482886394',
    subject: 'Daily Football Trivia Challenge for The Price of Football Listeners',
    body: 'Hi The Price of Football Team,\n\nThe Price of Football connects one of the sharpest, most knowledgeable football podcast and newsletter audiences in the UK and beyond. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nFor a quick "Beat My Score" segment or newsletter sign-off, you can share a daily Open Challenge link or play Pass & Play (2-player) in Top Transfers — backed by Private Friend Leagues (?league=CODE), Live Pick Rarity, Trophy Shelf badges, Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/top_transfers.html?utm_source=the_price_of_football&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_top_transfers\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=the_price_of_football&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to sharing a daily Playmaker link in an upcoming episode or listener newsletter?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
  {
    company: 'Nutmeg Magazine',
    category: 'Football Magazine & Newsletter (Scotland / UK)',
    email: 'info@nutmegmagazine.co.uk',
    fallbackChannel: 'Web Editorial',
    fallbackUrl: 'https://nutmegmagazine.co.uk/collections/all',
    subject: 'Daily Football History & Trivia Arcade for Nutmeg Magazine Readers',
    body: 'Hi Nutmeg Magazine Editorial Team,\n\nNutmeg Magazine celebrates Scottish and world football storytelling, history, and culture for a deeply engaged readership. We built Playmaker, a free daily football trivia arcade backed by verified Transfermarkt data updated through June 2026 that resets automatically at 00:00 UTC with spoiler-free share grids.\n\nWith zero engineering work, your team can share a direct daily link to Club Connect in your newsletter or site — backed by 40 Club Hubs, 16 Nation Hubs, 10 League Hubs, 3 Award Hubs, Live Pick Rarity, Private Friend Leagues (?league=CODE), Global Daily & Weekly Leaderboard, Daily Community Benchmarks, and a 7-Day Archive:\nhttps://playmaker.best/games/club_connect.html?utm_source=nutmeg_magazine&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_club_connect\n\nLogos and screenshots are ready in our press kit: https://playmaker.best/marketing.html?utm_source=nutmeg_magazine&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=press_kit\n\nWould you be open to featuring Playmaker in an upcoming Nutmeg newsletter or reader roundup?\n\nBest regards,\n\nPlaymaker Team\n\nYou are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
  },
];

/**
 * Creates custom UI menu in Google Spreadsheet
 */
const PORTUGUESE_LEADS = [
  {
    status: 'READY',
    company: 'Trivela',
    category: 'Mídia Esportiva & Cultura (Brasil)',
    email: 'redacao@trivela.com.br',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://trivela.com.br/contato/',
    subject: 'Desafios diários do Brasileirão e futebol mundial prontos para linkar na Trivela',
    body: 'Olá equipe da Trivela,\n\nA Trivela é referência absoluta em jornalismo, história e cultura do futebol no Brasil. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026 que se renova automaticamente às 00:00 UTC sem cadastro.\n\nSem esforço técnico, sua redação pode linkar o nosso Hub do Brasileirão em matérias, newsletters ou redes — com Top Scorers (Artilheiros), 10 Hubs de Liga (incluindo Brasileirão e Copa Libertadores), 3 Hubs de Premiações, 40 Hubs de Clubes, 16 Hubs de Seleções, Ligas Privadas de Amigos (?league=CODE), Raridade de Escolha ao Vivo e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/ligas/brasileirao/?utm_source=trivela&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=league_brasileirao\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=trivela&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nVocês teriam 5 minutos nesta semana para conversarmos sobre incluir um desafio diário para os leitores da Trivela?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Lance!',
    category: 'Portal Esportivo (Brasil)',
    email: 'contato@lance.com.br',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.lance.com.br/fale-conosco',
    subject: '12 desafios diários de futebol e Copa Libertadores prontos para linkar no Lance!',
    body: 'Olá equipe do Lance!,\n\nO Lance! acompanha diariamente milhões de torcedores apaixonados por Brasileirão, Copa Libertadores e futebol internacional. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026 que se renova automaticamente às 00:00 UTC.\n\nSem esforço de engenharia, sua redação pode compartilhar o nosso Hub da Copa Libertadores — com Top Transfers (Maiores Transferências), 10 Hubs de Liga, 3 Hubs de Premiações, 40 Hubs de Clubes, 16 Hubs de Seleções, Passa e Joga (2 jogadores), Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/ligas/copa-libertadores/?utm_source=lance&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=league_hub\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=lance&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos agendar uma conversa rápida de 10 minutos com o time editorial ou de parcerias?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Gazeta Esportiva',
    category: 'Portal Esportivo (Brasil)',
    email: 'redacao@gazetaesportiva.com',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.gazetaesportiva.com/contato/',
    subject: 'Passatempos diários de futebol e Brasileirão prontos para linkar na Gazeta Esportiva',
    body: 'Olá equipe da Gazeta Esportiva,\n\nA Gazeta Esportiva é uma das redações mais tradicionais do futebol brasileiro, com cobertura diária de clubes, seleção e competições sul-americanas. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nVocês podem linkar hoje mesmo o Hub do Brasileirão — reunindo Player Chain (Corrente de Jogadores), 10 Hubs de Liga, 3 Hubs de Premiações, 40 Hubs de Clubes, 16 Hubs de Seleções, Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/ligas/brasileirao/?utm_source=gazeta_esportiva&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=league_brasileirao\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=gazeta_esportiva&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTeriam 5 minutos para avaliarmos um link diário para os leitores da Gazeta Esportiva?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Coluna do Fla',
    category: 'Mídia de Clube (Flamengo / Brasil)',
    email: 'adm@colunadofla.com',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://colunadofla.com/contato/',
    subject: 'Desafio diário do Flamengo para a Nação no Coluna do Fla',
    body: 'Olá equipe do Coluna do Fla,\n\nO Coluna do Fla reúne diariamente a maior comunidade independente de torcedores do Flamengo no Brasil. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026 e grades sem spoilers.\n\nA torcida pode entrar direto no nosso Hub dedicado do Flamengo (parte de 40 Hubs de Clubes, 16 Hubs de Seleções, 10 Hubs de Liga e 3 Hubs de Premiações), criar Ligas Privadas de Amigos (?league=CODE) e jogar Teammates (Companheiros) com Passa e Joga (2 jogadores) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/clubes/flamengo/?utm_source=coluna_do_fla&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=club_flamengo\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=coluna_do_fla&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTopam testar um desafio diário do Flamengo na próxima live, matéria ou newsletter?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Nosso Palestra',
    category: 'Mídia de Clube (Palmeiras / Brasil)',
    email: 'contato@nossopalestra.com.br',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://nossopalestra.com.br/fale-conosco/',
    subject: 'Desafio diário do Palmeiras pronto para linkar no Nosso Palestra',
    body: 'Olá equipe do Nosso Palestra,\n\nO Nosso Palestra é parada obrigatória para os torcedores do Palmeiras acompanharem bastidores, escalações e debates diários. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nSeus leitores podem acessar direto o nosso Hub do Palmeiras (parte de 40 Hubs de Clubes, 16 Hubs de Seleções, 10 Hubs de Liga e 3 Hubs de Premiações), montar Ligas Privadas de Amigos (?league=CODE) e jogar Lin\'em Up (Escalação) com Passa e Joga (2 jogadores) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/clubes/palmeiras/?utm_source=nosso_palestra&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=club_palmeiras\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=nosso_palestra&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos conversar 5 minutos sobre destacar o desafio diário para a torcida alviverde?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'oGol Brasil',
    category: 'Placares & Estatísticas (Brasil)',
    email: 'contato@ogol.com.br',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.ogol.com.br/contact.php',
    subject: 'Desafios diários de estatísticas do futebol prontos para linkar no oGol',
    body: 'Olá equipe do oGol,\n\nO oGol é uma das bases de estatísticas e históricos de jogadores mais consultadas pelos fãs de futebol no Brasil. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026 que se renova às 00:00 UTC.\n\nSem esforço de engenharia, vocês podem linkar direto o desafio diário Top Scorers (Artilheiros) — apoiado por 10 Hubs de Liga (incluindo Brasileirão e Copa Libertadores), 3 Hubs de Premiações, 40 Hubs de Clubes, 16 Hubs de Seleções, Raridade de Escolha ao Vivo e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/games/top_scorers.html?utm_source=ogol_brasil&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=game_top_scorers\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=ogol_brasil&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTeriam 10 minutos para conversarmos com o time editorial ou de parcerias?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: '365Scores Brasil',
    category: 'Placares & Estatísticas (Brasil)',
    email: 'brasil@365scores.com',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.365scores.com/pt-br/football',
    subject: 'Desafios diários da Seleção Brasileira e futebol mundial para o 365Scores Brasil',
    body: 'Olá equipe do 365Scores Brasil,\n\nO 365Scores Brasil conecta milhões de torcedores a placares ao vivo, estatísticas e notícias do futebol nacional e internacional. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nSem esforço técnico, sua equipe editorial pode compartilhar o Hub da Seleção Brasileira — com Player Chain (Corrente de Jogadores), 16 Hubs de Seleções, 10 Hubs de Liga (incluindo Brasileirão e Copa Libertadores), 3 Hubs de Premiações, 40 Hubs de Clubes e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/selecoes/brasil/?utm_source=365scores_brasil&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=nation_brasil\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=365scores_brasil&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos conversar brevemente sobre destacar um desafio diário para a audiência brasileira?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Placar',
    category: 'Revista & Portal Esportivo (Brasil)',
    email: 'comercial@placar.com.br',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://placar.com.br/fale-conosco/',
    subject: 'Desafios diários do Brasileirão e história do futebol para os leitores da Placar',
    body: 'Olá equipe da Placar,\n\nA Placar construiu uma das maiores tradições do jornalismo e da memória do futebol brasileiro. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026 que se renova às 00:00 UTC sem cadastro.\n\nSem esforço técnico, sua redação pode destacar o nosso Hub do Brasileirão — com Top Scorers (Artilheiros), Player Chain, 10 Hubs de Liga, 40 Hubs de Clubes, 16 Hubs de Seleções, Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/ligas/brasileirao/?utm_source=placar&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=league_brasileirao\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=placar&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nVocês teriam 5 minutos nesta semana para avaliarmos um link diário para a audiência da Placar?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Meu Timão',
    category: 'Mídia de Clube (Corinthians / Brasil)',
    email: 'contato@meutimao.com.br',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.meutimao.com.br/contato/',
    subject: 'Desafios diários do Brasileirão e futebol brasileiro para a Fiel no Meu Timão',
    body: 'Olá equipe do Meu Timão,\n\nO Meu Timão reúne diariamente uma das comunidades de torcedores mais engajadas do Brasil. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026 e resultados compartilháveis sem spoilers.\n\nSem esforço de engenharia, vocês podem linkar o nosso Hub do Brasileirão em matérias, fóruns ou redes — reunindo Teammates (Companheiros), Lin\'em Up (Escalação), Passa e Joga (2 jogadores), Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/ligas/brasileirao/?utm_source=meu_timao&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=league_brasileirao\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=meu_timao&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos conversar rapidamente sobre destacar um desafio diário para os leitores do Meu Timão?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Rádio Itatiaia Esportes',
    category: 'Mídia Esportiva & Rádio (Brasil)',
    email: 'esportes@itatiaia.com.br',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.itatiaia.com.br/contato/',
    subject: '12 desafios diários de futebol e Libertadores prontos para o público da Itatiaia',
    body: 'Olá equipe de Esportes da Rádio Itatiaia,\n\nA Itatiaia é referência nacional na cobertura diária do futebol mineiro, do Brasileirão e da Copa Libertadores. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nSua redação pode compartilhar direto o Hub da Copa Libertadores — com Top Transfers, Player Chain, 10 Hubs de Liga, 40 Hubs de Clubes, 16 Hubs de Seleções, Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/ligas/copa-libertadores/?utm_source=radio_itatiaia_esportes&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=league_libertadores\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=radio_itatiaia_esportes&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTeriam 5 minutos para conversarmos sobre incluir um desafio diário no portal ou nas redes da Itatiaia?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Torcedores.com',
    category: 'Portal Esportivo (Brasil)',
    email: 'redacao@torcedores.com',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.torcedores.com/contato',
    subject: 'Jogos diários de futebol em português prontos para linkar no Torcedores.com',
    body: 'Olá equipe do Torcedores.com,\n\nO Torcedores.com conecta milhões de fãs brasileiros às principais histórias do futebol nacional e internacional todos os dias. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nSem esforço técnico, sua equipe editorial pode linkar o nosso Hub da Seleção Brasileira — com 12 desafios diários, 16 Hubs de Seleções, 10 Hubs de Liga, 40 Hubs de Clubes, Raridade de Escolha ao Vivo e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/selecoes/brasil/?utm_source=torcedores_com&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=nation_brasil\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=torcedores_com&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos agendar 5 minutos nesta semana para testar uma parceria editorial com o Torcedores.com?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'A Bola',
    category: 'Mídia Esportiva (Portugal)',
    email: 'redacao@abola.pt',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.abola.pt/ficha-tecnica',
    subject: '12 desafios diários de futebol em português e Hub de Portugal prontos para A Bola',
    body: 'Olá equipa d\'A Bola,\n\nA Bola é uma referência histórica do jornalismo desportivo em Portugal e no mundo lusófono. Criámos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026 que se renova às 00:00 UTC sem registo.\n\nSem qualquer esforço técnico, a redação pode partilhar o nosso Hub da Seleção Portuguesa — complementado pelos Hubs de Benfica, FC Porto, Sporting CP, Champions League, Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/selecoes/portugal/?utm_source=a_bola&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=nation_portugal\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=a_bola&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTeriam 5 minutos esta semana para conversarmos sobre destacar um desafio diário para os leitores d\'A Bola?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Record',
    category: 'Mídia Esportiva (Portugal)',
    email: 'leitor@record.pt',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.record.pt/ficha-tecnica',
    subject: 'Desafios diários de futebol e Hub do Benfica em português para os leitores do Record',
    body: 'Olá equipa do Record,\n\nO Record acompanha ao minuto o futebol português, a Primeira Liga e as competições europeias. Criámos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nA vossa redação pode linkar diretamente o Hub dedicado do Benfica (junto aos Hubs de FC Porto, Sporting CP e Seleção Portuguesa), com Passa e Joga (2 jogadores), Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/clubes/benfica/?utm_source=record&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=club_benfica\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=record&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos conversar brevemente sobre incluir um desafio diário nas newsletters ou secção de jogos do Record?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'O Jogo',
    category: 'Mídia Esportiva (Portugal)',
    email: 'redacao@ojogo.pt',
    fallbackChannel: 'X/Twitter',
    fallbackUrl: 'https://x.com/ojogo',
    subject: 'Jogos diários de futebol e Hub do FC Porto em português prontos para O Jogo',
    body: 'Olá equipa d\'O Jogo,\n\nO Jogo é leitura obrigatória para os adeptos que acompanham diariamente o futebol português e europeu. Criámos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nSem esforço de engenharia, podem partilhar o nosso Hub do FC Porto — parte de 40 Hubs de Clubes, 16 Hubs de Seleções (incluindo Portugal), 10 Hubs de Liga, Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/clubes/porto/?utm_source=o_jogo&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=club_porto\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=o_jogo&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTeriam 5 minutos para avaliarmos um link diário para os leitores d\'O Jogo?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Zerozero',
    category: 'Estatísticas & Mídia Esportiva (Portugal)',
    email: 'geral@zerozero.pt',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.zerozero.pt/contact.php',
    subject: 'Desafios diários de estatísticas e Hub do Sporting CP prontos para o Zerozero',
    body: 'Olá equipa do Zerozero,\n\nO Zerozero é a enciclopédia de estatísticas, plantéis e história do futebol mais consultada em Portugal. Criámos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nOs vossos utilizadores podem testar conhecimentos no nosso Hub do Sporting CP — além dos Hubs de Benfica, FC Porto, Seleção Portuguesa, Top Scorers, Player Chain e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/clubes/sporting-cp/?utm_source=zerozero&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=club_sporting_cp\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=zerozero&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos agendar uma conversa rápida de 10 minutos com a equipa editorial ou de produto do Zerozero?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Notícias ao Minuto Desporto',
    category: 'Portal Esportivo (Portugal)',
    email: 'press@noticiasaominuto.com',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.noticiasaominuto.com/contactos',
    subject:
      '12 jogos diários de futebol em português para a secção Desporto do Notícias ao Minuto',
    body: 'Olá equipa de Desporto do Notícias ao Minuto,\n\nO Notícias ao Minuto Desporto chega diariamente a milhões de leitores em Portugal interessados no futebol nacional e internacional. Criámos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nSem desenvolvimento técnico, podem linkar o nosso Hub da Seleção Portuguesa — reunindo 12 jogos diários, Hubs de Benfica, FC Porto e Sporting CP, Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/selecoes/portugal/?utm_source=noticias_ao_minuto_desporto&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=nation_portugal\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=noticias_ao_minuto_desporto&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTeriam 5 minutos esta semana para conversarmos sobre destacar o Playmaker na secção de Desporto?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Rádio Renascença Bola Branca',
    category: 'Rádio & Mídia Esportiva (Portugal)',
    email: 'mail@rr.pt',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://rr.pt/contactos',
    subject:
      'Desafios diários da Champions League e futebol português para os ouvintes da Bola Branca',
    body: 'Olá equipa da Bola Branca na Rádio Renascença,\n\nA Bola Branca é uma das vozes mais respeitadas do futebol português em rádio e digital. Criámos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nOs vossos ouvintes e leitores podem jogar diariamente no nosso Hub da Champions League — junto aos Hubs de Portugal, Benfica, FC Porto, Sporting CP, Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/ligas/champions-league/?utm_source=radio_renascenca_bola_branca&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=league_champions\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=radio_renascenca_bola_branca&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos conversar brevemente sobre partilhar um desafio diário com a comunidade da Bola Branca?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Cartola FC Mix',
    category: 'Fantasy & Cartola FC (Brasil)',
    email: 'socio@cartolafcmix.com',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://cartolafcmix.com/contato/',
    subject: 'Desafios diários do Brasileirão para a comunidade de cartoleiros do Cartola FC Mix',
    body: 'Olá equipe do Cartola FC Mix,\n\nO Cartola FC Mix ajuda milhares de cartoleiros a escalar seus times e acompanhar estatísticas do Brasileirão toda rodada. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nEntre uma rodada e outra do fantasy, sua comunidade pode competir em Ligas Privadas de Amigos (?league=CODE) no nosso Hub do Brasileirão — com Lin\'em Up (Escalação), Top Scorers, Raridade de Escolha ao Vivo e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/ligas/brasileirao/?utm_source=cartola_fc_mix&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=league_brasileirao\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=cartola_fc_mix&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTopam testar uma liga diária para os cartoleiros do Cartola FC Mix nesta rodada?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Cartola FC Brasil',
    category: 'Fantasy & Cartola FC (Brasil)',
    email: 'contato@cartolafcbrasil.com.br',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.cartolafcbrasil.com.br/contato',
    subject: "Desafio diário de escalação (Lin'em Up) para os cartoleiros do Cartola FC Brasil",
    body: 'Olá equipe do Cartola FC Brasil,\n\nO Cartola FC Brasil é ponto de encontro de fãs de fantasy football que acompanham cada scout e escalação do Brasileirão. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nSeus leitores podem entrar direto no nosso jogo diário Lin\'em Up (Escalação) e criar Ligas Privadas de Amigos (?league=CODE) entre as rodadas do Cartola, com Passa e Joga e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/games/linem_up.html?utm_source=cartola_fc_brasil&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=game_linem_up\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=cartola_fc_brasil&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos conversar 5 minutos sobre destacar o desafio diário de escalação para a sua comunidade?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'RealFevr',
    category: 'Fantasy Futebol (Portugal)',
    email: 'contact@realfevr.com',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.realfevr.com/contact',
    subject: 'Desafios diários de futebol em português para a comunidade fantasy da RealFevr',
    body: 'Olá equipa da RealFevr,\n\nA RealFevr construiu uma das maiores comunidades de fantasy football em Portugal e no mercado lusófono. Criámos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nEntre jornadas de fantasy, os vossos jogadores podem competir em Ligas Privadas de Amigos (?league=CODE) no nosso Hub da Champions League — com Top Transfers, Top Scorers, Hubs de clubes portugueses e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/ligas/champions-league/?utm_source=realfevr&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=league_champions\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=realfevr&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTeriam 5 minutos para explorarmos uma parceria de conteúdo ou desafio diário para a comunidade RealFevr?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Footure',
    category: 'Podcast & Análise Tática de Futebol (Brasil)',
    email: 'contato@footure.com.br',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://footure.com.br/contato/',
    subject: 'Desafio diário Player Chain para a comunidade de análise e podcasts do Footure',
    body: 'Olá equipe do Footure,\n\nO Footure é referência no Brasil em análise tática, dados e podcasts profundos sobre futebol nacional e europeu. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nO jogo diário Player Chain (Corrente de Jogadores) combina perfeitamente com a audiência analítica do Footure — com Passa e Joga (2 jogadores), Ligas Privadas de Amigos (?league=CODE) e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/games/player_chain.html?utm_source=footure&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=game_player_chain\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=footure&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTopam testar um quadro rápido ou liga da comunidade com os ouvintes do Footure?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'B9 Podcasts',
    category: 'Rede de Podcasts & Cultura Esportiva (Brasil)',
    email: 'parcerias@b9.com.br',
    fallbackChannel: 'Web Contato',
    fallbackUrl: 'https://www.b9.com.br/contato/',
    subject: '12 jogos diários de futebol em português para podcasts e newsletters da rede B9',
    body: 'Olá equipe de parcerias da B9,\n\nA B9 produz alguns dos podcasts e conteúdos digitais mais influentes do Brasil. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026 que se renova às 00:00 UTC sem cadastro.\n\nSeus programas e newsletters podem linkar o nosso Hub da Copa do Mundo e Futebol Internacional — com 12 desafios diários, Ligas Privadas de Amigos (?league=CODE), Passa e Joga e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/ligas/copa-do-mundo/?utm_source=b9_podcasts&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=league_copa_do_mundo\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=b9_podcasts&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos conversar 5 minutos sobre uma colaboração editorial ou desafio para os ouvintes da B9?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Charla Podcast',
    category: 'Podcast & YouTube de Futebol (Brasil)',
    email: 'contato@charlapodcast.com.br',
    fallbackChannel: 'YouTube',
    fallbackUrl: 'https://www.youtube.com/@CharlaPodcast',
    subject: 'Desafio diário de futebol ao vivo para testar com convidados no Charla Podcast',
    body: 'Olá equipe do Charla Podcast,\n\nO Charla Podcast se tornou a maior mesa-redonda de histórias e resenhas do futebol brasileiro no YouTube e em áudio. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nCom o modo Passa e Joga (2 jogadores) e o nosso Hub do Brasileirão, vocês podem desafiar convidados ao vivo em 60 segundos e abrir Ligas Privadas de Amigos (?league=CODE) para o chat:\nhttps://playmaker.best/pt/ligas/brasileirao/?utm_source=charla_podcast&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=league_brasileirao\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=charla_podcast&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTopam testar um desafio rápido de futebol em um próximo episódio do Charla?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Oficina do Podcast',
    category: 'Rede de Podcasts de Futebol (Portugal)',
    email: 'contato@oficinadopodcast.com',
    fallbackChannel: 'Apple Podcasts',
    fallbackUrl:
      'https://podcasts.apple.com/pt/podcast/matraquilhos-um-podcast-de-futebol/id1341480680',
    subject: 'Desafios diários de futebol em português para os ouvintes da Oficina do Podcast',
    body: 'Olá equipa da Oficina do Podcast,\n\nA Oficina do Podcast reúne programas de referência em Portugal, incluindo o podcast de futebol Matraquilhos. Criámos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nOs vossos ouvintes podem competir todas as semanas em Ligas Privadas de Amigos (?league=CODE) no nosso Hub da Seleção Portuguesa — com Hubs de Benfica, FC Porto, Sporting CP e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/selecoes/portugal/?utm_source=oficina_do_podcast&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=nation_portugal\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=oficina_do_podcast&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTeriam 5 minutos para conversarmos sobre lançar um desafio diário para a comunidade dos vossos podcasts?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Desimpedidos',
    category: 'Criador YouTube & Entretenimento de Futebol (Brasil)',
    email: 'comercial@desimpedidos.com.br',
    fallbackChannel: 'YouTube',
    fallbackUrl: 'https://www.youtube.com/@desimpedidos',
    subject: 'Desafio diário Teammates (2 jogadores) pronto para quadros do Desimpedidos',
    body: 'Olá equipe do Desimpedidos,\n\nO Desimpedidos é referência absoluta em entretenimento, desafios e cultura de futebol no YouTube brasileiro. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nO nosso modo Passa e Joga (2 jogadores) no desafio diário Teammates (Companheiros) foi feito para duelos rápidos em vídeo ou live — além de Ligas Privadas de Amigos (?league=CODE) para os inscritos:\nhttps://playmaker.best/pt/games/teammates.html?utm_source=desimpedidos&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=game_teammates\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=desimpedidos&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTopam testar um duelo rápido do Playmaker em um quadro ou live do Desimpedidos?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Canal GOAT',
    category: 'Criador YouTube & Transmissões de Futebol (Brasil)',
    email: 'contato@canalgoat.com.br',
    fallbackChannel: 'YouTube',
    fallbackUrl: 'https://www.youtube.com/@canalgoatbr',
    subject: 'Desafios diários de futebol e Libertadores para o pré-jogo no Canal GOAT',
    body: 'Olá equipe do Canal GOAT,\n\nO Canal GOAT transformou o jeito de assistir e debater futebol ao vivo no YouTube brasileiro. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nNo pré-jogo ou intervalo das transmissões, sua audiência pode jogar direto no nosso Hub da Copa Libertadores e competir em Ligas Privadas de Amigos (?league=CODE) com Arquivo de 7 Dias:\nhttps://playmaker.best/pt/ligas/copa-libertadores/?utm_source=canal_goat&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=league_libertadores\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=canal_goat&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos conversar 5 minutos sobre um desafio interativo para a comunidade do Canal GOAT?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Flow Sport Club',
    category: 'Criador YouTube & Podcast de Futebol (Brasil)',
    email: 'comercial@flowsportclub.com.br',
    fallbackChannel: 'YouTube',
    fallbackUrl: 'https://www.youtube.com/@FlowSportClub',
    subject: 'Desafio diário Top Transfers para duelos ao vivo no Flow Sport Club',
    body: 'Olá equipe do Flow Sport Club,\n\nO Flow Sport Club conecta milhões de torcedores com resenhas diárias sobre mercado da bola, Brasileirão e futebol internacional. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nO jogo diário Top Transfers (Maiores Transferências) rende ótimos duelos no modo Passa e Joga (2 jogadores) e permite criar Ligas Privadas de Amigos (?league=CODE) com o chat ao vivo:\nhttps://playmaker.best/pt/games/top_transfers.html?utm_source=flow_sport_club&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=game_top_transfers\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=flow_sport_club&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nTopam experimentar um desafio diário ao vivo com a bancada e os convidados do Flow Sport Club?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Quizur Futebol',
    category: 'Diretório de Quiz & Trivia de Futebol (Brasil)',
    email: 'contato@quizur.com',
    fallbackChannel: 'Web Diretório',
    fallbackUrl: 'https://pt.quizur.com/discover?cluster=3018',
    subject: 'Arcade gratuito de 12 jogos diários de trivia de futebol em português para o Quizur',
    body: 'Olá equipe do Quizur,\n\nO Quizur é uma das maiores plataformas de quizzes e trivia em português, com milhares de fãs apaixonados por testes de futebol. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nNosso desafio diário Passport FC (identifique o jogador pela carreira de clubes e seleções) se renova às 00:00 UTC sem cadastro, com 10 Hubs de Liga, 40 Hubs de Clubes e Arquivo de 7 Dias:\nhttps://playmaker.best/pt/games/passport_fc.html?utm_source=quizur_futebol&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=game_passport_fc\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=quizur_futebol&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos conversar sobre incluir o Playmaker como recomendação diária para a audiência de futebol do Quizur?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Jogos 360 Futebol',
    category: 'Diretório de Jogos de Futebol (Brasil)',
    email: 'contato@jogos360.com.br',
    fallbackChannel: 'Web Diretório',
    fallbackUrl: 'https://www.jogos360.com.br/futebol/',
    subject:
      '12 jogos diários de futebol gratuitos no navegador para a categoria Futebol do Jogos 360',
    body: 'Olá equipe do Jogos 360,\n\nO Jogos 360 é um dos diretórios de jogos gratuitos no navegador mais visitados do Brasil, com uma categoria muito forte de futebol. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nSem cadastro e pronto para mobile ou desktop, o desafio diário Club Connect (Conexão de Clubes) renova todo dia às 00:00 UTC com Arquivo de 7 Dias e Ligas Privadas de Amigos (?league=CODE):\nhttps://playmaker.best/pt/games/club_connect.html?utm_source=jogos_360_futebol&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=game_club_connect\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=jogos_360_futebol&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nVocês aceitam submissões editoriais para listar o Playmaker na seção de jogos de futebol do Jogos 360?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
  {
    status: 'READY',
    company: 'Click Jogos Futebol',
    category: 'Diretório de Jogos Diários de Futebol (Brasil)',
    email: 'contato@clickjogos.com.br',
    fallbackChannel: 'Web Diretório',
    fallbackUrl: 'https://www.clickjogos.com.br/jogos-de-futebol',
    subject: 'Arcade de 12 jogos diários de futebol em português para o Click Jogos',
    body: 'Olá equipe do Click Jogos,\n\nO Click Jogos é um clássico entre os portais de jogos gratuitos no navegador no Brasil, reunindo milhares de jogadores na seção de futebol. Criamos o Playmaker, um arcade gratuito de 12 jogos diários de futebol em português com dados verificados do Transfermarkt atualizados até junho de 2026.\n\nO desafio diário More or Less (Mais ou Menos) e mais 11 jogos de futebol rodam direto no navegador sem login, renovam às 00:00 UTC e incluem Arquivo de 7 Dias:\nhttps://playmaker.best/pt/games/more_or_less.html?utm_source=click_jogos_futebol&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=game_more_or_less\n\nKit de imprensa em português com logos e recursos visuais: https://playmaker.best/pt/marketing.html?utm_source=click_jogos_futebol&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=press_kit\n\nPodemos conversar brevemente sobre listar o Playmaker na categoria de jogos de futebol do Click Jogos?\n\nUm abraço,\n\nPlaymaker Team\n\nVocê está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
  },
];

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('⚽ Playmaker Outreach')
    .addItem("1. 🇪🇸 Inicializar pestaña 'Outreach - Spanish'", 'setupSpanishOutreachTab')
    .addItem("2. 🇬🇧 Inicializar pestaña 'Outreach - English'", 'setupEnglishOutreachTab')
    .addItem("2b. 🇧🇷 Inicializar pestaña 'Outreach - Portuguese'", 'setupPortugueseOutreachTab')
    .addSeparator()
    .addItem('3. 🔍 Auto-Prospectar y añadir dominios (En vivo)', 'promptProspectDomains')
    .addSeparator()
    .addItem('4. 📨 Enviar correos pendientes (Pestaña Activa)', 'batchSendActiveTabOutreach')
    .addItem('5. 📬 Escanear respuestas y bajas (Opt-outs) desde Gmail', 'scanRepliesAndOptOuts')
    .addItem('6. 🔍 Detectar rebotados (Bounces) desde Gmail', 'detectAndMarkBounces')
    .addSeparator()
    .addItem("7. 🔄 Reintentar solo filas con 'ERROR' (Pestaña Activa)", 'resetErrorsToReady')
    .addItem(
      "7b. 🩺 Recuperar filas atascadas en 'SENDING' (Verificado con Gmail)",
      'recoverStaleSendingRows'
    )
    .addItem(
      '8. ⏰ Activar solo monitor diario (Respuestas + Bounces — reemplaza pipeline)',
      'installDailyOutreachMonitorTrigger'
    )
    .addItem(
      '9. 🚀 Activar pipeline diario completo (Monitor + Auto-Envío EN/ES/PT — reemplaza monitor)',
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
    .addSeparator()
    .addItem(
      '13. 🛡️ Reiniciar Bounce Circuit Breaker (Limpiar enfriamiento y ventana)',
      'clearBounceCircuitBreakerCooldown'
    )
    .addItem('14. 🧹 Auditar / Limpiar filas sucias (Dry-Run)', 'runDryRunDirtyProspectCleanup')
    .addSeparator()
    .addItem(
      '15. 🔎 Vista previa reparación esquema ES (Dry-Run)',
      'repairLegacySpanishOutreachSchemaDryRun'
    )
    .addItem(
      '16. 🛠️ Reparar esquema Outreach - Spanish (Migrar y Deduplicar)',
      'repairLegacySpanishOutreachSchema'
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
 * Returns true when `domain` belongs to a shared consumer freemail provider that must not
 * be used for organization-level domain deduplication or suppression.
 */
function isFreemailDomain_(domain) {
  const normalized = normalizeHostForComparison(domain);
  if (!normalized) return false;
  return FREEMAIL_DOMAINS.indexOf(normalized) !== -1;
}

/**
 * Returns true when `domain` belongs to a shared social/podcast/link platform host
 * (e.g. x.com, instagram.com, youtube.com) that must not be treated as a unique partner domain.
 */
function isSharedFallbackPlatformDomain_(domain) {
  const normalized = normalizeHostForComparison(domain);
  if (!normalized) return false;
  return SHARED_FALLBACK_PLATFORM_DOMAINS.indexOf(normalized) !== -1;
}

/**
 * Normalizes a company/partner name for identity matching:
 * strips leading formula-escape quote, removes parenthetical suffixes (e.g. "(Vocento)"),
 * removes diacritics, lowercases, and collapses whitespace.
 */
function normalizeCompanyNameForIdentity_(company) {
  const raw = String(company || '')
    .replace(/^'/, '')
    .trim();
  if (!raw) return '';
  let stripped = raw.replace(/\s*\([^)]*\)\s*/g, ' ');
  if (typeof stripped.normalize === 'function') {
    stripped = stripped.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  return stripped.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Extracts and normalizes the domain portion of an email address.
 */
function extractEmailDomain_(email) {
  const cleanEmail = String(email || '')
    .replace(/^'/, '')
    .trim()
    .toLowerCase();
  const atIdx = cleanEmail.lastIndexOf('@');
  if (atIdx <= 0 || atIdx >= cleanEmail.length - 1) return '';
  return normalizeHostForComparison(cleanEmail.slice(atIdx + 1));
}

/**
 * Returns true when `domain` is an RFC 2606 reserved documentation/test placeholder domain
 * (example.com, example.org, example.net, or *.example) that does not identify a real partner org.
 */
function isPlaceholderTestDomain_(domain) {
  const normalized = normalizeHostForComparison(domain);
  if (!normalized) return false;
  return (
    normalized === 'example.com' ||
    normalized.endsWith('.example.com') ||
    normalized === 'example.org' ||
    normalized.endsWith('.example.org') ||
    normalized === 'example.net' ||
    normalized.endsWith('.example.net') ||
    normalized.endsWith('.example')
  );
}

/**
 * Extracts a normalized non-freemail partner domain from an email address and/or fallback URL.
 * Excludes shared freemail providers, RFC 2606 placeholder domains, and shared social/platform domains.
 */
function extractNonFreemailDomain_(email, fallbackUrl) {
  const emailDomain = extractEmailDomain_(email);
  if (emailDomain && !isFreemailDomain_(emailDomain) && !isPlaceholderTestDomain_(emailDomain)) {
    return emailDomain;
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
      if (
        normalizedHost &&
        !isFreemailDomain_(normalizedHost) &&
        !isPlaceholderTestDomain_(normalizedHost) &&
        !isSharedFallbackPlatformDomain_(normalizedHost)
      ) {
        return normalizedHost;
      }
    }
  }

  return '';
}

/**
 * Returns all deterministic identity keys for a lead so existing rows and incoming leads
 * match across exact email, non-freemail domain, and normalized company name.
 */
function getLeadIdentityKeys(email, fallbackUrl, company) {
  const keys = [];
  const cleanEmail = String(email || '')
    .replace(/^'/, '')
    .trim()
    .toLowerCase();
  if (cleanEmail) {
    keys.push('email:' + cleanEmail);
  }

  const partnerDomain = extractNonFreemailDomain_(cleanEmail, fallbackUrl);
  if (partnerDomain) {
    keys.push('domain:' + partnerDomain);
  }

  const normCompany = normalizeCompanyNameForIdentity_(company);
  if (normCompany) {
    keys.push('company:' + normCompany);
  }

  return keys;
}

/**
 * Builds a deterministic primary identity key for matching leads during idempotent sheet sync:
 * 1. Normalized lowercase recipient email (when present)
 * 2. Normalized non-freemail/non-platform domain extracted from email or fallback URL
 * 3. Normalized company name (lowercased, diacritics removed, parenthetical suffixes stripped)
 */
function getLeadIdentityKey(email, fallbackUrl, company) {
  const keys = getLeadIdentityKeys(email, fallbackUrl, company);
  if (keys.length > 0) {
    return keys[0];
  }
  return 'company:';
}

/**
 * Idempotently sets up or synchronizes a designated outreach sheet with leads & headers.
 * - Appends all missing leads in a single batched setValues() call.
 * - Indexes existing rows by exact email, non-freemail domain, and normalized company name
 *   so partner email changes or parenthetical name variations never append duplicate rows.
 * - Refreshes Category, Fallback Channel, Fallback URL / Handle, Subject, and Email Body
 *   ONLY on rows whose status is READY or PENDING_REVIEW.
 * - Preserves all columns on terminal/non-refreshable rows (SENT, BOUNCED, UNSUBSCRIBED,
 *   FALLBACK_SENT, SKIP, NEEDS_FALLBACK, ERROR).
 */
function setupSheetTab(tabName, leads, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const dryRun = opts.dryRun === true;
  const ss = getTargetSpreadsheet();
  let sheet = ss.getSheetByName(tabName);
  const existedBefore = Boolean(sheet);

  if (!sheet && !dryRun) {
    sheet = ss.insertSheet(tabName);
  }

  let headersWrittenOrMigrated = false;
  if (!dryRun) {
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
      headersWrittenOrMigrated = true;
    } else {
      const migrationState = { changed: false };
      migrateAndEnsureFollowUpHeaders_(sheet, migrationState);
      if (migrationState.changed) {
        headersWrittenOrMigrated = true;
      }
    }
  }

  const headerToCol =
    sheet && sheet.getLastRow() > 0 ? readSheetHeaderIndexMap_(sheet) : Object.create(null);
  const statusCol = headerToCol[normalizeSheetHeader_('Status')] || 1;
  const companyCol = headerToCol[normalizeSheetHeader_('Company / Entity')] || 2;
  const categoryCol = headerToCol[normalizeSheetHeader_('Category')] || 3;
  const emailCol = headerToCol[normalizeSheetHeader_('Recipient Email')] || 4;
  const fallbackChannelCol = headerToCol[normalizeSheetHeader_('Fallback Channel')] || 5;
  const fallbackUrlCol = headerToCol[normalizeSheetHeader_('Fallback URL / Handle')] || 6;
  const subjectCol = headerToCol[normalizeSheetHeader_('Subject')] || 7;
  const bodyCol = headerToCol[normalizeSheetHeader_('Email Body')] || 8;

  const existingData = sheet && sheet.getLastRow() > 0 ? sheet.getDataRange().getValues() : [];
  const existingByKey = new Map();
  const registerEntryKeys = (keys, entry) => {
    for (let k = 0; k < keys.length; k++) {
      if (keys[k] && !existingByKey.has(keys[k])) {
        existingByKey.set(keys[k], entry);
      }
    }
  };
  const findExistingEntry = (keys) => {
    for (let k = 0; k < keys.length; k++) {
      if (keys[k] && existingByKey.has(keys[k])) {
        return existingByKey.get(keys[k]);
      }
    }
    return null;
  };

  for (let r = 1; r < existingData.length; r++) {
    const row = existingData[r];
    const keys = getLeadIdentityKeys(
      row[emailCol - 1],
      row[fallbackUrlCol - 1],
      row[companyCol - 1]
    );
    if (keys.length > 0) {
      registerEntryKeys(keys, { rowIndex: r + 1, row: row });
    }
  }

  const rowsToAppend = [];
  const pendingCellUpdates = [];
  let added = 0;
  let updated = 0;
  let preserved = 0;

  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];
    const keys = getLeadIdentityKeys(lead.email, lead.fallbackUrl, lead.company);
    const existing = findExistingEntry(keys);

    if (!existing) {
      const normalizedLeadStatus = String(lead.status || '')
        .trim()
        .toUpperCase();
      const initialStatus =
        normalizedLeadStatus && STATUS_OPTIONS.indexOf(normalizedLeadStatus) !== -1
          ? normalizedLeadStatus
          : lead.email
            ? 'READY'
            : 'NEEDS_FALLBACK';
      const sanitizedNewRow = buildOutreachRowFromHeaderMap_(
        headerToCol,
        {
          status: initialStatus,
          company: lead.company || '',
          category: lead.category || '',
          email: lead.email || '',
          fallbackChannel: lead.fallbackChannel || '',
          fallbackUrl: lead.fallbackUrl || '',
          subject: lead.subject || '',
          body: lead.body || '',
          sentTimestamp: '',
          notes: '',
          threadId: '',
          followupStage: '',
          nextActionDate: '',
        },
        HEADERS.length
      );
      rowsToAppend.push(sanitizedNewRow);
      registerEntryKeys(keys, { rowIndex: -1, row: sanitizedNewRow });
      added++;
      continue;
    }

    registerEntryKeys(keys, existing);

    const currentStatus = String(existing.row[statusCol - 1] || '')
      .trim()
      .toUpperCase();
    if (REFRESHABLE_SETUP_STATUSES.indexOf(currentStatus) === -1) {
      preserved++;
      continue;
    }

    const normalizedLeadStatus = String(lead.status || '')
      .trim()
      .toUpperCase();
    const shouldDowngradeStatus =
      normalizedLeadStatus === 'NEEDS_FALLBACK' && currentStatus !== 'NEEDS_FALLBACK';

    const currentCompany = String(existing.row[companyCol - 1] || '');
    const nextCompany = sanitizeCellValue(lead.company || '');
    const shouldRefreshCompany = shouldRefreshSetupCompany_(currentCompany, nextCompany);
    const nextCategory = sanitizeCellValue(lead.category || '');
    const nextFallbackChannel = sanitizeCellValue(lead.fallbackChannel || '');
    const nextFallbackUrl = sanitizeCellValue(lead.fallbackUrl || '');
    const nextSubject = sanitizeCellValue(lead.subject || '');
    const nextBody = sanitizeCellValue(lead.body || '');

    const hasChanges =
      shouldDowngradeStatus ||
      shouldRefreshCompany ||
      String(existing.row[categoryCol - 1] || '') !== String(nextCategory) ||
      String(existing.row[fallbackChannelCol - 1] || '') !== String(nextFallbackChannel) ||
      String(existing.row[fallbackUrlCol - 1] || '') !== String(nextFallbackUrl) ||
      String(existing.row[subjectCol - 1] || '') !== String(nextSubject) ||
      String(existing.row[bodyCol - 1] || '') !== String(nextBody);

    if (hasChanges && existing.rowIndex > 1) {
      if (!dryRun) {
        if (shouldDowngradeStatus) {
          pendingCellUpdates.push({
            rowIndex: existing.rowIndex,
            col: statusCol,
            value: 'NEEDS_FALLBACK',
          });
          existing.row[statusCol - 1] = 'NEEDS_FALLBACK';
        }
        if (shouldRefreshCompany) {
          pendingCellUpdates.push({
            rowIndex: existing.rowIndex,
            col: companyCol,
            value: nextCompany,
          });
          existing.row[companyCol - 1] = nextCompany;
        }
        pendingCellUpdates.push(
          { rowIndex: existing.rowIndex, col: categoryCol, value: nextCategory },
          { rowIndex: existing.rowIndex, col: fallbackChannelCol, value: nextFallbackChannel },
          { rowIndex: existing.rowIndex, col: fallbackUrlCol, value: nextFallbackUrl },
          { rowIndex: existing.rowIndex, col: subjectCol, value: nextSubject },
          { rowIndex: existing.rowIndex, col: bodyCol, value: nextBody }
        );
        existing.row[categoryCol - 1] = nextCategory;
        existing.row[fallbackChannelCol - 1] = nextFallbackChannel;
        existing.row[fallbackUrlCol - 1] = nextFallbackUrl;
        existing.row[subjectCol - 1] = nextSubject;
        existing.row[bodyCol - 1] = nextBody;
      }
      updated++;
    } else {
      preserved++;
    }
  }

  if (!dryRun) {
    if (pendingCellUpdates.length > 0) {
      writeSparseCellUpdatesBatched_(sheet, pendingCellUpdates);
    }

    let appendedStartRow = null;
    if (rowsToAppend.length > 0) {
      appendedStartRow = Math.max(sheet.getLastRow(), 1) + 1;
      sheet
        .getRange(appendedStartRow, 1, rowsToAppend.length, rowsToAppend[0].length)
        .setValues(rowsToAppend);
    }

    const shouldFormatTab = !existedBefore || headersWrittenOrMigrated || opts.forceFormat === true;

    if (shouldFormatTab) {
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
      sheet
        .getRange(2, statusCol, Math.max(sheet.getLastRow() - 1, 1), 1)
        .setDataValidation(statusRule);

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
      const followUpCols = resolveFollowUpColumns_(sheet);
      if (followUpCols.threadIdCol) {
        sheet.setColumnWidth(followUpCols.threadIdCol, 180); // Thread ID
      }
      if (followUpCols.followupStageCol) {
        sheet.setColumnWidth(followUpCols.followupStageCol, 120); // Follow-Up Stage
      }
      if (followUpCols.nextActionDateCol) {
        sheet.setColumnWidth(followUpCols.nextActionDateCol, 140); // Next Action Date
      }
    } else if (appendedStartRow !== null && rowsToAppend.length > 0) {
      // Existing formatted tab with appended rows: apply status validation only to new rows
      const statusRule = SpreadsheetApp.newDataValidation()
        .requireValueInList(STATUS_OPTIONS, true)
        .build();
      sheet
        .getRange(appendedStartRow, statusCol, rowsToAppend.length, 1)
        .setDataValidation(statusRule);
    }

    if (opts.skipFlush !== true) {
      safeSpreadsheetFlush();
    }
  }

  const summaryLine =
    'Tab ' +
    tabName +
    (dryRun ? ' dry-run preview: ' : ' synced: ') +
    'added=' +
    added +
    ', updated=' +
    updated +
    ', preserved=' +
    preserved +
    ' (total leads=' +
    leads.length +
    ').';
  Logger.log(summaryLine);

  const suppressAlert = Boolean(opts.suppressAlert === true) || dryRun;
  if (!suppressAlert) {
    showUiAlertIfAvailable(
      'Sync Complete — ' + tabName,
      formatSetupTabAlertBody_({
        totalLeads: leads.length,
        added: added,
        updated: updated,
        preserved: preserved,
      })
    );
  }

  return {
    tabName: tabName,
    dryRun: dryRun,
    tabCreated: !existedBefore,
    totalLeads: leads.length,
    added: added,
    updated: updated,
    preserved: preserved,
  };
}

/**
 * Returns true when an existing unsent row's company label should be refreshed from the curated
 * catalog during setupSheetTab (empty, placeholder "Partner", freemail provider, or generic title).
 */
function shouldRefreshSetupCompany_(currentCompany, nextCompany) {
  const next = String(nextCompany || '').trim();
  if (!next) return false;
  const current = String(currentCompany || '')
    .replace(/^'/, '')
    .trim();
  if (current === next) return false;
  if (!current) return true;
  if (current.toLowerCase() === 'partner') return true;
  if (isFreemailBrandLabel_(current)) return true;
  if (looksLikeMarketingTagline_(current)) return true;
  return false;
}

function formatSetupTabAlertBody_(result) {
  return (
    'Added: ' +
    result.added +
    '\nUpdated (READY/PENDING_REVIEW): ' +
    result.updated +
    '\nPreserved: ' +
    result.preserved +
    '\nTotal leads in catalog: ' +
    result.totalLeads
  );
}

function runInteractiveSetupOutreachTab_(runnerName, contextLabel, tabName, leads) {
  const lockedResult = {
    tabName: tabName,
    tabCreated: false,
    added: 0,
    updated: 0,
    preserved: 0,
    totalLeads: Array.isArray(leads) ? leads.length : 0,
    locked: true,
    skipped: true,
    stoppedReason: 'locked',
  };
  const result = withOutreachExclusiveMutationLock_(
    {
      runner: runnerName,
      contextLabel: contextLabel,
      lockWaitMs: INGEST_LOCK_WAIT_MS,
      throwOnLocked: false,
      showAlert: true,
      lockedLogMessage:
        runnerName + ' skipped: OUTREACH_SEND_LEASE is currently held by an active send run.',
      lockedAlertTitle: 'Sync omitido — Envío activo',
      lockedAlertBody:
        'Hay un envío de outreach activo en este momento. Espera a que termine y vuelve a sincronizar la pestaña ' +
        tabName +
        '.',
      lockedResult: lockedResult,
    },
    () => setupSheetTab(tabName, leads, { suppressAlert: true, skipFlush: true })
  );
  if (result && !result.locked) {
    showUiAlertIfAvailable('Sync Complete — ' + result.tabName, formatSetupTabAlertBody_(result));
  }
  return result;
}

function setupSpanishOutreachTab() {
  return runInteractiveSetupOutreachTab_(
    'setupSpanishOutreachTab',
    'setup Spanish outreach tab',
    OUTREACH_TAB_ES,
    SPANISH_LEADS
  );
}

function setupEnglishOutreachTab() {
  return runInteractiveSetupOutreachTab_(
    'setupEnglishOutreachTab',
    'setup English outreach tab',
    OUTREACH_TAB_EN,
    ENGLISH_LEADS
  );
}

function setupPortugueseOutreachTab() {
  return runInteractiveSetupOutreachTab_(
    'setupPortugueseOutreachTab',
    'setup Portuguese outreach tab',
    OUTREACH_TAB_PT,
    PORTUGUESE_LEADS
  );
}

/**
 * Returns true when a cell value looks like an outreach email body (multi-line text,
 * greeting prefix, or long prose) rather than a fallback URL/handle or short note.
 */
function looksLikeEmailBodyCell_(value) {
  if (value instanceof Date) return false;
  const s = String(value || '').trim();
  if (!s) return false;
  if (/^https?:\/\/\S+$/i.test(s)) return false;
  if (/^@[\w.-]+$/i.test(s)) return false;
  if (/^https?:\/\/\S+\s*\((?:Twitter|LinkedIn|X|Instagram):[^)]+\)$/i.test(s)) return false;
  if (s.indexOf('\n') !== -1) return true;
  if (/^(hola|hi|hello|dear|buenas|estimad[oa]s?)\b/i.test(s)) return true;
  if (s.length >= 120 && /\s/.test(s)) return true;
  return false;
}

/**
 * Returns true when a cell value is a Date instance or ISO-like timestamp string.
 */
function looksLikeTimestampCell_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return true;
  const s = String(value || '').trim();
  if (!s) return false;
  return /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?$/i.test(s);
}

/**
 * Returns true when a cell value looks like a canonical short Fallback Channel label.
 */
function looksLikeFallbackChannelCell_(value) {
  const s = String(value || '').trim();
  if (!s) return true;
  if (s.length > 40) return false;
  return /^(x\s*dm|twitter\s*dm|instagram\s*dm|linkedin|web\s*form|web\s*publicidad|apple\s*podcasts|spotify|youtube|facebook|tiktok|email|contact\s*form|dm|podcast)/i.test(
    s
  );
}

/**
 * Detects whether a row follows the legacy 8-column outreach shape (E=Subject, F=Email Body,
 * G=Sent Timestamp, H=Notes / Log) rather than the canonical 10/13-column layout
 * (E=Fallback Channel, F=Fallback URL / Handle, G=Subject, H=Email Body, I=Sent Timestamp, J=Notes / Log).
 */
function isLegacy8ColOutreachRow_(row) {
  if (!Array.isArray(row)) return false;
  const colE = row[4];
  const colF = row[5];
  const colG = row[6];
  const colH = row[7];

  // Canonical rows already have Email Body in col H (index 7).
  if (looksLikeEmailBodyCell_(colH)) {
    return false;
  }

  const eStr = String(colE || '').trim();
  const fStr = String(colF || '').trim();
  const gStr = String(colG || '').trim();
  const hStr = String(colH || '').trim();

  if (!eStr || !fStr) return false;

  // Primary signature: Col F holds an email body (multi-line / greeting / long prose)
  // while Col E holds a subject.
  if (
    looksLikeEmailBodyCell_(colF) &&
    (!looksLikeFallbackChannelCell_(colE) ||
      eStr.length > 25 ||
      looksLikeTimestampCell_(colG) ||
      gStr === '')
  ) {
    return true;
  }

  // Secondary signature for short single-line legacy bodies: Col F is not a URL/handle
  // and Col G is a timestamp (or blank with legacy notes in Col H).
  const fLooksLikeUrlOrHandle = /^https?:\/\//i.test(fStr) || /^@[\w.-]+$/i.test(fStr);
  if (!fLooksLikeUrlOrHandle && !looksLikeFallbackChannelCell_(colE)) {
    if (looksLikeTimestampCell_(colG) || (gStr === '' && hStr !== '')) {
      return true;
    }
  }

  return false;
}

/**
 * Extracts a bare partner domain from an auto-discovery/prospector note such as
 * "Auto-discovered (...) from example.com — No verified public email".
 */
function extractDomainFromOutreachNotes_(notes) {
  const s = String(notes || '').trim();
  if (!s) return '';
  const match = s.match(/\b(?:from|desde)\s+(?:https?:\/\/)?([a-z0-9.-]+\.[a-z]{2,63})\b/i);
  if (!match || !match[1]) return '';
  const host = normalizeHostForComparison(match[1]);
  if (!host || isFreemailDomain_(host) || isSharedFallbackPlatformDomain_(host)) {
    return '';
  }
  return host;
}

/**
 * Computes a deterministic sort tuple for choosing the authoritative canonical row
 * within a duplicate partner group (lower rank = higher priority to keep).
 */
function getDuplicateCanonicalRank_(entry) {
  const status = String(entry.row[0] || '')
    .trim()
    .toUpperCase();
  const statusOrder = {
    REPLIED: 0,
    UNSUBSCRIBED: 1,
    SENT: 2,
    FALLBACK_SENT: 3,
    BOUNCED: 4,
    SENDING: 5,
    READY: 6,
    PENDING_REVIEW: 7,
    NEEDS_FALLBACK: 8,
    ERROR: 9,
    SKIP: 10,
  };
  const priority = Object.prototype.hasOwnProperty.call(statusOrder, status)
    ? statusOrder[status]
    : 11;

  let tsMs = Number.MAX_SAFE_INTEGER;
  const rawTs = entry.row[8];
  if (rawTs instanceof Date && !isNaN(rawTs.getTime())) {
    tsMs = rawTs.getTime();
  } else if (rawTs) {
    const parsed = Date.parse(String(rawTs).trim());
    if (!isNaN(parsed)) {
      tsMs = parsed;
    }
  }

  return { priority: priority, tsMs: tsMs, rowIndex: entry.rowIndex };
}

/**
 * Menu wrapper: previews legacy Spanish outreach schema repair in dry-run mode (zero writes).
 */
function repairLegacySpanishOutreachSchemaDryRun() {
  return repairLegacySpanishOutreachSchema({ dryRun: true });
}

/**
 * Idempotently upgrades the Outreach - Spanish sheet from the legacy 8-column header to the
 * canonical 13-column HEADERS layout, shifts legacy 8-column rows (E..H -> G..J) while leaving
 * already-aligned canonical rows untouched, preserves cols K..M and attribution cols N..R,
 * and reconciles duplicate partner rows by marking superseded entries SKIP with audit notes.
 *
 * @param {Object=} options
 * @param {boolean=} options.dryRun When true, computes and returns the repair plan with zero writes.
 * @param {string=} options.tabName Target outreach tab name (defaults to OUTREACH_TAB_ES).
 * @param {boolean=} options.suppressAlert When true, suppresses the interactive Sheets UI alert.
 */
function repairLegacySpanishOutreachSchema(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const dryRun = Boolean(opts.dryRun);
  const tabName = String(opts.tabName || OUTREACH_TAB_ES).trim() || OUTREACH_TAB_ES;
  const suppressAlert = Boolean(opts.suppressAlert);
  const skipLock = opts.skipLock === true;

  const executeRepair = () => {
    const ss = getTargetSpreadsheet();
    const sheet = ss.getSheetByName(tabName);
    if (!sheet || sheet.getLastRow() === 0) {
      return {
        dryRun: dryRun,
        tabName: tabName,
        found: false,
        headerMigrated: false,
        shiftedRows: [],
        untouchedRows: [],
        reconciledDuplicates: [],
        totalMutations: 0,
      };
    }

    let data = sheet.getDataRange().getValues();
    const headerRow = data[0] || [];
    let headerNeedsMigration = false;
    for (let c = 0; c < HEADERS.length; c++) {
      if (normalizeSheetHeader_(headerRow[c]) !== normalizeSheetHeader_(HEADERS[c])) {
        headerNeedsMigration = true;
        break;
      }
    }

    if (!dryRun && headerNeedsMigration) {
      migrateAndEnsureFollowUpHeaders_(sheet);
      data = sheet.getDataRange().getValues();
    }

    const shiftedRows = [];
    const untouchedRows = [];
    const workingRows = [];

    for (let r = 1; r < data.length; r++) {
      const rowIndex = r + 1;
      const row = data[r].slice();
      while (row.length < HEADERS.length) {
        row.push('');
      }
      const originalStatusRaw = row[0];
      let rowShifted = false;

      if (isLegacy8ColOutreachRow_(row)) {
        const subject = row[4];
        const emailBody = row[5];
        const sentTimestamp = row[6];
        const legacyNotes = row[7];
        const existingSentTimestamp = row[8];
        const existingNotes = row[9];

        const currentStatus = String(row[0] || '')
          .trim()
          .toUpperCase();
        const existingNotesStr = String(existingNotes || '').trim();
        const legacyNotesStr = String(legacyNotes || '').trim();
        const wasBlankSubjectError =
          currentStatus === 'ERROR' && /blocked send:\s*blank email/i.test(existingNotesStr);

        let newStatus = row[0];
        let newNotes = legacyNotesStr;
        if (wasBlankSubjectError) {
          if (
            String(row[3] || '')
              .trim()
              .indexOf('@') !== -1 &&
            String(subject || '').trim() &&
            String(emailBody || '').trim()
          ) {
            newStatus = 'READY';
          }
        } else if (
          existingNotesStr &&
          existingNotesStr !== legacyNotesStr &&
          !/blocked send:\s*blank email/i.test(existingNotesStr)
        ) {
          newNotes = legacyNotesStr ? legacyNotesStr + ' | ' + existingNotesStr : existingNotesStr;
        }

        const newSentTimestamp =
          sentTimestamp !== '' && sentTimestamp !== null && sentTimestamp !== undefined
            ? sentTimestamp
            : existingSentTimestamp;

        const extractedDomain =
          extractDomainFromOutreachNotes_(legacyNotesStr) || extractNonFreemailDomain_(row[3], '');
        const newFallbackChannel = extractedDomain ? 'Web Form / Direct' : '';
        const newFallbackUrl = extractedDomain ? 'https://' + extractedDomain : '';

        row[0] = newStatus;
        row[4] = sanitizeCellValue(newFallbackChannel);
        row[5] = sanitizeCellValue(newFallbackUrl);
        row[6] = subject;
        row[7] = emailBody;
        row[8] = newSentTimestamp;
        row[9] = sanitizeCellValue(newNotes);

        rowShifted = true;
        shiftedRows.push(rowIndex);
      } else {
        untouchedRows.push(rowIndex);
      }

      workingRows.push({
        rowIndex: rowIndex,
        row: row,
        originalStatusRaw: originalStatusRaw,
        rowShifted: rowShifted,
        duplicateReconciled: false,
        clearNextActionDate: false,
      });
    }

    // Group rows that share any partner identity key (exact email, non-freemail domain,
    // or normalized company name) via union-find so transitive matches reconcile cleanly.
    const parent = [];
    for (let i = 0; i < workingRows.length; i++) {
      parent.push(i);
    }
    const findRoot = (x) => {
      let curr = x;
      while (parent[curr] !== curr) {
        parent[curr] = parent[parent[curr]];
        curr = parent[curr];
      }
      return curr;
    };
    const unionRoots = (a, b) => {
      const ra = findRoot(a);
      const rb = findRoot(b);
      if (ra !== rb) {
        parent[rb] = ra;
      }
    };

    const keyToFirstIdx = new Map();
    for (let i = 0; i < workingRows.length; i++) {
      const row = workingRows[i].row;
      const keys = getLeadIdentityKeys(row[3], row[5], row[1]);
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        if (!key) continue;
        if (keyToFirstIdx.has(key)) {
          unionRoots(keyToFirstIdx.get(key), i);
        } else {
          keyToFirstIdx.set(key, i);
        }
      }
    }

    const groupsByRoot = new Map();
    for (let i = 0; i < workingRows.length; i++) {
      const root = findRoot(i);
      if (!groupsByRoot.has(root)) {
        groupsByRoot.set(root, []);
      }
      groupsByRoot.get(root).push(workingRows[i]);
    }

    const reconciledDuplicates = [];
    groupsByRoot.forEach((members) => {
      if (members.length <= 1) return;
      members.sort((a, b) => {
        const ra = getDuplicateCanonicalRank_(a);
        const rb = getDuplicateCanonicalRank_(b);
        if (ra.priority !== rb.priority) return ra.priority - rb.priority;
        if (ra.tsMs !== rb.tsMs) return ra.tsMs - rb.tsMs;
        return ra.rowIndex - rb.rowIndex;
      });

      const canonical = members[0];
      const canonicalCompany = String(canonical.row[1] || '').trim();

      for (let m = 1; m < members.length; m++) {
        const dup = members[m];
        const dupStatus = String(dup.row[0] || '')
          .trim()
          .toUpperCase();
        const dupNotes = String(dup.row[9] || '').trim();
        const dupNextAction = String(dup.row[12] || '').trim();

        if (
          dupStatus === 'SKIP' &&
          dupNotes.indexOf('Duplicate partner reconciled') !== -1 &&
          dupNextAction === ''
        ) {
          continue;
        }

        const reconcileNote =
          'Duplicate partner reconciled (superseded by row ' +
          canonical.rowIndex +
          (canonicalCompany ? ' — ' + canonicalCompany : '') +
          '; prior status: ' +
          (dupStatus || 'BLANK') +
          ')';
        const mergedNotes = sanitizeCellValue(
          dupNotes ? dupNotes + ' | ' + reconcileNote : reconcileNote
        );

        dup.row[0] = 'SKIP';
        dup.row[9] = mergedNotes;
        if (dupNextAction !== '') {
          dup.row[12] = '';
          dup.clearNextActionDate = true;
        }
        dup.duplicateReconciled = true;

        reconciledDuplicates.push({
          rowIndex: dup.rowIndex,
          canonicalRowIndex: canonical.rowIndex,
          company: String(dup.row[1] || '').trim(),
          canonicalCompany: canonicalCompany,
          email: String(dup.row[3] || '').trim(),
          previousStatus: dupStatus,
          newStatus: 'SKIP',
        });
      }
    });

    const totalMutations =
      (headerNeedsMigration ? 1 : 0) + shiftedRows.length + reconciledDuplicates.length;

    if (!dryRun && totalMutations > 0) {
      for (let i = 0; i < workingRows.length; i++) {
        const entry = workingRows[i];
        if (entry.rowShifted) {
          sheet.getRange(entry.rowIndex, 5, 1, 6).setValues([entry.row.slice(4, 10)]);
          if (entry.row[0] !== entry.originalStatusRaw) {
            sheet.getRange(entry.rowIndex, 1).setValue(entry.row[0]);
          }
          if (entry.clearNextActionDate) {
            sheet.getRange(entry.rowIndex, COL_NEXT_ACTION_DATE).setValue('');
          }
        } else if (entry.duplicateReconciled) {
          const updates = [
            { col: 1, value: 'SKIP' },
            { col: 10, value: entry.row[9] },
          ];
          if (entry.clearNextActionDate) {
            updates.push({ col: COL_NEXT_ACTION_DATE, value: '' });
          }
          writeRowCellsBatched_(sheet, entry.rowIndex, updates);
        }
      }
    }

    return {
      dryRun: dryRun,
      tabName: tabName,
      found: true,
      headerMigrated: headerNeedsMigration,
      shiftedRows: shiftedRows,
      untouchedRows: untouchedRows,
      reconciledDuplicates: reconciledDuplicates,
      totalMutations: totalMutations,
    };
  };

  const lockedResult = {
    dryRun: false,
    tabName: tabName,
    found: false,
    headerMigrated: false,
    shiftedRows: [],
    untouchedRows: [],
    reconciledDuplicates: [],
    totalMutations: 0,
    locked: true,
    skipped: true,
    stoppedReason: 'locked',
  };

  const result =
    dryRun || skipLock
      ? executeRepair()
      : withOutreachExclusiveMutationLock_(
          {
            runner: 'repairLegacySpanishOutreachSchema',
            contextLabel: 'repair legacy Spanish outreach schema',
            lockWaitMs: INGEST_LOCK_WAIT_MS,
            throwOnLocked: Boolean(opts.throwOnLocked),
            showAlert: !suppressAlert,
            lockedLogMessage:
              'repairLegacySpanishOutreachSchema skipped: OUTREACH_SEND_LEASE is currently held by an active send run.',
            lockedErrorMessage:
              'Could not acquire OUTREACH_SEND_LEASE for repair legacy Spanish outreach schema; an outreach send batch is active, retry shortly',
            lockedAlertTitle: 'Reparación omitida — Envío activo',
            lockedAlertBody:
              'Hay un envío de outreach activo en este momento. Espera a que termine y vuelve a intentar la reparación de esquema.',
            lockedResult: lockedResult,
          },
          executeRepair
        );

  if (!suppressAlert && !(result && result.locked)) {
    const modeLabel = dryRun ? 'Dry-Run Preview' : 'Repair Complete';
    showUiAlertIfAvailable(
      modeLabel + ' — ' + result.tabName,
      'Header migrated: ' +
        (result.headerMigrated ? 'Yes' : 'No') +
        '\nLegacy rows shifted: ' +
        result.shiftedRows.length +
        '\nCanonical rows untouched: ' +
        result.untouchedRows.length +
        '\nDuplicate partners reconciled: ' +
        result.reconciledDuplicates.length +
        '\nTotal mutations: ' +
        result.totalMutations
    );
  }

  return result;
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
    '¿En qué idioma quieres redactar las propuestas para estos dominios?\nEscribe ES (Español), EN (Inglés) o PT (Portugués):',
    ui.ButtonSet.OK_CANCEL
  );
  if (langResponse.getSelectedButton() !== ui.Button.OK) return;
  const lang = resolveOutreachLanguage_(langResponse.getResponseText());

  const rawDomains = text.split(/[\n,;]+/);
  const domains = rawDomains.map((raw) => raw.trim()).filter(Boolean);
  const startTimeMs = Date.now();
  let addedCount = 0;
  const duplicateDomains = [];
  const errors = [];
  const skippedTimeoutDomains = [];

  for (let i = 0; i < domains.length; i++) {
    const d = domains[i];
    if (Date.now() - startTimeMs >= MAX_EXECUTION_MS) {
      for (let j = i; j < domains.length; j++) {
        skippedTimeoutDomains.push(domains[j]);
      }
      break;
    }
    try {
      const res = prospectAndAddDomain(d, lang, startTimeMs);
      if (res && res.timedOut) {
        for (let j = i; j < domains.length; j++) {
          skippedTimeoutDomains.push(domains[j]);
        }
        break;
      }
      if (res && res.success) {
        addedCount++;
      } else if (res && res.duplicate) {
        duplicateDomains.push(res.domain || d);
      }
    } catch (err) {
      errors.push(d + ' (' + (err.message || String(err)) + ')');
    }
  }

  const tabName = getOutreachTabForLanguage_(lang);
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
  if (skippedTimeoutDomains.length > 0) {
    summaryMsg +=
      '\n\n⏱️ Límite de tiempo alcanzado; se omitieron ' +
      skippedTimeoutDomains.length +
      ' dominios sin procesar:\n- ' +
      skippedTimeoutDomains.join('\n- ');
  }
  if (errors.length > 0) {
    summaryMsg += '\n\n⚠️ No se pudieron analizar:\n- ' + errors.join('\n- ');
  }
  ui.alert('Resultado de Auto-Prospección', summaryMsg, ui.ButtonSet.OK);
  return {
    addedCount: addedCount,
    duplicateDomains: duplicateDomains,
    skippedTimeoutDomains: skippedTimeoutDomains,
    errors: errors,
    timedOut: skippedTimeoutDomains.length > 0,
  };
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
function prospectAndAddDomain(rawDomain, langOrIsSpanish, startTimeMs) {
  const effectiveStartTimeMs =
    typeof startTimeMs === 'number' && Number.isFinite(startTimeMs) ? startTimeMs : Date.now();
  const lang = resolveOutreachLanguage_(langOrIsSpanish);
  const domain = validateAndNormalizeDomain(rawDomain);

  if (isKnownParkedOrRetiredDomain_(domain)) {
    return { success: false, parked: true, domain: domain };
  }
  if (isBlockedProspectDomain(domain)) {
    return { success: false, blocked: true, domain: domain };
  }

  const ss = getTargetSpreadsheet();
  const tabName = getOutreachTabForLanguage_(lang);

  // Prevent duplicates across both Spanish and English tabs before any HTTP call
  if (isDomainDuplicateAcrossTabs(ss, domain)) {
    return { success: false, duplicate: true, domain: domain };
  }

  if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
    return { success: false, timedOut: true, reason: 'time_limit', domain: domain };
  }

  // 1. Fetch Homepage (following bounded same-site redirects with followRedirects: false)
  let html = '';
  let canonicalBaseUrl = 'https://' + domain;
  const homeHeaders = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' };
  try {
    const homeFetch = fetchWithBoundedSameSiteRedirects(
      canonicalBaseUrl,
      domain,
      { headers: homeHeaders },
      MAX_REDIRECT_HOPS,
      effectiveStartTimeMs
    );
    if (homeFetch.abortedReason === 'time_limit') {
      return { success: false, timedOut: true, reason: 'time_limit', domain: domain };
    }
    if (homeFetch.baseUrl) {
      canonicalBaseUrl = homeFetch.baseUrl;
    }
    if (homeFetch.response && homeFetch.statusCode === 200) {
      html = homeFetch.response.getContentText() || '';
    }
  } catch (e) {
    if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
      return { success: false, timedOut: true, reason: 'time_limit', domain: domain };
    }
    try {
      const httpHomeFetch = fetchWithBoundedSameSiteRedirects(
        'http://' + domain,
        domain,
        {},
        MAX_REDIRECT_HOPS,
        effectiveStartTimeMs
      );
      if (httpHomeFetch.abortedReason === 'time_limit') {
        return { success: false, timedOut: true, reason: 'time_limit', domain: domain };
      }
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
    if (!isBlockedPrimaryEmail(em) && !cleanEmails.includes(em)) {
      cleanEmails.push(em);
    }
  });

  // 2. Fetch Contact subpage only if homepage scraping found no valid emails
  let fallbackFormUrl = '';
  const subpages =
    lang === 'pt'
      ? ['contato', 'fale-conosco', 'contact', 'sobre', 'about', 'anuncie', 'publicidade']
      : lang === 'es'
        ? ['contacto', 'contact', 'acerca', 'about', 'publicidad', 'aviso-legal']
        : ['contact', 'contact-us', 'about', 'about-us', 'advertise'];

  if (cleanEmails.length === 0) {
    for (let s = 0; s < subpages.length; s++) {
      if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
        return { success: false, timedOut: true, reason: 'time_limit', domain: domain };
      }
      const subUrl = canonicalBaseUrl + '/' + subpages[s];
      try {
        const subFetch = fetchWithBoundedSameSiteRedirects(
          subUrl,
          domain,
          { headers: { 'User-Agent': 'Mozilla/5.0' } },
          MAX_REDIRECT_HOPS,
          effectiveStartTimeMs
        );
        if (subFetch.abortedReason === 'time_limit') {
          return { success: false, timedOut: true, reason: 'time_limit', domain: domain };
        }
        if (subFetch.response && subFetch.statusCode === 200) {
          fallbackFormUrl = subFetch.finalUrl || subUrl;
          const subHtml = subFetch.response.getContentText() || '';
          const subMatches = subHtml.match(emailRegex) || [];
          subMatches.forEach((e) => {
            const em = e.toLowerCase().trim();
            if (!isBlockedPrimaryEmail(em) && !cleanEmails.includes(em)) {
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
        e.includes('contato') ||
        e.includes('info') ||
        e.includes('partner') ||
        e.includes('parceria') ||
        e.includes('sales') ||
        e.includes('redaccion') ||
        e.includes('redacao')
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
  const detectedCategory = detectProspectCategory(domain, company, html, lang);
  const pitch = buildDynamicOutreachPitch({
    company: company,
    domain: domain,
    categoryKey: detectedCategory.key,
    language: lang,
  });
  const subject = pitch.subject;
  const body = pitch.body;

  const initialStatus = primaryEmail ? 'PENDING_REVIEW' : 'NEEDS_FALLBACK';
  const notesLog = primaryEmail
    ? 'Auto-prospectado desde ' + domain + ' (Pendiente de revisión)'
    : 'Auto-prospectado desde ' +
      domain +
      ' — Sin email público detectado. Requiere contacto manual (Fallback Channel)';

  return withOutreachWriteLock_(INGEST_LOCK_WAIT_MS, 'prospect domain write', () => {
    const prospectSnapshot = loadOutreachProspectSnapshot_(ss);
    const checkWriteConflicts = () => {
      // Re-check duplicates inside the lock to prevent concurrent duplicate appends
      if (isDomainDuplicateAcrossTabs(ss, domain, prospectSnapshot)) {
        return { success: false, duplicate: true, domain: domain };
      }
      const suppressedRecipients = buildSuppressedRecipientsMap(ss, prospectSnapshot);
      if (
        findSuppressionMatch_(suppressedRecipients, {
          email: primaryEmail,
          fallbackUrl: 'https://' + domain,
          company: company,
        })
      ) {
        return { success: false, suppressed: true, email: primaryEmail, domain: domain };
      }
      if (primaryEmail) {
        const existingSnapshot = listExistingDomainsAndEmails(ss, prospectSnapshot);
        if (existingSnapshot.emails.indexOf(primaryEmail) !== -1) {
          return { success: false, duplicate: true, email: primaryEmail, domain: domain };
        }
      }
      return null;
    };

    const conflictBeforeSetup = checkWriteConflicts();
    if (conflictBeforeSetup) {
      return conflictBeforeSetup;
    }

    let targetTabEntry = prospectSnapshot.tabs[tabName] || null;
    let sheet = targetTabEntry ? targetTabEntry.sheet : ss.getSheetByName(tabName);
    let targetTabCreated = false;
    if (!sheet) {
      if (lang === 'pt')
        setupSheetTab(OUTREACH_TAB_PT, PORTUGUESE_LEADS, { suppressAlert: true, skipFlush: true });
      else if (lang === 'es')
        setupSheetTab(OUTREACH_TAB_ES, SPANISH_LEADS, { suppressAlert: true, skipFlush: true });
      else setupSheetTab(OUTREACH_TAB_EN, ENGLISH_LEADS, { suppressAlert: true, skipFlush: true });
      sheet = ss.getSheetByName(tabName);
      targetTabCreated = true;
      targetTabEntry = refreshOutreachProspectSnapshotTab_(prospectSnapshot, tabName, sheet);
      const conflictAfterSetup = checkWriteConflicts();
      if (conflictAfterSetup) {
        return conflictAfterSetup;
      }
    }

    let headerToCol;
    let rowWidth;
    if (!targetTabCreated && hasCompleteOutreachHeaders_(targetTabEntry)) {
      headerToCol = targetTabEntry.headerToCol;
      rowWidth = Math.max(targetTabEntry.rowWidth, HEADERS.length);
    } else {
      migrateAndEnsureFollowUpHeaders_(sheet);
      headerToCol = readSheetHeaderIndexMap_(sheet);
      rowWidth = Math.max(getSheetLastColumnSafe_(sheet), HEADERS.length);
    }
    const rowToAppend = buildOutreachRowFromHeaderMap_(
      headerToCol,
      {
        status: initialStatus,
        company: company,
        category: detectedCategory.label,
        email: primaryEmail,
        fallbackChannel: fallbackChannel,
        fallbackUrl: fallbackUrl,
        subject: subject,
        body: body,
        sentTimestamp: '',
        notes: notesLog,
        threadId: '',
        followupStage: '',
        nextActionDate: '',
      },
      rowWidth
    );
    sheet.appendRow(rowToAppend);

    // Apply status dropdown validation to newly appended row
    const lastRow = sheet.getLastRow();
    const statusCol = headerToCol[normalizeSheetHeader_('Status')] || 1;
    const statusRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(STATUS_OPTIONS, true)
      .build();
    sheet.getRange(lastRow, statusCol).setDataValidation(statusRule);

    return { success: true, company: company, email: primaryEmail, domain: domain };
  });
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
 * Returns true when `snapshot` is a lock-scoped single-pass prospect snapshot created by
 * `loadOutreachProspectSnapshot_`.
 */
function isOutreachProspectSnapshot_(snapshot) {
  return Boolean(
    snapshot && typeof snapshot === 'object' && snapshot.kind === 'prospect' && snapshot.tabs
  );
}

/**
 * Loads a single outreach tab once via standard SpreadsheetApp `getDataRange().getValues()`,
 * recording raw rows, normalized row-1 header map, and max row width for lock-scoped reuse.
 */
function loadOutreachProspectTabEntry_(sheet, tabName) {
  if (!sheet) return null;
  const rows = sheet.getDataRange().getValues() || [];
  const headerToCol = {};
  const headerRow = rows.length > 0 && Array.isArray(rows[0]) ? rows[0] : [];
  for (let i = 0; i < headerRow.length; i++) {
    const norm = normalizeSheetHeader_(headerRow[i]);
    if (norm && !headerToCol[norm]) {
      headerToCol[norm] = i + 1;
    }
  }
  let rowWidth = 0;
  for (let r = 0; r < rows.length; r++) {
    if (Array.isArray(rows[r]) && rows[r].length > rowWidth) {
      rowWidth = rows[r].length;
    }
  }
  return {
    tabName: tabName,
    sheet: sheet,
    rows: rows,
    headerToCol: headerToCol,
    rowWidth: rowWidth,
  };
}

/**
 * Reads each existing outreach tab in `ALL_OUTREACH_TABS` once via standard `SpreadsheetApp`
 * `getDataRange().getValues()` for lock-scoped reuse across prospecting conflict checks.
 */
function loadOutreachProspectSnapshot_(ss) {
  const spreadsheet = ss || getTargetSpreadsheet();
  const tabs = Object.create(null);
  for (let t = 0; t < ALL_OUTREACH_TABS.length; t++) {
    const tabName = ALL_OUTREACH_TABS[t];
    const sheet = spreadsheet.getSheetByName(tabName);
    if (!sheet) continue;
    tabs[tabName] = loadOutreachProspectTabEntry_(sheet, tabName);
  }
  return {
    kind: 'prospect',
    ss: spreadsheet,
    tabs: tabs,
  };
}

/**
 * Reloads only a single tab into an existing lock-scoped `prospectSnapshot`
 * (for example, after `setupSheetTab` creates a missing language tab).
 */
function refreshOutreachProspectSnapshotTab_(prospectSnapshot, tabName, sheet) {
  if (!isOutreachProspectSnapshot_(prospectSnapshot) || !tabName) {
    return null;
  }
  const targetSheet =
    sheet || (prospectSnapshot.ss ? prospectSnapshot.ss.getSheetByName(tabName) : null);
  if (!targetSheet) {
    delete prospectSnapshot.tabs[tabName];
    return null;
  }
  const entry = loadOutreachProspectTabEntry_(targetSheet, tabName);
  prospectSnapshot.tabs[tabName] = entry;
  return entry;
}

/**
 * Returns true when a cached prospect tab entry already contains all Fallback and FOLLOWUP_HEADERS
 * columns so `migrateAndEnsureFollowUpHeaders_` can be skipped without extra header reads.
 */
function hasCompleteOutreachHeaders_(tabEntry) {
  if (!tabEntry || !Array.isArray(tabEntry.rows) || tabEntry.rows.length === 0) {
    return false;
  }
  const headerToCol = tabEntry.headerToCol;
  if (!headerToCol || typeof headerToCol !== 'object') {
    return false;
  }
  if (
    !headerToCol[normalizeSheetHeader_('Fallback Channel')] ||
    !headerToCol[normalizeSheetHeader_('Fallback URL / Handle')]
  ) {
    return false;
  }
  for (let i = 0; i < FOLLOWUP_HEADERS.length; i++) {
    if (!headerToCol[normalizeSheetHeader_(FOLLOWUP_HEADERS[i])]) {
      return false;
    }
  }
  return true;
}

/**
 * Creates a per-run shared lightweight metadata snapshot container for outreach tabs.
 */
function createOutreachPipelineSnapshot_(ss) {
  return {
    ss: ss || getTargetSpreadsheet(),
    tabs: Object.create(null),
    stats: {
      tabLoads: 0,
    },
  };
}

/**
 * Resolves follow-up column indices from a header map.
 */
function resolveFollowUpColsFromHeaderMap_(headerToCol) {
  return {
    threadIdCol: headerToCol[normalizeSheetHeader_(FOLLOWUP_HEADERS[0])] || null,
    followupStageCol: headerToCol[normalizeSheetHeader_(FOLLOWUP_HEADERS[1])] || null,
    nextActionDateCol: headerToCol[normalizeSheetHeader_(FOLLOWUP_HEADERS[2])] || null,
  };
}

/**
 * Loads lightweight metadata for a single outreach tab using narrow SpreadsheetApp getRange() reads:
 * - Columns 1..4 (Status, Company / Entity, Category, Recipient Email)
 * - Column 7 (Subject) when present
 * - Columns 9..13 (Sent Timestamp, Notes / Log, Thread ID, Follow-Up Stage, Next Action Date) when present
 * Excludes column 8 (Email Body) and columns 14..18 (OUTREACH_ATTRIBUTION_HEADERS).
 * If a legacy/custom sheet places follow-up headers beyond column 13, only those follow-up columns are read.
 */
function loadOutreachTabMetadataSnapshot_(sheet, tabName) {
  const emptyFollowUpCols = {
    threadIdCol: null,
    followupStageCol: null,
    nextActionDateCol: null,
  };
  if (!sheet) {
    return {
      tabName,
      sheet: null,
      lastRow: 0,
      lastCol: 0,
      followUpCols: emptyFollowUpCols,
      rows: [],
      rowByIndex: Object.create(null),
    };
  }

  const lastRow = sheet.getLastRow();
  if (lastRow <= 0) {
    return {
      tabName,
      sheet,
      lastRow: 0,
      lastCol: 0,
      followUpCols: emptyFollowUpCols,
      rows: [],
      rowByIndex: Object.create(null),
    };
  }

  const lastCol =
    typeof sheet.getLastColumn === 'function' ? sheet.getLastColumn() : HEADERS.length;
  if (lastCol <= 0) {
    return {
      tabName,
      sheet,
      lastRow,
      lastCol: 0,
      followUpCols: emptyFollowUpCols,
      rows: [],
      rowByIndex: Object.create(null),
    };
  }

  const coreColCount = Math.min(6, lastCol);
  const coreValues = sheet.getRange(1, 1, lastRow, coreColCount).getValues() || [];
  const subjectValues = lastCol >= 7 ? sheet.getRange(1, 7, lastRow, 1).getValues() || [] : null;
  const tailColEnd = lastCol >= 9 ? Math.min(lastCol, 13) : 0;
  const tailValues =
    tailColEnd >= 9 ? sheet.getRange(1, 9, lastRow, tailColEnd - 9 + 1).getValues() || [] : null;

  const headerToCol = Object.create(null);
  const recordHeader = (rawHeader, colIdx) => {
    const norm = normalizeSheetHeader_(rawHeader);
    if (norm && !headerToCol[norm]) {
      headerToCol[norm] = colIdx;
    }
  };

  const coreHeaderRow = coreValues[0] || [];
  for (let c = 0; c < coreHeaderRow.length; c++) {
    recordHeader(coreHeaderRow[c], c + 1);
  }
  if (subjectValues && subjectValues[0]) {
    recordHeader(subjectValues[0][0], 7);
  }
  if (tailValues && tailValues[0]) {
    for (let c = 0; c < tailValues[0].length; c++) {
      recordHeader(tailValues[0][c], 9 + c);
    }
  }

  let followUpCols = resolveFollowUpColsFromHeaderMap_(headerToCol);

  // Only inspect headers beyond column 13 if follow-up headers were not all found in cols 1..13
  // (e.g., pre-PR-#475 or custom-ordered sheets where follow-up columns sit after attribution columns).
  if (
    lastCol > 13 &&
    (!followUpCols.threadIdCol || !followUpCols.followupStageCol || !followUpCols.nextActionDateCol)
  ) {
    const extraHeaderRow = sheet.getRange(1, 14, 1, lastCol - 13).getValues()[0] || [];
    for (let c = 0; c < extraHeaderRow.length; c++) {
      recordHeader(extraHeaderRow[c], 14 + c);
    }
    followUpCols = resolveFollowUpColsFromHeaderMap_(headerToCol);
  }

  // If any resolved follow-up column sits outside our already-fetched blocks, read only those columns.
  const extraColData = Object.create(null);
  if (lastRow > 1) {
    const extraCols = [];
    const candidateCols = [
      followUpCols.threadIdCol,
      followUpCols.followupStageCol,
      followUpCols.nextActionDateCol,
    ];
    for (let i = 0; i < candidateCols.length; i++) {
      const col = candidateCols[i];
      if (!col || col > lastCol) continue;
      const alreadyLoaded =
        col <= coreColCount ||
        (col === 7 && subjectValues !== null) ||
        (col >= 9 && col <= tailColEnd);
      if (!alreadyLoaded && extraCols.indexOf(col) === -1) {
        extraCols.push(col);
      }
    }
    extraCols.sort((a, b) => a - b);

    let idx = 0;
    while (idx < extraCols.length) {
      const startCol = extraCols[idx];
      let endCol = startCol;
      while (idx + 1 < extraCols.length && extraCols[idx + 1] === endCol + 1) {
        idx++;
        endCol = extraCols[idx];
      }
      const block =
        sheet.getRange(2, startCol, lastRow - 1, endCol - startCol + 1).getValues() || [];
      for (let col = startCol; col <= endCol; col++) {
        extraColData[col] = { block, offset: col - startCol };
      }
      idx++;
    }
  }

  const readMetadataCell = (col, rowOffset) => {
    if (!col) return '';
    if (col <= coreColCount) {
      const row = coreValues[rowOffset] || [];
      return row[col - 1] !== undefined ? row[col - 1] : '';
    }
    if (col === 7 && subjectValues) {
      const row = subjectValues[rowOffset] || [];
      return row[0] !== undefined ? row[0] : '';
    }
    if (col >= 9 && col <= tailColEnd && tailValues) {
      const row = tailValues[rowOffset] || [];
      return row[col - 9] !== undefined ? row[col - 9] : '';
    }
    const extra = extraColData[col];
    if (extra) {
      const row = extra.block[rowOffset - 1] || [];
      return row[extra.offset] !== undefined ? row[extra.offset] : '';
    }
    return '';
  };

  const rows = [];
  const rowByIndex = Object.create(null);
  for (let r = 1; r < lastRow; r++) {
    const coreRow = coreValues[r] || [];
    const tailRow = tailValues ? tailValues[r] || [] : [];
    const rowObj = {
      rowIndex: r + 1,
      status: coreRow[0] !== undefined ? coreRow[0] : '',
      company: coreRow[1] !== undefined ? coreRow[1] : '',
      category: coreRow[2] !== undefined ? coreRow[2] : '',
      recipientEmail: coreRow[3] !== undefined ? coreRow[3] : '',
      fallbackUrl: coreRow[5] !== undefined ? coreRow[5] : '',
      subject:
        subjectValues && subjectValues[r] && subjectValues[r][0] !== undefined
          ? subjectValues[r][0]
          : '',
      sentTimestamp: tailRow[0] !== undefined ? tailRow[0] : '',
      notes: tailRow[1] !== undefined ? tailRow[1] : '',
      threadId: readMetadataCell(followUpCols.threadIdCol, r),
      followupStage: readMetadataCell(followUpCols.followupStageCol, r),
      nextActionDate: readMetadataCell(followUpCols.nextActionDateCol, r),
    };
    rows.push(rowObj);
    rowByIndex[rowObj.rowIndex] = rowObj;
  }

  return {
    tabName,
    sheet,
    lastRow,
    lastCol,
    followUpCols,
    rows,
    rowByIndex,
  };
}

/**
 * Returns the cached tab metadata snapshot from pipelineSnapshot if present,
 * otherwise loads it once via narrow getRange() calls and caches it.
 */
function getOutreachTabMetadataSnapshot_(ss, tabName, pipelineSnapshot) {
  if (pipelineSnapshot && pipelineSnapshot.tabs && pipelineSnapshot.tabs[tabName]) {
    return pipelineSnapshot.tabs[tabName];
  }
  const spreadsheet = ss || (pipelineSnapshot && pipelineSnapshot.ss) || getTargetSpreadsheet();
  const sheet = spreadsheet.getSheetByName(tabName);
  if (!sheet) return null;

  const tabSnapshot = loadOutreachTabMetadataSnapshot_(sheet, tabName);
  if (pipelineSnapshot && pipelineSnapshot.tabs) {
    pipelineSnapshot.tabs[tabName] = tabSnapshot;
    if (pipelineSnapshot.stats) {
      pipelineSnapshot.stats.tabLoads++;
    }
  }
  return tabSnapshot;
}

/**
 * Invalidates a cached tab snapshot entry so the next stage reloads fresh metadata.
 */
function invalidateOutreachTabSnapshot_(pipelineSnapshot, tabName) {
  if (pipelineSnapshot && pipelineSnapshot.tabs && tabName) {
    delete pipelineSnapshot.tabs[tabName];
  }
}

/**
 * Clears all cached tab snapshot entries from a pipelineSnapshot container so cached
 * sheet data is strictly scoped to a single ScriptLock window and never crosses locks.
 */
function clearOutreachPipelineSnapshot_(pipelineSnapshot) {
  if (pipelineSnapshot && pipelineSnapshot.tabs) {
    pipelineSnapshot.tabs = Object.create(null);
  }
}

/**
 * Applies a write-through row mutation to an in-memory tab snapshot entry.
 * If the row cannot be updated cleanly, invalidates the tab entry so downstream stages reload.
 */
function applyOutreachSnapshotRowMutation_(pipelineSnapshot, tabName, rowIndex, patch) {
  if (!pipelineSnapshot || !pipelineSnapshot.tabs || !tabName || !pipelineSnapshot.tabs[tabName]) {
    return;
  }
  try {
    const tabSnapshot = pipelineSnapshot.tabs[tabName];
    if (patch && patch.followUpCols) {
      tabSnapshot.followUpCols = patch.followUpCols;
    }
    const rowObj = tabSnapshot.rowByIndex && tabSnapshot.rowByIndex[rowIndex];
    if (!rowObj) {
      invalidateOutreachTabSnapshot_(pipelineSnapshot, tabName);
      return;
    }
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'status')) {
      rowObj.status = patch.status;
    }
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'sentTimestamp')) {
      rowObj.sentTimestamp = patch.sentTimestamp;
    }
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'notes')) {
      rowObj.notes = patch.notes;
    }
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'threadId')) {
      rowObj.threadId = patch.threadId;
    }
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'followupStage')) {
      rowObj.followupStage = patch.followupStage;
    }
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'nextActionDate')) {
      rowObj.nextActionDate = patch.nextActionDate;
    }
  } catch (err) {
    invalidateOutreachTabSnapshot_(pipelineSnapshot, tabName);
  }
}

/**
 * Lazily hydrates Subject (col 7) and Email Body (col 8) for a single READY row selected for dispatch.
 */
function hydrateOutreachRowContent_(sheet, rowItem) {
  if (!rowItem || rowItem.hydrated) return rowItem;
  const contentRow = (sheet.getRange(rowItem.rowIndex, 7, 1, 2).getValues() || [])[0] || [];
  rowItem.subject = String(contentRow[0] || '').trim();
  rowItem.body = String(contentRow[1] || '').trim();
  rowItem.hydrated = true;
  return rowItem;
}

/**
 * Registers all suppression keys for a lead/row into `suppressedMap`:
 * - Bare normalized lowercase email (preserved for backward compatibility)
 * - `domain:<host>` for non-freemail partner domains (from email or fallbackUrl)
 * - `company:<normalizedName>` for normalized company names
 */
function addSuppressionKeys_(suppressedMap, identity, info) {
  if (!suppressedMap || !identity) return;
  const cleanEmail = String(identity.email || '')
    .replace(/^'/, '')
    .trim()
    .toLowerCase();
  if (cleanEmail && !suppressedMap.has(cleanEmail)) {
    suppressedMap.set(cleanEmail, info);
  }

  const partnerDomain = extractNonFreemailDomain_(cleanEmail, identity.fallbackUrl);
  if (partnerDomain) {
    const domainKey = 'domain:' + partnerDomain;
    if (!suppressedMap.has(domainKey)) {
      suppressedMap.set(domainKey, info);
    }
  }

  const normCompany = normalizeCompanyNameForIdentity_(identity.company);
  if (normCompany) {
    const companyKey = 'company:' + normCompany;
    if (!suppressedMap.has(companyKey)) {
      suppressedMap.set(companyKey, info);
    }
  }
}

/**
 * Looks up whether a lead matches any suppressed email, non-freemail domain, or normalized
 * company name in `suppressedMap`.
 */
function findSuppressionMatch_(suppressedMap, identity) {
  if (!suppressedMap || !identity) return null;
  const cleanEmail = String(identity.email || '')
    .replace(/^'/, '')
    .trim()
    .toLowerCase();
  if (cleanEmail && suppressedMap.has(cleanEmail)) {
    return { matchType: 'email', key: cleanEmail, info: suppressedMap.get(cleanEmail) };
  }

  const partnerDomain = extractNonFreemailDomain_(cleanEmail, identity.fallbackUrl);
  if (partnerDomain) {
    const domainKey = 'domain:' + partnerDomain;
    if (suppressedMap.has(domainKey)) {
      return { matchType: 'domain', key: domainKey, info: suppressedMap.get(domainKey) };
    }
  }

  const normCompany = normalizeCompanyNameForIdentity_(identity.company);
  if (normCompany) {
    const companyKey = 'company:' + normCompany;
    if (suppressedMap.has(companyKey)) {
      return { matchType: 'company', key: companyKey, info: suppressedMap.get(companyKey) };
    }
  }

  return null;
}

/**
 * Scans both Spanish and English outreach tabs and the pending sent ledger to build a Map
 * of suppressed recipients indexed by exact lowercase email, non-freemail domain
 * (`domain:<host>`), and normalized company name (`company:<name>`) for rows in
 * SUPPRESSED_SEND_STATUSES (SENDING, SENT, REPLIED, BOUNCED, FALLBACK_SENT, UNSUBSCRIBED).
 */
function buildSuppressedRecipientsMap(ss, pipelineSnapshot) {
  const useProspectSnapshot = isOutreachProspectSnapshot_(pipelineSnapshot);
  const spreadsheet = useProspectSnapshot
    ? null
    : ss || (pipelineSnapshot && pipelineSnapshot.ss) || getTargetSpreadsheet();
  const suppressed = new Map();
  const tabs = ALL_OUTREACH_TABS;

  for (let t = 0; t < tabs.length; t++) {
    const tabName = tabs[t];
    if (useProspectSnapshot) {
      const tabEntry = pipelineSnapshot.tabs[tabName];
      if (!tabEntry || !Array.isArray(tabEntry.rows)) continue;
      const rows = tabEntry.rows;
      for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        if (!Array.isArray(row)) continue;
        const rowStatus = String(row[0] || '')
          .trim()
          .toUpperCase();
        if (SUPPRESSED_SEND_STATUSES.indexOf(rowStatus) === -1) continue;

        addSuppressionKeys_(
          suppressed,
          {
            email: row[3] !== undefined ? row[3] : '',
            fallbackUrl: row[5] !== undefined ? row[5] : '',
            company: row[1] !== undefined ? row[1] : '',
          },
          { status: rowStatus, tab: tabName }
        );
      }
      continue;
    }

    const tabSnapshot = getOutreachTabMetadataSnapshot_(spreadsheet, tabName, pipelineSnapshot);
    if (!tabSnapshot) continue;

    for (let r = 0; r < tabSnapshot.rows.length; r++) {
      const row = tabSnapshot.rows[r];
      const rowStatus = String(row.status || '')
        .trim()
        .toUpperCase();
      if (SUPPRESSED_SEND_STATUSES.indexOf(rowStatus) === -1) continue;

      addSuppressionKeys_(
        suppressed,
        {
          email: row.recipientEmail,
          fallbackUrl: row.fallbackUrl,
          company: row.company,
        },
        { status: rowStatus, tab: tabName }
      );
    }
  }

  const pendingEntries = getPendingSentLedger_();
  for (let i = 0; i < pendingEntries.length; i++) {
    const entry = pendingEntries[i];
    if (!entry) continue;
    addSuppressionKeys_(
      suppressed,
      {
        email: entry.e,
        company: entry.c,
      },
      {
        status: 'SENDING',
        tab: resolveLedgerTabName_(entry.t) + ' (pending ledger)',
      }
    );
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
  if (stoppedReason === 'time_limit' || stoppedReason === 'locked') {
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
  const result = batchSendActiveTabOutreach(targetTabName || undefined, {
    fromResumeTrigger: true,
  });
  if (result && result.stoppedReason === 'locked') {
    const retryTabName = targetTabName || OUTREACH_TAB_ES;
    const retryInfo = scheduleResumeTrigger(retryTabName, 'locked');
    if (retryInfo && retryInfo.scheduled) {
      return { ...result, resumeScheduled: true };
    }
  }
  return result;
}

const DEFAULT_SCRIPT_TIMEZONE = 'Asia/Jerusalem';

/**
 * Resolves the Apps Script project timezone, defaulting to Asia/Jerusalem outside Apps Script.
 */
function getScriptTimeZoneSafe() {
  try {
    if (
      typeof Session !== 'undefined' &&
      Session &&
      typeof Session.getScriptTimeZone === 'function'
    ) {
      const tz = String(Session.getScriptTimeZone() || '').trim();
      if (tz) return tz;
    }
  } catch (err) {
    // Fall back to default script timezone below.
  }
  return DEFAULT_SCRIPT_TIMEZONE;
}

/**
 * Formats a Date object as YYYY-MM-DD in the script timezone using Utilities.formatDate
 * when available, or Intl.DateTimeFormat / local calendar components outside Apps Script.
 */
function formatDateInScriptTimeZone(dateObj) {
  const timeZone = getScriptTimeZoneSafe();
  if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
    try {
      return Utilities.formatDate(dateObj, timeZone, 'yyyy-MM-dd');
    } catch (err) {
      // Fall through to Intl / local calendar components fallback.
    }
  }

  try {
    if (typeof Intl !== 'undefined' && Intl && typeof Intl.DateTimeFormat === 'function') {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(dateObj);
      let year = '';
      let month = '';
      let day = '';
      for (let i = 0; i < parts.length; i++) {
        if (parts[i].type === 'year') year = parts[i].value;
        else if (parts[i].type === 'month') month = parts[i].value;
        else if (parts[i].type === 'day') day = parts[i].value;
      }
      if (year && month && day) {
        return year + '-' + month + '-' + day;
      }
    }
  } catch (err) {
    // Fall through to local calendar components below.
  }

  const y = String(dateObj.getFullYear());
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

/**
 * Formats a timestamp in milliseconds as an ISO date string (YYYY-MM-DD) in the script timezone.
 */
function formatIsoDateOnly(timestampMs) {
  return formatDateInScriptTimeZone(new Date(timestampMs));
}

/**
 * Computes an ISO date string (YYYY-MM-DD) `daysAhead` calendar days after `baseMs`
 * in the script timezone using UTC calendar arithmetic (DST-safe).
 */
function computeNextActionDateIso(baseMs, daysAhead) {
  const offsetDays =
    typeof daysAhead === 'number' && Number.isFinite(daysAhead) ? Math.trunc(daysAhead) : 0;
  const baseDateIso = formatIsoDateOnly(baseMs);
  const parts = baseDateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!parts) {
    return baseDateIso;
  }
  const target = new Date(
    Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]) + offsetDays)
  );
  const y = String(target.getUTCFullYear()).padStart(4, '0');
  const m = String(target.getUTCMonth() + 1).padStart(2, '0');
  const d = String(target.getUTCDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

/**
 * Normalizes a sheet cell value (ISO string or Date object) to YYYY-MM-DD in the script timezone,
 * or '' if invalid. Bare YYYY-MM-DD strings return unchanged; full ISO timestamps with time or
 * timezone suffixes are parsed as instants and formatted in the script timezone.
 */
function normalizeIsoDateOnly(value) {
  const isDateObj =
    value instanceof Date || Object.prototype.toString.call(value) === '[object Date]';
  if (isDateObj && !Number.isNaN(value.getTime())) {
    return formatDateInScriptTimeZone(value);
  }
  const str = String(value || '')
    .replace(/^'/, '')
    .trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  const parsed = Date.parse(str);
  if (!Number.isNaN(parsed)) {
    return formatIsoDateOnly(parsed);
  }
  const isoPrefixMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoPrefixMatch) return isoPrefixMatch[1];
  return '';
}

/**
 * Sends an initial outreach email via GmailApp.createDraft(...).send() so the Gmail
 * thread ID can be captured directly from the sent message.
 */
function sendInitialEmailAndCaptureThreadId(recipient, subject, body, sendOptions) {
  const draft = GmailApp.createDraft(recipient, subject, body, sendOptions);
  let sentMessage;
  try {
    sentMessage = draft.send();
  } catch (sendErr) {
    try {
      if (draft && typeof draft.deleteDraft === 'function') {
        draft.deleteDraft();
      }
    } catch (deleteErr) {
      Logger.log(
        'Warning: failed to delete orphaned outreach draft after send error: ' +
          (deleteErr && deleteErr.message ? deleteErr.message : String(deleteErr))
      );
    }
    throw sendErr;
  }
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
 * Generates a unique owner token for an outreach send lease.
 */
function generateOutreachLeaseOwnerId_(runnerName, nowMs) {
  try {
    if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.getUuid === 'function') {
      const uuid = String(Utilities.getUuid() || '').trim();
      if (uuid) return uuid;
    }
  } catch (err) {
    // Fall back to timestamp + random token below.
  }
  const ts = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  const rand = Math.random().toString(36).slice(2, 10);
  return (runnerName || 'outreach') + '-' + ts + '-' + rand;
}

/**
 * Safely parses an OUTREACH_SEND_LEASE JSON string from Script Properties.
 */
function parseOutreachSendLease_(raw) {
  if (!raw || !String(raw).trim()) return null;
  try {
    const parsed = JSON.parse(String(raw));
    if (!parsed || typeof parsed !== 'object') return null;
    const ownerId = String(parsed.ownerId || '').trim();
    const runner = String(parsed.runner || '').trim();
    const acquiredAtMs = Number(parsed.acquiredAtMs);
    const expiresAtMs = Number(parsed.expiresAtMs);
    if (!ownerId || !Number.isFinite(expiresAtMs)) return null;
    return {
      ownerId,
      runner,
      acquiredAtMs: Number.isFinite(acquiredAtMs) ? acquiredAtMs : 0,
      expiresAtMs,
    };
  } catch (err) {
    return null;
  }
}

/**
 * Reads the current outreach send lease from Script Properties, returning a structured
 * result that distinguishes a missing/invalid lease (`ok: true, lease: null`) from a
 * PropertiesService availability or read error (`ok: false, lease: null, error`).
 */
function readOutreachSendLeaseUnlocked_() {
  try {
    if (
      typeof PropertiesService === 'undefined' ||
      !PropertiesService ||
      typeof PropertiesService.getScriptProperties !== 'function'
    ) {
      return { ok: false, lease: null, error: 'PropertiesService unavailable' };
    }
    const props = PropertiesService.getScriptProperties();
    if (!props || typeof props.getProperty !== 'function') {
      return { ok: false, lease: null, error: 'ScriptProperties unavailable' };
    }
    return {
      ok: true,
      lease: parseOutreachSendLease_(props.getProperty(OUTREACH_SEND_LEASE_PROPERTY)),
      error: null,
    };
  } catch (err) {
    Logger.log('Warning: failed to read outreach send lease: ' + err);
    return { ok: false, lease: null, error: err };
  }
}

/**
 * Writes an outreach send lease JSON object to Script Properties (unavailable-safe).
 */
function writeOutreachSendLeaseUnlocked_(lease) {
  try {
    if (
      typeof PropertiesService === 'undefined' ||
      !PropertiesService ||
      typeof PropertiesService.getScriptProperties !== 'function'
    ) {
      return false;
    }
    const props = PropertiesService.getScriptProperties();
    if (!props || typeof props.setProperty !== 'function') return false;
    props.setProperty(OUTREACH_SEND_LEASE_PROPERTY, JSON.stringify(lease));
    return true;
  } catch (err) {
    Logger.log('Warning: failed to write outreach send lease: ' + err);
    return false;
  }
}

/**
 * Deletes the outreach send lease from Script Properties (unavailable-safe).
 */
function deleteOutreachSendLeaseUnlocked_() {
  try {
    if (
      typeof PropertiesService === 'undefined' ||
      !PropertiesService ||
      typeof PropertiesService.getScriptProperties !== 'function'
    ) {
      return false;
    }
    const props = PropertiesService.getScriptProperties();
    if (!props) return false;
    if (typeof props.deleteProperty === 'function') {
      props.deleteProperty(OUTREACH_SEND_LEASE_PROPERTY);
      return true;
    }
    if (typeof props.setProperty === 'function') {
      props.setProperty(OUTREACH_SEND_LEASE_PROPERTY, '');
      return true;
    }
    return false;
  } catch (err) {
    return false;
  }
}

/**
 * Atomically acquires OUTREACH_SEND_LEASE inside a brief ScriptLock critical section.
 */
function tryAcquireOutreachSendLease_(runnerName, ttlMs, lockWaitMs) {
  const effectiveTtlMs =
    typeof ttlMs === 'number' && Number.isFinite(ttlMs) && ttlMs > 0
      ? ttlMs
      : OUTREACH_SEND_LEASE_TTL_MS;
  const effectiveWaitMs =
    typeof lockWaitMs === 'number' && Number.isFinite(lockWaitMs) && lockWaitMs >= 0
      ? lockWaitMs
      : OUTREACH_SEND_LOCK_WAIT_MS;
  const lock =
    typeof LockService !== 'undefined' &&
    LockService &&
    typeof LockService.getScriptLock === 'function'
      ? LockService.getScriptLock()
      : null;
  if (!lock || !lock.tryLock(effectiveWaitMs)) {
    return { acquired: false, reason: 'script_lock_unavailable', lease: null };
  }

  try {
    const nowMs = Date.now();
    const existingRead = readOutreachSendLeaseUnlocked_();
    if (!existingRead.ok) {
      Logger.log(
        'Refusing to acquire OUTREACH_SEND_LEASE for ' +
          String(runnerName || 'outreach') +
          ': failed to read existing lease (' +
          existingRead.error +
          ')'
      );
      return { acquired: false, reason: 'lease_read_failed', lease: null };
    }
    const existing = existingRead.lease;
    if (existing && existing.expiresAtMs > nowMs) {
      return {
        acquired: false,
        reason: 'lease_active',
        existingLease: existing,
        lease: null,
      };
    }

    const lease = {
      ownerId: generateOutreachLeaseOwnerId_(runnerName, nowMs),
      runner: String(runnerName || 'outreach'),
      acquiredAtMs: nowMs,
      expiresAtMs: nowMs + effectiveTtlMs,
    };
    if (!writeOutreachSendLeaseUnlocked_(lease)) {
      Logger.log(
        'Refusing to acquire OUTREACH_SEND_LEASE for ' +
          String(runnerName || 'outreach') +
          ': failed to persist lease in Script Properties'
      );
      return { acquired: false, reason: 'lease_write_failed', lease: null };
    }
    return { acquired: true, reason: 'acquired', lease };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Refreshes the lease heartbeat (expiresAtMs) assuming ScriptLock is already held by caller.
 * Fails closed unless Script Properties is readable, a lease record is present, ownerId
 * matches this runner, and the updated lease is persisted.
 */
function refreshOutreachSendLeaseUnlocked_(lease, ttlMs) {
  if (!lease || !lease.ownerId) return false;
  const effectiveTtlMs =
    typeof ttlMs === 'number' && Number.isFinite(ttlMs) && ttlMs > 0
      ? ttlMs
      : OUTREACH_SEND_LEASE_TTL_MS;
  const currentRead = readOutreachSendLeaseUnlocked_();
  if (!currentRead.ok || !currentRead.lease || currentRead.lease.ownerId !== lease.ownerId) {
    return false;
  }
  const nowMs = Date.now();
  const nextExpiresAtMs = nowMs + effectiveTtlMs;
  const updatedLease = Object.assign({}, lease, { expiresAtMs: nextExpiresAtMs });
  if (!writeOutreachSendLeaseUnlocked_(updatedLease)) {
    return false;
  }
  lease.expiresAtMs = nextExpiresAtMs;
  return true;
}

/**
 * Refreshes the lease heartbeat inside a brief ScriptLock critical section.
 */
function refreshOutreachSendLease_(lease, ttlMs, lockWaitMs) {
  if (!lease || !lease.ownerId) return false;
  const effectiveWaitMs =
    typeof lockWaitMs === 'number' && Number.isFinite(lockWaitMs) && lockWaitMs >= 0
      ? lockWaitMs
      : OUTREACH_SEND_LOCK_WAIT_MS;
  const lock =
    typeof LockService !== 'undefined' &&
    LockService &&
    typeof LockService.getScriptLock === 'function'
      ? LockService.getScriptLock()
      : null;
  if (!lock || !lock.tryLock(effectiveWaitMs)) {
    return false;
  }
  try {
    return refreshOutreachSendLeaseUnlocked_(lease, ttlMs);
  } finally {
    lock.releaseLock();
  }
}

/**
 * Releases OUTREACH_SEND_LEASE inside a brief ScriptLock critical section,
 * deleting the property ONLY when ownerId still matches this runner.
 */
function releaseOutreachSendLease_(lease, lockWaitMs) {
  if (!lease || !lease.ownerId) return false;
  const effectiveWaitMs =
    typeof lockWaitMs === 'number' && Number.isFinite(lockWaitMs) && lockWaitMs >= 0
      ? lockWaitMs
      : INGEST_LOCK_WAIT_MS;
  try {
    const lock =
      typeof LockService !== 'undefined' &&
      LockService &&
      typeof LockService.getScriptLock === 'function'
        ? LockService.getScriptLock()
        : null;
    if (!lock || !lock.tryLock(effectiveWaitMs)) {
      return false;
    }
    try {
      const currentRead = readOutreachSendLeaseUnlocked_();
      if (currentRead.ok && currentRead.lease && currentRead.lease.ownerId === lease.ownerId) {
        return deleteOutreachSendLeaseUnlocked_();
      }
      return false;
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    Logger.log('Warning: could not release outreach send lease: ' + err);
    return false;
  }
}

/**
 * Formats a uniform locked contention response for outreach send runners.
 */
function buildOutreachSendLockedOutcome_(opts) {
  if (opts.lockedLogMessage) Logger.log(opts.lockedLogMessage);
  const lockedAlertTitle =
    opts.showAlert && opts.lockedAlertTitle && opts.lockedAlertBody ? opts.lockedAlertTitle : null;
  const lockedAlertBody = lockedAlertTitle ? opts.lockedAlertBody : null;
  if (opts.returnOutcome) {
    return {
      result: opts.lockedResult,
      alertTitle: lockedAlertTitle,
      alertBody: lockedAlertBody,
    };
  }
  if (lockedAlertTitle && lockedAlertBody) {
    showUiAlertIfAvailable(lockedAlertTitle, lockedAlertBody);
  }
  return opts.lockedResult;
}

/**
 * Acquires a TTL-backed OUTREACH_SEND_LEASE in Script Properties via a brief ScriptLock,
 * handles contention uniformly, passes a heartbeat lease handle to callback, and releases
 * the lease in a finally block only when ownerId still matches.
 */
function withOutreachSendLease_(options, callback) {
  const opts = options || {};
  const ttlMs =
    typeof opts.ttlMs === 'number' && Number.isFinite(opts.ttlMs) && opts.ttlMs > 0
      ? opts.ttlMs
      : OUTREACH_SEND_LEASE_TTL_MS;
  const acq = tryAcquireOutreachSendLease_(opts.runner || 'outreach', ttlMs, opts.lockWaitMs);
  if (!acq.acquired) {
    if (opts.throwOnLocked) {
      if (opts.lockedLogMessage) Logger.log(opts.lockedLogMessage);
      const lockErr = new Error(
        opts.lockedErrorMessage ||
          'Could not acquire OUTREACH_SEND_LEASE for ' +
            String(opts.runner || 'outreach') +
            ' (' +
            String(acq.reason || 'lease_active') +
            '); retry shortly'
      );
      lockErr.code = 'locked';
      lockErr.retryable = true;
      lockErr.reason = acq.reason || 'lease_active';
      throw lockErr;
    }
    return buildOutreachSendLockedOutcome_(opts);
  }

  const leaseHandle = {
    lease: acq.lease,
    refresh: () => refreshOutreachSendLease_(acq.lease, ttlMs, opts.lockWaitMs),
    refreshUnlocked: () => refreshOutreachSendLeaseUnlocked_(acq.lease, ttlMs),
  };

  let outcome;
  try {
    outcome = callback(leaseHandle);
  } finally {
    releaseOutreachSendLease_(acq.lease);
  }
  return outcome;
}

/**
 * Reads the lightweight outreach suppression version stamp from Script Properties.
 */
function getOutreachSuppressionVersion_() {
  try {
    if (
      typeof PropertiesService === 'undefined' ||
      !PropertiesService ||
      typeof PropertiesService.getScriptProperties !== 'function'
    ) {
      return '';
    }
    const props = PropertiesService.getScriptProperties();
    if (!props || typeof props.getProperty !== 'function') return '';
    return String(props.getProperty(OUTREACH_SUPPRESSION_VERSION_PROPERTY) || '');
  } catch (err) {
    return '';
  }
}

/**
 * Bumps the lightweight outreach suppression version stamp inside a write lock
 * whenever replies, opt-outs, or hard bounces are marked.
 */
function bumpOutreachSuppressionVersion_() {
  try {
    if (
      typeof PropertiesService === 'undefined' ||
      !PropertiesService ||
      typeof PropertiesService.getScriptProperties !== 'function'
    ) {
      return;
    }
    const props = PropertiesService.getScriptProperties();
    if (!props || typeof props.setProperty !== 'function') return;
    const prev =
      typeof props.getProperty === 'function'
        ? parseInt(String(props.getProperty(OUTREACH_SUPPRESSION_VERSION_PROPERTY) || '0'), 10)
        : 0;
    const next = (Number.isFinite(prev) ? prev : 0) + 1;
    props.setProperty(OUTREACH_SUPPRESSION_VERSION_PROPERTY, String(next));
  } catch (err) {
    // Best-effort stamp; live per-row status checks still guard sends.
  }
}

/**
 * Acquires ScriptLock for sheet-mutating outreach actions (webhook syncs, reply/bounce
 * suppression, domain prospecting). Throws a retryable error with code === 'locked' on
 * contention so doPost returns { status: 'error', code: 'locked', retryable: true }.
 *
 * By default (options.flush !== false), flushes buffered Sheets writes while holding
 * ScriptLock and propagates any flush error to the caller so commit failures are never
 * silently swallowed. Pass { flush: false } for pure reads, PropertiesService-only writes,
 * or callbacks that explicitly manage their own flush/error handling.
 */
function withOutreachWriteLock_(waitMs, contextLabel, callback, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const shouldFlush = opts.flush !== false;
  const effectiveWaitMs =
    typeof waitMs === 'number' && Number.isFinite(waitMs) && waitMs >= 0
      ? waitMs
      : INGEST_LOCK_WAIT_MS;
  const lock =
    typeof LockService !== 'undefined' &&
    LockService &&
    typeof LockService.getScriptLock === 'function'
      ? LockService.getScriptLock()
      : null;
  if (!lock || !lock.tryLock(effectiveWaitMs)) {
    const lockErr = new Error(
      'Could not acquire script lock for ' +
        (contextLabel || 'outreach sheet write') +
        ' after waiting ' +
        effectiveWaitMs +
        'ms; retry shortly'
    );
    lockErr.code = 'locked';
    throw lockErr;
  }

  let callbackSucceeded = false;
  let flushed = false;
  try {
    const result = callback();
    callbackSucceeded = true;
    if (shouldFlush) {
      safeSpreadsheetFlush();
      flushed = true;
    }
    return result;
  } finally {
    if (shouldFlush && !callbackSucceeded && !flushed) {
      try {
        safeSpreadsheetFlush();
      } catch (flushErr) {
        Logger.log(
          'withOutreachWriteLock_ (' +
            (contextLabel || 'outreach sheet write') +
            ') best-effort flush after callback error failed: ' +
            flushErr
        );
      }
    }
    lock.releaseLock();
  }
}

/**
 * Acquires OUTREACH_SEND_LEASE first (via withOutreachSendLease_) and then ScriptLock
 * (via withOutreachWriteLock_) for exclusive outreach maintenance mutations that may alter
 * sheet structure, headers, or row statuses concurrently with send runners.
 *
 * Supports two contention modes:
 * - throwOnLocked: true  (for doPost / programmatic callers): throws a retryable Error
 *   with code === 'locked' and retryable === true so doPost returns the standard locked JSON.
 * - throwOnLocked: false (default, for interactive menu callers): suppresses uncaught lock
 *   errors, logs lockedLogMessage, optionally displays a UI alert (outside any lock), and
 *   returns lockedResult (or { result, alertTitle, alertBody } when returnOutcome is true).
 */
function withOutreachExclusiveMutationLock_(options, callback) {
  const opts = options && typeof options === 'object' ? options : {};
  const waitMs =
    typeof opts.lockWaitMs === 'number' && Number.isFinite(opts.lockWaitMs) && opts.lockWaitMs >= 0
      ? opts.lockWaitMs
      : INGEST_LOCK_WAIT_MS;
  const contextLabel = opts.contextLabel || opts.runner || 'outreach exclusive mutation';
  const throwOnLocked = Boolean(opts.throwOnLocked);
  const writeLockOptions = opts.flush === false ? { flush: false } : undefined;

  let writeLockContended = false;
  const outcome = withOutreachSendLease_(
    {
      runner: opts.runner || 'outreachMaintenance',
      ttlMs: opts.ttlMs,
      lockWaitMs: waitMs,
      throwOnLocked: throwOnLocked,
      showAlert: opts.showAlert,
      returnOutcome: opts.returnOutcome,
      lockedLogMessage: opts.lockedLogMessage,
      lockedErrorMessage: opts.lockedErrorMessage,
      lockedAlertTitle: opts.lockedAlertTitle,
      lockedAlertBody: opts.lockedAlertBody,
      lockedResult: opts.lockedResult,
    },
    (leaseHandle) => {
      try {
        return withOutreachWriteLock_(
          waitMs,
          contextLabel,
          () => callback(leaseHandle),
          writeLockOptions
        );
      } catch (err) {
        if (err && err.code === 'locked') {
          if (throwOnLocked) {
            err.retryable = true;
            throw err;
          }
          writeLockContended = true;
          return undefined;
        }
        throw err;
      }
    }
  );

  if (writeLockContended) {
    return buildOutreachSendLockedOutcome_(opts);
  }
  return outcome;
}

/**
 * Maps full outreach tab names to compact single-character ledger codes to keep
 * OUTREACH_PENDING_SENT_LEDGER well below Google Apps Script's 9 KB property limit.
 */
function encodeLedgerTabCode_(tabName) {
  if (tabName === OUTREACH_TAB_EN) return 'e';
  if (tabName === OUTREACH_TAB_ES) return 's';
  if (tabName === OUTREACH_TAB_PT) return 'p';
  return String(tabName || '').trim();
}

/**
 * Expands a compact ledger tab code back to the full outreach tab name.
 */
function resolveLedgerTabName_(tabCode) {
  if (tabCode === 'e') return OUTREACH_TAB_EN;
  if (tabCode === 's') return OUTREACH_TAB_ES;
  if (tabCode === 'p') return OUTREACH_TAB_PT;
  return String(tabCode || '').trim();
}

/**
 * Maps compact initial-send note codes back to full spreadsheet notes.
 */
function resolveLedgerInitialNote_(noteCode) {
  if (noteCode === 'd') return 'Successfully dispatched via daily auto-send';
  if (noteCode === 'b') return 'Successfully dispatched via Gmail';
  const raw = String(noteCode || '').trim();
  return raw || 'Successfully dispatched via Gmail (reconciled from ledger)';
}

/**
 * Encodes standard initial-send notes into compact codes for the pending sent ledger.
 */
function encodeLedgerInitialNote_(note) {
  const raw = String(note || '').trim();
  if (raw === 'Successfully dispatched via daily auto-send') return 'd';
  if (raw === 'Successfully dispatched via Gmail') return 'b';
  return raw.slice(0, 80);
}

/**
 * Reads the bounded pending-sent ledger from Script Properties.
 */
function getPendingSentLedger_() {
  try {
    const props = PropertiesService.getScriptProperties();
    if (!props || typeof props.getProperty !== 'function') return [];
    const raw = props.getProperty(PENDING_SENT_LEDGER_PROPERTY);
    if (!raw || !String(raw).trim()) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        (entry.k === 'i' || entry.k === 'f') &&
        typeof entry.e === 'string' &&
        entry.e.trim() !== '' &&
        typeof entry.r === 'number' &&
        Number.isFinite(entry.r) &&
        entry.r >= 2
    );
  } catch (err) {
    Logger.log('Warning: could not parse ' + PENDING_SENT_LEDGER_PROPERTY + ': ' + err);
    return [];
  }
}

/**
 * Persists the pending-sent ledger to Script Properties while pruning expired entries,
 * deduplicating by (kind, tab, row, email), and enforcing PENDING_SENT_LEDGER_MAX_BYTES.
 */
function savePendingSentLedger_(entries, nowMs) {
  try {
    const props = PropertiesService.getScriptProperties();
    if (!props) return false;
    const currentMs = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const minTsMs = currentMs - PENDING_SENT_LEDGER_MAX_AGE_MS;

    const dedupedByKey = new Map();
    const list = Array.isArray(entries) ? entries : [];
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      if (
        !entry ||
        typeof entry !== 'object' ||
        (entry.k !== 'i' && entry.k !== 'f') ||
        typeof entry.e !== 'string' ||
        !entry.e.trim() ||
        typeof entry.r !== 'number' ||
        !Number.isFinite(entry.r) ||
        entry.r < 2
      ) {
        continue;
      }
      const ts = typeof entry.ts === 'number' && Number.isFinite(entry.ts) ? entry.ts : currentMs;
      if (ts < minTsMs) continue;
      const normalizedEmail = entry.e.trim().toLowerCase();
      const tabCode = encodeLedgerTabCode_(resolveLedgerTabName_(entry.t));
      const rowNum = Math.floor(entry.r);
      const compact = {
        k: entry.k,
        t: tabCode,
        r: rowNum,
        e: normalizedEmail,
        ts: ts,
      };
      if (entry.k === 'i') {
        if (entry.tid) compact.tid = String(entry.tid).slice(0, 64);
        if (entry.na) compact.na = String(entry.na).slice(0, 16);
        if (entry.n) compact.n = String(entry.n).slice(0, 80);
      } else {
        compact.st =
          typeof entry.st === 'number' && Number.isFinite(entry.st) ? entry.st : MAX_FOLLOWUP_STAGE;
      }
      const key = compact.k + '|' + compact.t + '|' + compact.r + '|' + compact.e;
      dedupedByKey.set(key, compact);
    }

    const bounded = Array.from(dedupedByKey.values()).sort((a, b) => a.ts - b.ts);
    if (bounded.length === 0) {
      if (typeof props.deleteProperty === 'function') {
        props.deleteProperty(PENDING_SENT_LEDGER_PROPERTY);
      } else if (typeof props.setProperty === 'function') {
        props.setProperty(PENDING_SENT_LEDGER_PROPERTY, '');
      }
      return true;
    }

    let serialized = JSON.stringify(bounded);
    let droppedCount = 0;
    while (bounded.length > 1 && serialized.length > PENDING_SENT_LEDGER_MAX_BYTES) {
      bounded.shift();
      droppedCount++;
      serialized = JSON.stringify(bounded);
    }
    if (droppedCount > 0) {
      Logger.log(
        'Warning: pruned ' +
          droppedCount +
          ' oldest entries from ' +
          PENDING_SENT_LEDGER_PROPERTY +
          ' to stay within ' +
          PENDING_SENT_LEDGER_MAX_BYTES +
          ' bytes.'
      );
    }
    if (typeof props.setProperty === 'function') {
      props.setProperty(PENDING_SENT_LEDGER_PROPERTY, serialized);
    }
    return true;
  } catch (err) {
    Logger.log('Warning: could not save ' + PENDING_SENT_LEDGER_PROPERTY + ': ' + err);
    return false;
  }
}

/**
 * Appends a single compact sent record to OUTREACH_PENDING_SENT_LEDGER inside ScriptLock
 * so concurrent runs cannot overwrite each other's Script Properties updates.
 */
function appendPendingSentLedgerEntry_(entry) {
  try {
    return withOutreachWriteLock_(
      INGEST_LOCK_WAIT_MS,
      'pending sent ledger append',
      () => {
        const existing = getPendingSentLedger_();
        existing.push(entry);
        return savePendingSentLedger_(existing, Date.now());
      },
      { flush: false }
    );
  } catch (lockErr) {
    Logger.log(
      'Warning: could not acquire ScriptLock to append to ' +
        PENDING_SENT_LEDGER_PROPERTY +
        ': ' +
        lockErr
    );
    return false;
  }
}

/**
 * Executes a post-send sheet writeback with one bounded retry after a short pause.
 * If both attempts fail (or MAX_EXECUTION_MS is reached), records a compact entry in
 * OUTREACH_PENDING_SENT_LEDGER so the recipient stays suppressed and is reconciled on
 * the next outreach run.
 */
function commitPostSendWriteback_(options) {
  const opts = options || {};
  const writeFn = opts.writeFn;
  const startTimeMs =
    typeof opts.startTimeMs === 'number' && Number.isFinite(opts.startTimeMs)
      ? opts.startTimeMs
      : null;

  try {
    writeFn();
    return { ok: true, retried: false, ledgerRecorded: false, error: null };
  } catch (firstErr) {
    let finalErr = firstErr;
    let retried = false;
    const withinBudget =
      startTimeMs === null ||
      Date.now() - startTimeMs + POST_SEND_WRITEBACK_RETRY_DELAY_MS < MAX_EXECUTION_MS;

    if (withinBudget) {
      retried = true;
      try {
        if (typeof Utilities !== 'undefined' && typeof Utilities.sleep === 'function') {
          Utilities.sleep(POST_SEND_WRITEBACK_RETRY_DELAY_MS);
        }
      } catch (sleepErr) {
        // Ignore sleep errors and proceed with retry.
      }
      try {
        writeFn();
        return { ok: true, retried: true, ledgerRecorded: false, error: null };
      } catch (retryErr) {
        finalErr = retryErr;
      }
    }

    const ledgerRecorded = opts.ledgerEntry
      ? appendPendingSentLedgerEntry_(opts.ledgerEntry)
      : false;
    return {
      ok: false,
      retried: retried,
      ledgerRecorded: ledgerRecorded,
      error: finalErr,
    };
  }
}

/**
 * Startup reconciliation pass called inside withOutreachSendLease_ at the start of send entry points.
 * Applies pending OUTREACH_PENDING_SENT_LEDGER entries to their target rows, flushes once,
 * and removes reconciled entries from Script Properties. Fast-paths with 0 Sheets RPCs when empty.
 */
function reconcilePendingOutreachSentLedger_(ss, options) {
  const pending = getPendingSentLedger_();
  if (pending.length === 0) {
    return { reconciled: 0, remaining: 0, errors: 0 };
  }

  const opts = options || {};
  const spreadsheet = ss || getTargetSpreadsheet();
  const pipelineSnapshot = opts.pipelineSnapshot || null;
  const startTimeMs =
    typeof opts.startTimeMs === 'number' && Number.isFinite(opts.startTimeMs)
      ? opts.startTimeMs
      : Date.now();

  const remaining = [];
  const touchedTabs = new Set();
  const followUpColsByTab = Object.create(null);
  let pendingWritesCount = 0;
  let reconciledCount = 0;
  let errorCount = 0;

  for (let i = 0; i < pending.length; i++) {
    const entry = pending[i];
    if (Date.now() - startTimeMs >= MAX_EXECUTION_MS) {
      remaining.push(entry);
      continue;
    }

    const tabName = resolveLedgerTabName_(entry.t);
    const sheet = spreadsheet ? spreadsheet.getSheetByName(tabName) : null;
    if (!sheet) {
      remaining.push(entry);
      continue;
    }

    try {
      const lastRow = sheet.getLastRow();
      let targetRow = entry.r;
      const expectedEmail = String(entry.e || '')
        .trim()
        .toLowerCase();

      if (targetRow < 2 || targetRow > lastRow) {
        targetRow = -1;
      } else {
        const liveEmail = String(sheet.getRange(targetRow, 4).getValue() || '')
          .trim()
          .toLowerCase();
        if (liveEmail !== expectedEmail) {
          targetRow = -1;
        }
      }

      if (targetRow === -1 && lastRow >= 2) {
        const colEmails = sheet.getRange(2, 4, lastRow - 1, 1).getValues();
        for (let r = 0; r < colEmails.length; r++) {
          const candidateEmail = String((colEmails[r] && colEmails[r][0]) || '')
            .trim()
            .toLowerCase();
          if (candidateEmail === expectedEmail) {
            targetRow = r + 2;
            break;
          }
        }
      }

      if (targetRow === -1) {
        // Row no longer exists in the tab; prune stale ledger entry.
        reconciledCount++;
        continue;
      }

      if (!(tabName in followUpColsByTab)) {
        followUpColsByTab[tabName] = resolveFollowUpColumns_(sheet, { ensure: true });
      }
      const followUpCols = followUpColsByTab[tabName];

      if (entry.k === 'i') {
        const liveStatus = String(sheet.getRange(targetRow, 1).getValue() || '')
          .trim()
          .toUpperCase();
        if (
          liveStatus === 'REPLIED' ||
          liveStatus === 'BOUNCED' ||
          liveStatus === 'UNSUBSCRIBED' ||
          liveStatus === 'FALLBACK_SENT'
        ) {
          reconciledCount++;
          continue;
        }

        const sentAtIso = new Date(entry.ts).toISOString();
        const nextActionDate = entry.na || computeNextActionDateIso(entry.ts, FOLLOWUP_DELAY_DAYS);
        const cellUpdates = [
          { col: 1, value: 'SENT' },
          { col: 9, value: sentAtIso },
          { col: 10, value: sanitizeCellValue(resolveLedgerInitialNote_(entry.n)) },
        ];
        if (followUpCols.threadIdCol && entry.tid) {
          cellUpdates.push({ col: followUpCols.threadIdCol, value: sanitizeCellValue(entry.tid) });
        }
        if (followUpCols.followupStageCol) {
          cellUpdates.push({ col: followUpCols.followupStageCol, value: 1 });
        }
        if (followUpCols.nextActionDateCol) {
          cellUpdates.push({ col: followUpCols.nextActionDateCol, value: nextActionDate });
        }
        writeRowCellsBatched_(sheet, targetRow, cellUpdates);
        pendingWritesCount++;
        touchedTabs.add(tabName);
        reconciledCount++;
      } else if (entry.k === 'f') {
        const targetStage =
          typeof entry.st === 'number' && Number.isFinite(entry.st) ? entry.st : MAX_FOLLOWUP_STAGE;
        const existingNotes = String(sheet.getRange(targetRow, 10).getValue() || '').trim();
        const followupNote =
          '[' + new Date(entry.ts).toISOString() + '] Sent 7-day in-thread follow-up (stage 2)';
        const mergedNotes = existingNotes.includes('Sent 7-day in-thread follow-up (stage 2)')
          ? existingNotes
          : existingNotes
            ? existingNotes + ' | ' + followupNote
            : followupNote;
        const sanitizedMergedNotes = sanitizeCellValue(mergedNotes);

        if (
          followUpCols.nextActionDateCol &&
          followUpCols.followupStageCol &&
          followUpCols.nextActionDateCol < followUpCols.followupStageCol - 1
        ) {
          writeRowCellsBatched_(sheet, targetRow, [
            { col: 10, value: sanitizedMergedNotes },
            { col: followUpCols.followupStageCol, value: targetStage },
          ]);
          writeRowCellsBatched_(sheet, targetRow, [
            { col: followUpCols.nextActionDateCol, value: '' },
          ]);
        } else {
          const updates = [{ col: 10, value: sanitizedMergedNotes }];
          if (followUpCols.followupStageCol) {
            updates.push({ col: followUpCols.followupStageCol, value: targetStage });
          }
          if (followUpCols.nextActionDateCol) {
            updates.push({ col: followUpCols.nextActionDateCol, value: '' });
          }
          writeRowCellsBatched_(sheet, targetRow, updates);
        }
        pendingWritesCount++;
        touchedTabs.add(tabName);
        reconciledCount++;
      } else {
        reconciledCount++;
      }
    } catch (reconcileErr) {
      errorCount++;
      remaining.push(entry);
      Logger.log(
        'Warning: failed to reconcile pending sent ledger entry (' +
          tabName +
          ' row ' +
          entry.r +
          ', ' +
          entry.e +
          '): ' +
          reconcileErr
      );
    }
  }

  if (pendingWritesCount > 0) {
    try {
      safeSpreadsheetFlush();
    } catch (flushErr) {
      Logger.log(
        'Warning: startup ledger reconciliation flush failed; preserving ledger entries for next run: ' +
          flushErr
      );
      if (pipelineSnapshot) {
        touchedTabs.forEach((tabName) => invalidateOutreachTabSnapshot_(pipelineSnapshot, tabName));
      }
      return { reconciled: 0, remaining: pending.length, errors: errorCount + 1 };
    }
  }

  if (pipelineSnapshot && touchedTabs.size > 0) {
    touchedTabs.forEach((tabName) => invalidateOutreachTabSnapshot_(pipelineSnapshot, tabName));
  }

  savePendingSentLedger_(remaining, Date.now());
  if (reconciledCount > 0) {
    Logger.log(
      'Reconciled ' +
        reconciledCount +
        ' pending outreach sent ledger entr' +
        (reconciledCount === 1 ? 'y' : 'ies') +
        ' (remaining: ' +
        remaining.length +
        ').'
    );
  }

  return { reconciled: reconciledCount, remaining: remaining.length, errors: errorCount };
}

/**
 * Builds the set of lowercase self-sender addresses (active/effective user + configured Reply-To).
 */
function getOutreachSelfAddresses_() {
  const selfAddresses = new Set();
  const senderEmail = getOutreachSenderEmail();
  if (senderEmail) selfAddresses.add(senderEmail);
  try {
    if (
      typeof PropertiesService !== 'undefined' &&
      PropertiesService &&
      typeof PropertiesService.getScriptProperties === 'function'
    ) {
      const props = PropertiesService.getScriptProperties();
      const replyTo =
        props && typeof props.getProperty === 'function'
          ? String(props.getProperty(REPLY_TO_PROPERTY) || '')
              .trim()
              .toLowerCase()
          : '';
      if (replyTo) selfAddresses.add(replyTo);
    }
  } catch (err) {
    // Best-effort Reply-To lookup.
  }
  return selfAddresses;
}

/**
 * Scans loaded tab snapshots (zero extra Sheets RPCs when already cached) for rows left in
 * SENDING or with a stale FOLLOWUP_SENDING claim.
 */
function collectStaleOutreachClaimsFromSnapshot_(ss, pipelineSnapshot, tabs) {
  const targetTabs =
    Array.isArray(tabs) && tabs.length > 0
      ? tabs
      : [OUTREACH_TAB_EN, OUTREACH_TAB_ES, OUTREACH_TAB_PT];
  const claims = [];

  for (let t = 0; t < targetTabs.length; t++) {
    const tabName = targetTabs[t];
    const tabSnapshot = getOutreachTabMetadataSnapshot_(ss, tabName, pipelineSnapshot);
    if (!tabSnapshot || !tabSnapshot.sheet || !Array.isArray(tabSnapshot.rows)) continue;

    for (let r = 0; r < tabSnapshot.rows.length; r++) {
      const row = tabSnapshot.rows[r];
      const status = String(row.status || '')
        .trim()
        .toUpperCase();
      const followupStageRaw = String(row.followupStage || '')
        .trim()
        .toUpperCase();
      const recipient = String(row.recipientEmail || '')
        .replace(/^'/, '')
        .trim()
        .toLowerCase();
      const subject = String(row.subject || '').trim();
      const threadId = String(row.threadId || '')
        .replace(/^'/, '')
        .trim();

      if (status === 'SENDING') {
        claims.push({
          kind: 'sending',
          tabName,
          rowIndex: row.rowIndex,
          recipient,
          subject,
          threadId,
        });
      } else if (status === 'SENT' && followupStageRaw === FOLLOWUP_CLAIM_STAGE) {
        claims.push({
          kind: 'followup_claim',
          tabName,
          rowIndex: row.rowIndex,
          recipient,
          subject,
          threadId,
        });
      }
    }
  }

  return claims;
}

/**
 * Normalizes a subject string for loose comparison during Gmail Sent recovery.
 */
function normalizeSubjectForComparison_(subject) {
  return String(subject || '')
    .replace(/^(?:re|fwd?):\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Returns true if a non-draft GmailMessage matches the expected recipient email,
 * optional subject, and selfAddresses (when available).
 */
function gmailMessageMatchesSentOutreach_(msg, recipientEmail, expectedSubject, selfAddresses) {
  if (!msg) return false;
  if (typeof msg.isDraft === 'function' && msg.isDraft()) return false;

  if (typeof msg.getFrom === 'function') {
    const fromEmail = extractEmailAddress(msg.getFrom());
    if (fromEmail && selfAddresses && selfAddresses.size > 0 && !selfAddresses.has(fromEmail)) {
      return false;
    }
  }

  if (recipientEmail && typeof msg.getTo === 'function') {
    const toRaw = String(msg.getTo() || '').toLowerCase();
    if (toRaw && !toRaw.includes(recipientEmail)) {
      return false;
    }
  }

  const normExpected = normalizeSubjectForComparison_(expectedSubject);
  if (normExpected && typeof msg.getSubject === 'function') {
    const msgSubject = normalizeSubjectForComparison_(msg.getSubject());
    if (msgSubject && msgSubject !== normExpected) {
      return false;
    }
  }

  return true;
}

/**
 * Verifies a single stale SENDING row against Gmail Sent using a bounded search.
 * Returns { verified: true, delivered: true|false, threadId, sentAtMs } or
 * { verified: false, error } if Gmail could not be queried safely.
 */
function verifyStaleSendingRowAgainstGmail_(claim, selfAddresses) {
  const recipient = String((claim && claim.recipient) || '')
    .trim()
    .toLowerCase();
  if (!recipient) {
    return { verified: true, delivered: false, threadId: '', sentAtMs: Date.now() };
  }
  if (typeof GmailApp === 'undefined' || !GmailApp || typeof GmailApp.search !== 'function') {
    return { verified: false, error: 'GmailApp.search unavailable' };
  }

  const sanitizedSubject = String((claim && claim.subject) || '')
    .replace(/[\r\n"]+/g, ' ')
    .trim();
  const query = sanitizedSubject
    ? 'in:sent to:' + recipient + ' subject:"' + sanitizedSubject + '"'
    : 'in:sent to:' + recipient;

  try {
    const threads = GmailApp.search(query, 0, STALE_SENDING_GMAIL_SEARCH_LIMIT) || [];
    for (let i = 0; i < threads.length; i++) {
      const thread = threads[i];
      if (!thread || typeof thread.getMessages !== 'function') continue;
      const messages = thread.getMessages() || [];
      for (let j = 0; j < messages.length; j++) {
        const msg = messages[j];
        if (gmailMessageMatchesSentOutreach_(msg, recipient, claim.subject, selfAddresses)) {
          const capturedThreadId =
            (typeof thread.getId === 'function' ? String(thread.getId() || '').trim() : '') ||
            String(claim.threadId || '').trim();
          let sentAtMs = Date.now();
          if (typeof msg.getDate === 'function') {
            const d = msg.getDate();
            if (d) {
              const parsedMs = new Date(d).getTime();
              if (Number.isFinite(parsedMs) && parsedMs > 0) {
                sentAtMs = parsedMs;
              }
            }
          }
          return {
            verified: true,
            delivered: true,
            threadId: capturedThreadId,
            sentAtMs,
          };
        }
      }
    }
    return { verified: true, delivered: false, threadId: '', sentAtMs: Date.now() };
  } catch (err) {
    Logger.log(
      'Warning: Gmail Sent verification failed for stale SENDING row [' +
        claim.tabName +
        '] row ' +
        claim.rowIndex +
        ' (' +
        recipient +
        '): ' +
        err
    );
    return { verified: false, error: err };
  }
}

/**
 * Verifies a single stale FOLLOWUP_SENDING claim against its Gmail thread via GmailApp.getThreadById.
 */
function verifyStaleFollowUpClaimAgainstGmail_(claim, selfAddresses) {
  const threadId = String((claim && claim.threadId) || '').trim();
  if (!threadId) {
    return { verified: true, delivered: false };
  }
  if (
    typeof GmailApp === 'undefined' ||
    !GmailApp ||
    typeof GmailApp.getThreadById !== 'function'
  ) {
    return { verified: false, error: 'GmailApp.getThreadById unavailable' };
  }

  try {
    const thread = GmailApp.getThreadById(threadId);
    if (!thread || typeof thread.getMessages !== 'function') {
      return { verified: true, delivered: false };
    }
    const messages = thread.getMessages() || [];
    const selfCount = countNonDraftSelfMessages_(messages, selfAddresses);
    return { verified: true, delivered: selfCount >= MAX_FOLLOWUP_STAGE };
  } catch (err) {
    Logger.log(
      'Warning: Gmail thread verification failed for stale FOLLOWUP_SENDING row [' +
        claim.tabName +
        '] row ' +
        claim.rowIndex +
        ' (thread=' +
        threadId +
        '): ' +
        err
    );
    return { verified: false, error: err };
  }
}

/**
 * Verifies a list of stale SENDING / FOLLOWUP_SENDING claims against Gmail OUTSIDE ScriptLock,
 * respecting MAX_EXECUTION_MS.
 */
function verifyStaleOutreachClaimsAgainstGmail_(claims, options) {
  const opts = options || {};
  const startTimeMs =
    typeof opts.startTimeMs === 'number' && Number.isFinite(opts.startTimeMs)
      ? opts.startTimeMs
      : Date.now();
  const selfAddresses = opts.selfAddresses || getOutreachSelfAddresses_();
  const verifiedList = [];

  for (let i = 0; i < claims.length; i++) {
    if (Date.now() - startTimeMs >= MAX_EXECUTION_MS) {
      break;
    }
    const claim = claims[i];
    if (claim.kind === 'sending') {
      const check = verifyStaleSendingRowAgainstGmail_(claim, selfAddresses);
      verifiedList.push({ claim, check });
    } else if (claim.kind === 'followup_claim') {
      const check = verifyStaleFollowUpClaimAgainstGmail_(claim, selfAddresses);
      verifiedList.push({ claim, check });
    }
  }

  return verifiedList;
}

/**
 * Applies Gmail-verified stale-claim writebacks inside a caller-held ScriptLock,
 * preserving CONCURRENT_SUPPRESSION_STATUSES (UNSUBSCRIBED, REPLIED, BOUNCED).
 */
function applyVerifiedStaleOutreachClaims_(ss, verifiedList, options) {
  const opts = options || {};
  const spreadsheet = ss || getTargetSpreadsheet();
  const pipelineSnapshot = opts.pipelineSnapshot || null;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const followUpColsByTab = Object.create(null);

  const summary = {
    scanned: verifiedList.length,
    resolvedSent: 0,
    resolvedError: 0,
    resolvedFollowUpStage2: 0,
    resolvedFollowUpRestored: 0,
    unverified: 0,
    errors: 0,
  };

  let pendingWritesCount = 0;

  for (let i = 0; i < verifiedList.length; i++) {
    const item = verifiedList[i];
    const claim = item.claim;
    const check = item.check;
    if (!check || !check.verified) {
      summary.unverified++;
      continue;
    }

    const sheet = spreadsheet ? spreadsheet.getSheetByName(claim.tabName) : null;
    if (!sheet) continue;

    try {
      const lastRow = sheet.getLastRow();
      if (claim.rowIndex < 2 || claim.rowIndex > lastRow) continue;

      const liveStatus = String(sheet.getRange(claim.rowIndex, 1).getValue() || '')
        .trim()
        .toUpperCase();
      if (CONCURRENT_SUPPRESSION_STATUSES.indexOf(liveStatus) !== -1) {
        continue;
      }

      const existingNotes = String(sheet.getRange(claim.rowIndex, 10).getValue() || '').trim();

      if (claim.kind === 'sending') {
        if (liveStatus !== 'SENDING') continue;

        if (check.delivered) {
          if (!(claim.tabName in followUpColsByTab)) {
            followUpColsByTab[claim.tabName] = resolveFollowUpColumns_(sheet, { ensure: true });
          }
          const followUpCols = followUpColsByTab[claim.tabName];
          const sentAtMs =
            typeof check.sentAtMs === 'number' && Number.isFinite(check.sentAtMs)
              ? check.sentAtMs
              : nowMs;
          const sentAtIso = new Date(sentAtMs).toISOString();
          const nextActionDate = computeNextActionDateIso(sentAtMs, FOLLOWUP_DELAY_DAYS);
          const auditNote =
            '[' + nowIso + '] Recovered stale SENDING row via Gmail Sent verification';
          const mergedNotes = sanitizeCellValue(
            existingNotes ? existingNotes + ' | ' + auditNote : auditNote
          );
          const sanitizedThreadId = check.threadId ? sanitizeCellValue(check.threadId) : '';

          const cellUpdates = [
            { col: 1, value: 'SENT' },
            { col: 9, value: sentAtIso },
            { col: 10, value: mergedNotes },
          ];
          if (followUpCols.threadIdCol && sanitizedThreadId) {
            cellUpdates.push({ col: followUpCols.threadIdCol, value: sanitizedThreadId });
          }
          if (followUpCols.followupStageCol) {
            cellUpdates.push({ col: followUpCols.followupStageCol, value: 1 });
          }
          if (followUpCols.nextActionDateCol) {
            cellUpdates.push({ col: followUpCols.nextActionDateCol, value: nextActionDate });
          }

          writeRowCellsBatched_(sheet, claim.rowIndex, cellUpdates);
          pendingWritesCount++;
          summary.resolvedSent++;

          const patch = {
            status: 'SENT',
            sentTimestamp: sentAtIso,
            notes: mergedNotes,
            followUpCols,
          };
          if (followUpCols.threadIdCol && sanitizedThreadId) patch.threadId = sanitizedThreadId;
          if (followUpCols.followupStageCol) patch.followupStage = 1;
          if (followUpCols.nextActionDateCol) patch.nextActionDate = nextActionDate;
          applyOutreachSnapshotRowMutation_(pipelineSnapshot, claim.tabName, claim.rowIndex, patch);
        } else {
          const auditNote =
            '[' +
            nowIso +
            '] Recovered stale SENDING row: no matching sent email found in Gmail Sent (interrupted send); marked ERROR';
          const mergedNotes = sanitizeCellValue(
            existingNotes ? existingNotes + ' | ' + auditNote : auditNote
          );
          writeRowCellsBatched_(sheet, claim.rowIndex, [
            { col: 1, value: 'ERROR' },
            { col: 10, value: mergedNotes },
          ]);
          pendingWritesCount++;
          summary.resolvedError++;
          applyOutreachSnapshotRowMutation_(pipelineSnapshot, claim.tabName, claim.rowIndex, {
            status: 'ERROR',
            notes: mergedNotes,
          });
        }
      } else if (claim.kind === 'followup_claim') {
        if (liveStatus !== 'SENT') continue;
        if (!(claim.tabName in followUpColsByTab)) {
          followUpColsByTab[claim.tabName] = resolveFollowUpColumns_(sheet, { ensure: true });
        }
        const followUpCols = followUpColsByTab[claim.tabName];
        if (!followUpCols.followupStageCol) continue;

        const liveStage = String(
          sheet.getRange(claim.rowIndex, followUpCols.followupStageCol).getValue() || ''
        )
          .trim()
          .toUpperCase();
        if (liveStage !== FOLLOWUP_CLAIM_STAGE) continue;

        if (check.delivered) {
          const auditNote =
            '[' +
            nowIso +
            '] Recovered stale FOLLOWUP_SENDING claim via Gmail thread verification (finalized stage 2)';
          const mergedNotes = sanitizeCellValue(
            existingNotes ? existingNotes + ' | ' + auditNote : auditNote
          );
          if (
            followUpCols.nextActionDateCol &&
            followUpCols.nextActionDateCol < followUpCols.followupStageCol - 1
          ) {
            writeRowCellsBatched_(sheet, claim.rowIndex, [
              { col: 10, value: mergedNotes },
              { col: followUpCols.followupStageCol, value: MAX_FOLLOWUP_STAGE },
            ]);
            writeRowCellsBatched_(sheet, claim.rowIndex, [
              { col: followUpCols.nextActionDateCol, value: '' },
            ]);
          } else {
            const updates = [
              { col: 10, value: mergedNotes },
              { col: followUpCols.followupStageCol, value: MAX_FOLLOWUP_STAGE },
            ];
            if (followUpCols.nextActionDateCol) {
              updates.push({ col: followUpCols.nextActionDateCol, value: '' });
            }
            writeRowCellsBatched_(sheet, claim.rowIndex, updates);
          }
          pendingWritesCount++;
          summary.resolvedFollowUpStage2++;
          applyOutreachSnapshotRowMutation_(pipelineSnapshot, claim.tabName, claim.rowIndex, {
            followupStage: MAX_FOLLOWUP_STAGE,
            nextActionDate: '',
            notes: mergedNotes,
            followUpCols,
          });
        } else {
          const backoffDate = computeNextActionDateIso(nowMs, FOLLOWUP_ERROR_BACKOFF_DAYS);
          const auditNote =
            '[' +
            nowIso +
            '] Recovered stale FOLLOWUP_SENDING claim: follow-up not found in Gmail thread (restored stage 1, backoff until ' +
            backoffDate +
            ')';
          const mergedNotes = sanitizeCellValue(
            existingNotes ? existingNotes + ' | ' + auditNote : auditNote
          );
          const updates = [
            { col: 10, value: mergedNotes },
            { col: followUpCols.followupStageCol, value: 1 },
          ];
          if (followUpCols.nextActionDateCol) {
            updates.push({ col: followUpCols.nextActionDateCol, value: backoffDate });
          }
          writeRowCellsBatched_(sheet, claim.rowIndex, updates);
          pendingWritesCount++;
          summary.resolvedFollowUpRestored++;
          applyOutreachSnapshotRowMutation_(pipelineSnapshot, claim.tabName, claim.rowIndex, {
            followupStage: 1,
            nextActionDate: backoffDate,
            notes: mergedNotes,
            followUpCols,
          });
        }
      }
    } catch (applyErr) {
      summary.errors++;
      invalidateOutreachTabSnapshot_(pipelineSnapshot, claim.tabName);
      Logger.log(
        'Warning: failed to apply stale-claim recovery for [' +
          claim.tabName +
          '] row ' +
          claim.rowIndex +
          ': ' +
          applyErr
      );
    }
  }

  if (pendingWritesCount > 0) {
    safeSpreadsheetFlush();
  }

  return summary;
}

/**
 * End-to-end stale-claim reconciliation helper that scans loaded tab snapshots under ScriptLock,
 * verifies any stale SENDING or FOLLOWUP_SENDING rows against Gmail OUTSIDE ScriptLock, and
 * writes back verified states under ScriptLock. Safe to call standalone (checks active send lease)
 * or inside a send runner that already holds OUTREACH_SEND_LEASE (opts.hasSendLease === true).
 */
function reconcileStaleOutreachClaims_(ss, options) {
  const opts = options || {};
  const spreadsheet = ss || getTargetSpreadsheet();
  const pipelineSnapshot = opts.pipelineSnapshot || createOutreachPipelineSnapshot_(spreadsheet);
  const startTimeMs =
    typeof opts.startTimeMs === 'number' && Number.isFinite(opts.startTimeMs)
      ? opts.startTimeMs
      : Date.now();
  const tabs = opts.tabs || [OUTREACH_TAB_EN, OUTREACH_TAB_ES, OUTREACH_TAB_PT];

  if (opts.hasSendLease !== true) {
    const existingLeaseRead = readOutreachSendLeaseUnlocked_();
    const existingLease = existingLeaseRead.ok ? existingLeaseRead.lease : null;
    if (!existingLeaseRead.ok || (existingLease && existingLease.expiresAtMs > Date.now())) {
      return {
        scanned: 0,
        resolvedSent: 0,
        resolvedError: 0,
        resolvedFollowUpStage2: 0,
        resolvedFollowUpRestored: 0,
        unverified: 0,
        errors: 0,
        skippedActiveLease: true,
      };
    }
  }

  const staleClaims = withOutreachWriteLock_(
    OUTREACH_SEND_LOCK_WAIT_MS,
    'stale outreach claim scan',
    () => collectStaleOutreachClaimsFromSnapshot_(spreadsheet, pipelineSnapshot, tabs),
    { flush: false }
  );

  if (staleClaims.length === 0) {
    return {
      scanned: 0,
      resolvedSent: 0,
      resolvedError: 0,
      resolvedFollowUpStage2: 0,
      resolvedFollowUpRestored: 0,
      unverified: 0,
      errors: 0,
      skippedActiveLease: false,
    };
  }

  const verifiedList = verifyStaleOutreachClaimsAgainstGmail_(staleClaims, {
    startTimeMs,
    selfAddresses: opts.selfAddresses || getOutreachSelfAddresses_(),
  });

  const summary = withOutreachWriteLock_(
    INGEST_LOCK_WAIT_MS,
    'stale outreach claim writeback',
    () =>
      applyVerifiedStaleOutreachClaims_(spreadsheet, verifiedList, {
        pipelineSnapshot,
      }),
    { flush: false }
  );
  summary.skippedActiveLease = false;
  return summary;
}

/**
 * Validates required compliance Script Properties, bounce circuit breaker state, optional daily
 * cap exhaustion, and Gmail quota reserve before an outreach send loop starts.
 */
function validateOutreachSendPreflight_(options) {
  const opts = options || {};
  const buildResult = (fields) => ({
    ...(opts.baseResult || {}),
    ...fields,
    ...(opts.extraResultFields || {}),
  });
  const complianceConfig = getOutreachComplianceConfig();

  if (!complianceConfig.isValid) {
    const configErrorMsg = `${opts.compliancePrefix}: missing or invalid required Script Properties (${complianceConfig.missing.join(', ')}). Configure OUTREACH_SENDER_NAME and OUTREACH_REPLY_TO in Project Settings -> Script Properties.`;
    Logger.log(configErrorMsg);
    const alertTitle =
      opts.showAlert && opts.complianceAlertTitle ? opts.complianceAlertTitle : null;
    const alertBody = alertTitle ? configErrorMsg : null;
    return {
      ok: false,
      alertTitle,
      alertBody,
      result: buildResult({
        errors: 1,
        stoppedReason: 'missing_compliance_config',
        configError: configErrorMsg,
        missingProperties: complianceConfig.missing,
        remainingQuota: MailApp.getRemainingDailyQuota(),
      }),
    };
  }

  const circuitBreaker = evaluateBounceCircuitBreaker(
    opts.ss || null,
    opts.runHardBounces || 0,
    opts.pipelineSnapshot || null
  );
  const allowRateTripped = opts.allowRateTripped === true;
  const allowPerTabIsolation = opts.allowPerTabIsolation === true;
  const targetTabName = opts.tabName ? String(opts.tabName).trim() : '';
  const targetTabBreaker =
    targetTabName && circuitBreaker && circuitBreaker.byTab
      ? circuitBreaker.byTab[targetTabName] || null
      : null;
  let breakerBlocksSend = false;
  if (circuitBreaker) {
    if (allowRateTripped) {
      breakerBlocksSend = Boolean(
        circuitBreaker.burstTripped || circuitBreaker.persistedCooldownActive
      );
    } else if (allowPerTabIsolation) {
      const globalBurstBlocked = Boolean(
        circuitBreaker.burstTripped || circuitBreaker.persistedCooldownActive
      );
      const anyEligibleTab = Boolean(
        circuitBreaker.byTab &&
        Object.keys(circuitBreaker.byTab).some((tName) => {
          const tb = circuitBreaker.byTab[tName];
          return (
            tb &&
            (tb.readyCount || 0) > 0 &&
            (tb.state === 'ACTIVE' || (tb.state === 'CANARY' && tb.canaryCap > 0))
          );
        })
      );
      breakerBlocksSend = globalBurstBlocked || (circuitBreaker.tripped && !anyEligibleTab);
    } else if (targetTabBreaker) {
      breakerBlocksSend = Boolean(
        circuitBreaker.burstTripped ||
        circuitBreaker.persistedCooldownActive ||
        targetTabBreaker.tripped
      );
    } else {
      breakerBlocksSend = Boolean(circuitBreaker.tripped);
    }
  }
  if (breakerBlocksSend) {
    const remainingQuota = MailApp.getRemainingDailyQuota();
    const cooldownDetail = circuitBreaker.cooldownUntil
      ? ` Cooldown active until ${circuitBreaker.cooldownUntil}.`
      : '';
    const breakerMsg =
      `${opts.compliancePrefix || 'Blocked outreach send'}: paused by bounce circuit breaker (${circuitBreaker.reason}).` +
      ` Rate: ${circuitBreaker.bounceRatePct}% (${circuitBreaker.bouncedCount}/${circuitBreaker.totalDispatched}),` +
      ` run bounces: ${circuitBreaker.runHardBounces}.${cooldownDetail}` +
      ' Review and clean bounced addresses, then run clearBounceCircuitBreakerCooldown() (or use Playmaker Outreach menu item 13 / doPost action "clear_bounce_circuit_breaker") to clear any active cooldown and reset the rolling bounce window watermark.';
    Logger.log(breakerMsg);
    const alertTitle = opts.showAlert
      ? opts.bounceAlertTitle ||
        opts.quotaAlertTitle ||
        'Outreach Send Paused — Bounce Circuit Breaker'
      : null;
    const alertBody = alertTitle ? breakerMsg : null;
    return {
      ok: false,
      alertTitle,
      alertBody,
      result: buildResult({
        stoppedReason: 'bounce_circuit_breaker',
        circuitBreaker: circuitBreaker,
        remainingQuota: remainingQuota,
      }),
    };
  }
  if (allowRateTripped && circuitBreaker && circuitBreaker.rateTripped) {
    Logger.log(
      `${opts.compliancePrefix || 'Outreach send'}: proceeding despite cold-outreach bounce rate lockout` +
        ` (${circuitBreaker.bounceRatePct}%, ${circuitBreaker.bouncedCount}/${circuitBreaker.totalDispatched})` +
        ' because no burst cooldown is active.'
    );
  }

  const quotaReserve = getConfiguredIntProperty(QUOTA_RESERVE_PROPERTY, DEFAULT_QUOTA_RESERVE, 0);
  const remainingQuota = MailApp.getRemainingDailyQuota();

  if (typeof opts.maxSends === 'number' && opts.maxSends <= 0) {
    return {
      ok: false,
      alertTitle: null,
      alertBody: null,
      result: buildResult({ stoppedReason: 'daily_cap', remainingQuota }),
    };
  }

  if (remainingQuota <= quotaReserve) {
    if (typeof opts.formatQuotaLog === 'function') {
      Logger.log(opts.formatQuotaLog(remainingQuota, quotaReserve));
    }
    const alertTitle =
      opts.showAlert && opts.quotaAlertTitle && typeof opts.formatQuotaAlertBody === 'function'
        ? opts.quotaAlertTitle
        : null;
    const alertBody = alertTitle ? opts.formatQuotaAlertBody(remainingQuota, quotaReserve) : null;
    return {
      ok: false,
      alertTitle,
      alertBody,
      result: buildResult({ stoppedReason: 'quota_reserve', remainingQuota }),
    };
  }

  return { ok: true, complianceConfig, quotaReserve, remainingQuota, circuitBreaker };
}

/**
 * Coalesces a list of single-row { col, value } updates into minimal contiguous
 * 1xN SpreadsheetApp setValues() calls, sorted ascending by 1-based column index.
 * Returns the number of setValues() RPCs issued.
 */
function writeRowCellsBatched_(sheet, rowIndex, cellUpdates) {
  if (!sheet || !Array.isArray(cellUpdates) || cellUpdates.length === 0) {
    return 0;
  }

  const dedupedByCol = Object.create(null);
  const cols = [];
  for (let i = 0; i < cellUpdates.length; i++) {
    const entry = cellUpdates[i];
    if (!entry || typeof entry.col !== 'number' || !Number.isFinite(entry.col)) continue;
    const col = Math.floor(entry.col);
    if (col < 1) continue;
    if (!(col in dedupedByCol)) {
      cols.push(col);
    }
    dedupedByCol[col] = entry.value;
  }

  if (cols.length === 0) {
    return 0;
  }

  cols.sort((a, b) => a - b);

  let rpcCount = 0;
  let runStartCol = cols[0];
  let runValues = [dedupedByCol[runStartCol]];

  for (let i = 1; i < cols.length; i++) {
    const col = cols[i];
    if (col === runStartCol + runValues.length) {
      runValues.push(dedupedByCol[col]);
    } else {
      sheet.getRange(rowIndex, runStartCol, 1, runValues.length).setValues([runValues]);
      rpcCount++;
      runStartCol = col;
      runValues = [dedupedByCol[col]];
    }
  }

  sheet.getRange(rowIndex, runStartCol, 1, runValues.length).setValues([runValues]);
  rpcCount++;
  return rpcCount;
}

/**
 * Coalesces sparse { rowIndex, value } updates for a single column into minimal contiguous
 * Nx1 SpreadsheetApp setValues() calls, sorted ascending by 1-based row index.
 * Never writes untouched rows. Returns the number of setValues() RPCs issued.
 */
function writeColumnCellUpdatesBatched_(sheet, col, rowUpdates) {
  if (!sheet || typeof col !== 'number' || !Number.isFinite(col) || col < 1) {
    return 0;
  }
  if (!Array.isArray(rowUpdates) || rowUpdates.length === 0) {
    return 0;
  }

  const dedupedByRow = Object.create(null);
  const rows = [];
  for (let i = 0; i < rowUpdates.length; i++) {
    const entry = rowUpdates[i];
    if (!entry || typeof entry.rowIndex !== 'number' || !Number.isFinite(entry.rowIndex)) continue;
    const rowIndex = Math.floor(entry.rowIndex);
    if (rowIndex < 1) continue;
    if (!(rowIndex in dedupedByRow)) {
      rows.push(rowIndex);
    }
    dedupedByRow[rowIndex] = entry.value !== undefined ? entry.value : '';
  }

  if (rows.length === 0) {
    return 0;
  }

  rows.sort((a, b) => a - b);

  let rpcCount = 0;
  let runStartRow = rows[0];
  let runValues = [[dedupedByRow[runStartRow]]];

  for (let i = 1; i < rows.length; i++) {
    const rowIndex = rows[i];
    if (rowIndex === runStartRow + runValues.length) {
      runValues.push([dedupedByRow[rowIndex]]);
    } else {
      sheet.getRange(runStartRow, col, runValues.length, 1).setValues(runValues);
      rpcCount++;
      runStartRow = rowIndex;
      runValues = [[dedupedByRow[rowIndex]]];
    }
  }

  sheet.getRange(runStartRow, col, runValues.length, 1).setValues(runValues);
  rpcCount++;
  return rpcCount;
}

/**
 * Coalesces sparse 2D { rowIndex, col, value } cell updates into minimal contiguous
 * rectangular SpreadsheetApp setValues() blocks without touching unmodified rows or columns.
 * Returns the number of setValues() RPCs issued.
 */
function writeSparseCellUpdatesBatched_(sheet, cellUpdates) {
  if (!sheet || !Array.isArray(cellUpdates) || cellUpdates.length === 0) {
    return 0;
  }

  const byRow = Object.create(null);
  const rowNumbers = [];
  for (let i = 0; i < cellUpdates.length; i++) {
    const entry = cellUpdates[i];
    if (
      !entry ||
      typeof entry.rowIndex !== 'number' ||
      !Number.isFinite(entry.rowIndex) ||
      typeof entry.col !== 'number' ||
      !Number.isFinite(entry.col)
    ) {
      continue;
    }
    const rowIndex = Math.floor(entry.rowIndex);
    const col = Math.floor(entry.col);
    if (rowIndex < 1 || col < 1) continue;

    let rowMap = byRow[rowIndex];
    if (!rowMap) {
      rowMap = Object.create(null);
      byRow[rowIndex] = rowMap;
      rowNumbers.push(rowIndex);
    }
    rowMap[col] = entry.value !== undefined ? entry.value : '';
  }

  if (rowNumbers.length === 0) {
    return 0;
  }

  rowNumbers.sort((a, b) => a - b);

  const runsBySpanKey = Object.create(null);
  const spanKeys = [];

  for (let r = 0; r < rowNumbers.length; r++) {
    const rowIndex = rowNumbers[r];
    const rowMap = byRow[rowIndex];
    const cols = Object.keys(rowMap)
      .map((k) => Number(k))
      .sort((a, b) => a - b);
    if (cols.length === 0) continue;

    let runStartCol = cols[0];
    let runValues = [rowMap[runStartCol]];

    const pushRun = (startCol, values) => {
      const spanKey = startCol + ':' + values.length;
      let bucket = runsBySpanKey[spanKey];
      if (!bucket) {
        bucket = { startCol: startCol, numCols: values.length, rows: [] };
        runsBySpanKey[spanKey] = bucket;
        spanKeys.push(spanKey);
      }
      bucket.rows.push({ rowIndex: rowIndex, values: values });
    };

    for (let c = 1; c < cols.length; c++) {
      const col = cols[c];
      if (col === runStartCol + runValues.length) {
        runValues.push(rowMap[col]);
      } else {
        pushRun(runStartCol, runValues);
        runStartCol = col;
        runValues = [rowMap[col]];
      }
    }
    pushRun(runStartCol, runValues);
  }

  spanKeys.sort((a, b) => {
    const ba = runsBySpanKey[a];
    const bb = runsBySpanKey[b];
    if (ba.startCol !== bb.startCol) return ba.startCol - bb.startCol;
    return ba.numCols - bb.numCols;
  });

  let rpcCount = 0;
  for (let s = 0; s < spanKeys.length; s++) {
    const bucket = runsBySpanKey[spanKeys[s]];
    const bucketRows = bucket.rows;
    if (bucketRows.length === 0) continue;

    let blockStartRow = bucketRows[0].rowIndex;
    let blockMatrix = [bucketRows[0].values];

    for (let i = 1; i < bucketRows.length; i++) {
      const item = bucketRows[i];
      if (item.rowIndex === blockStartRow + blockMatrix.length) {
        blockMatrix.push(item.values);
      } else {
        sheet
          .getRange(blockStartRow, bucket.startCol, blockMatrix.length, bucket.numCols)
          .setValues(blockMatrix);
        rpcCount++;
        blockStartRow = item.rowIndex;
        blockMatrix = [item.values];
      }
    }

    sheet
      .getRange(blockStartRow, bucket.startCol, blockMatrix.length, bucket.numCols)
      .setValues(blockMatrix);
    rpcCount++;
  }

  return rpcCount;
}

/**
 * Deletes sheet rows in descending order, coalescing contiguous row indices into
 * minimal sheet.deleteRows(startRow, count) calls when available.
 * Falls back to descending sheet.deleteRow(rowIndex) only when sheet.deleteRows is absent.
 * Returns the number of delete RPCs issued.
 */
function deleteSheetRowsBatched_(sheet, rowIndices) {
  if (!sheet || !Array.isArray(rowIndices) || rowIndices.length === 0) {
    return 0;
  }

  const seen = Object.create(null);
  const uniqueRows = [];
  for (let i = 0; i < rowIndices.length; i++) {
    const raw = rowIndices[i];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const rowIndex = Math.floor(raw);
    if (rowIndex < 1 || seen[rowIndex]) continue;
    seen[rowIndex] = true;
    uniqueRows.push(rowIndex);
  }

  if (uniqueRows.length === 0) {
    return 0;
  }

  uniqueRows.sort((a, b) => b - a);

  const runs = [];
  let runEnd = uniqueRows[0];
  let runStart = uniqueRows[0];

  for (let i = 1; i < uniqueRows.length; i++) {
    const rowIndex = uniqueRows[i];
    if (rowIndex === runStart - 1) {
      runStart = rowIndex;
    } else {
      runs.push({ startRow: runStart, count: runEnd - runStart + 1 });
      runEnd = rowIndex;
      runStart = rowIndex;
    }
  }
  runs.push({ startRow: runStart, count: runEnd - runStart + 1 });

  const hasDeleteRows = typeof sheet.deleteRows === 'function';
  let rpcCount = 0;
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    if (hasDeleteRows) {
      sheet.deleteRows(run.startRow, run.count);
      rpcCount++;
    } else {
      for (let r = run.startRow + run.count - 1; r >= run.startRow; r--) {
        sheet.deleteRow(r);
        rpcCount++;
      }
    }
  }

  return rpcCount;
}

/**
 * Dispatches a single READY initial outreach row with brief ScriptLock critical sections:
 * 1. Pre-send ScriptLock: refreshes send lease heartbeat, syncs concurrent suppression updates,
 *    re-verifies live row status & duplicate suppression, hydrates Subject/Body if needed,
 *    validates blank fields & quota reserve, and marks row SENDING + flushes.
 * 2. Unlocked Gmail RPC: sends compliant email via GmailApp.createDraft + draft.send().
 * 3. Post-send ScriptLock (inside commitPostSendWriteback_): re-checks live status so concurrent
 *    suppression (UNSUBSCRIBED/REPLIED/BOUNCED) is never downgraded to SENT while still recording
 *    Sent Timestamp, Thread ID, and merged notes, then flushes.
 */
function dispatchInitialOutreachRow_(sheet, rowItem, context) {
  const normalizedRecipient = rowItem.recipient.toLowerCase();
  const snapshot = context && context.pipelineSnapshot ? context.pipelineSnapshot : null;
  const snapshotTabName = (context && (context.tabName || context.suppressionTabLabel)) || null;
  const leaseHandle = context && context.leaseHandle ? context.leaseHandle : null;
  const suppressionState = context && context.suppressionState ? context.suppressionState : null;
  const spreadsheet = (context && context.ss) || (snapshot && snapshot.ss) || null;
  let remainingQuota =
    typeof context.remainingQuota === 'number' && Number.isFinite(context.remainingQuota)
      ? context.remainingQuota
      : MailApp.getRemainingDailyQuota();

  let compliantBody = '';
  let preSendOutcome;

  try {
    preSendOutcome = withOutreachWriteLock_(
      OUTREACH_SEND_LOCK_WAIT_MS,
      'outreach pre-send check',
      () => {
        if (leaseHandle && typeof leaseHandle.refreshUnlocked === 'function') {
          if (!leaseHandle.refreshUnlocked()) {
            Logger.log(
              `Aborted initial outreach [${snapshotTabName || sheet.getName()}] row ${rowItem.rowIndex} (${rowItem.recipient}): lost OUTREACH_SEND_LEASE during pre-send refresh`
            );
            return { proceed: false, result: { status: 'locked', remainingQuota } };
          }
        }

        if (suppressionState) {
          const liveVersion = getOutreachSuppressionVersion_();
          if (liveVersion && liveVersion !== suppressionState.version) {
            const refreshedSuppressed = buildSuppressedRecipientsMap(spreadsheet, null);
            refreshedSuppressed.forEach((info, email) => {
              context.suppressedRecipients.set(email, info);
            });
            suppressionState.version = liveVersion;
          }
        }

        const liveStatus = String(sheet.getRange(rowItem.rowIndex, 1).getValue() || '')
          .trim()
          .toUpperCase();
        const fallbackUrl = rowItem.fallbackUrl || rowItem.website || rowItem.url || '';
        if (liveStatus !== 'READY') {
          applyOutreachSnapshotRowMutation_(snapshot, snapshotTabName, rowItem.rowIndex, {
            status: liveStatus,
          });
          if (SUPPRESSED_SEND_STATUSES.indexOf(liveStatus) !== -1) {
            addSuppressionKeys_(
              context.suppressedRecipients,
              { email: normalizedRecipient, fallbackUrl, company: rowItem.company },
              { status: liveStatus, tab: context.suppressionTabLabel }
            );
          }
          Logger.log(
            `Skipped initial outreach [${snapshotTabName || sheet.getName()}] row ${rowItem.rowIndex} (${rowItem.recipient}): live status is ${liveStatus || '(blank)'} (expected READY)`
          );
          return { proceed: false, result: { status: 'skipped', remainingQuota } };
        }

        const suppressionMatch = findSuppressionMatch_(context.suppressedRecipients, {
          email: normalizedRecipient,
          fallbackUrl,
          company: rowItem.company,
        });
        if (suppressionMatch) {
          const matchInfo = suppressionMatch.info;
          const matchLabel =
            suppressionMatch.matchType === 'email'
              ? 'duplicate recipient'
              : `duplicate partner (${suppressionMatch.matchType})`;
          const dedupeNote = `Skipped ${matchLabel}: already marked ${matchInfo.status} in ${matchInfo.tab}`;
          const sanitizedDedupeNote = sanitizeCellValue(dedupeNote);
          try {
            writeRowCellsBatched_(sheet, rowItem.rowIndex, [
              { col: 1, value: 'SKIP' },
              { col: 10, value: sanitizedDedupeNote },
            ]);
          } catch (writeErr) {
            invalidateOutreachTabSnapshot_(snapshot, snapshotTabName);
            throw writeErr;
          }
          if (typeof context.formatDuplicateLog === 'function') {
            Logger.log(context.formatDuplicateLog(rowItem, dedupeNote));
          }
          return {
            proceed: false,
            snapshotPatch: { status: 'SKIP', notes: sanitizedDedupeNote },
            result: { status: 'skipped', remainingQuota },
          };
        }

        const preSendBlockReason = getPreSendBlockReason_(
          normalizedRecipient,
          rowItem.company,
          fallbackUrl
        );
        if (preSendBlockReason) {
          const sanitizedBlockNote = sanitizeCellValue(
            `Skipped blocked recipient (${preSendBlockReason})`
          );
          try {
            writeRowCellsBatched_(sheet, rowItem.rowIndex, [
              { col: 1, value: 'SKIP' },
              { col: 10, value: sanitizedBlockNote },
            ]);
          } catch (writeErr) {
            invalidateOutreachTabSnapshot_(snapshot, snapshotTabName);
            throw writeErr;
          }
          Logger.log(
            `Blocked pre-send [${snapshotTabName || sheet.getName()}] row ${rowItem.rowIndex} (${rowItem.recipient}): ${preSendBlockReason}`
          );
          return {
            proceed: false,
            snapshotPatch: { status: 'SKIP', notes: sanitizedBlockNote },
            result: { status: 'skipped', reason: 'blocked_pre_send', remainingQuota },
          };
        }

        if (context.hydrateBeforeSend && !rowItem.hydrated) {
          hydrateOutreachRowContent_(sheet, rowItem);
        }

        if (!rowItem.subject || !rowItem.body) {
          const missingFields =
            !rowItem.subject && !rowItem.body
              ? 'subject and body'
              : !rowItem.subject
                ? 'subject'
                : 'body';
          const sanitizedBlankNote = sanitizeCellValue(
            `Blocked send: blank email ${missingFields}`
          );
          try {
            writeRowCellsBatched_(sheet, rowItem.rowIndex, [
              { col: 1, value: 'ERROR' },
              { col: 10, value: sanitizedBlankNote },
            ]);
          } catch (writeErr) {
            invalidateOutreachTabSnapshot_(snapshot, snapshotTabName);
            throw writeErr;
          }
          if (typeof context.formatBlankLog === 'function') {
            Logger.log(context.formatBlankLog(rowItem, missingFields));
          }
          return {
            proceed: false,
            snapshotPatch: { status: 'ERROR', notes: sanitizedBlankNote },
            result: { status: 'error', remainingQuota },
          };
        }

        if (remainingQuota <= context.quotaReserve) {
          return { proceed: false, result: { status: 'quota_reserve', remainingQuota } };
        }

        compliantBody = ensureOutboundBodyCompliance(
          rowItem.body,
          context.language !== undefined ? context.language : context.isSpanish,
          context.complianceConfig
        );
        writeRowCellsBatched_(sheet, rowItem.rowIndex, [{ col: 1, value: 'SENDING' }]);
        return { proceed: true, snapshotPatch: { status: 'SENDING' } };
      }
    );
  } catch (preSendErr) {
    if (preSendErr && preSendErr.code === 'locked') {
      return { status: 'locked', remainingQuota };
    }
    throw preSendErr;
  }

  if (preSendOutcome && preSendOutcome.snapshotPatch) {
    applyOutreachSnapshotRowMutation_(
      snapshot,
      snapshotTabName,
      rowItem.rowIndex,
      preSendOutcome.snapshotPatch
    );
  }

  if (!preSendOutcome || !preSendOutcome.proceed) {
    return preSendOutcome ? preSendOutcome.result : { status: 'skipped', remainingQuota };
  }

  let emailSent = false;
  let followUpCols = context.followUpCols || null;
  try {
    const threadId = sendInitialEmailAndCaptureThreadId(
      rowItem.recipient,
      rowItem.subject,
      compliantBody,
      { name: context.complianceConfig.senderName, replyTo: context.complianceConfig.replyTo }
    );
    emailSent = true;
    remainingQuota = Math.max(0, remainingQuota - 1);
    const fallbackUrl = rowItem.fallbackUrl || rowItem.website || rowItem.url || '';
    addSuppressionKeys_(
      context.suppressedRecipients,
      { email: normalizedRecipient, fallbackUrl, company: rowItem.company },
      { status: 'SENT', tab: context.suppressionTabLabel }
    );

    const sentAtMs = Date.now();
    const sentAtIso = new Date(sentAtMs).toISOString();
    const nextActionDate = computeNextActionDateIso(sentAtMs, FOLLOWUP_DELAY_DAYS);
    const sanitizedThreadId = sanitizeCellValue(threadId);
    const tabNameForLedger =
      (context && context.tabName) ||
      (sheet && typeof sheet.getName === 'function' ? sheet.getName() : '');

    let finalWrittenStatus = 'SENT';
    let finalWrittenNotes = context.successNote;
    let preserveSuppression = false;

    const writebackResult = commitPostSendWriteback_({
      startTimeMs: context.startTimeMs,
      writeFn: () => {
        withOutreachWriteLock_(INGEST_LOCK_WAIT_MS, 'outreach post-send writeback', () => {
          followUpCols = followUpCols || resolveFollowUpColumns_(sheet, { ensure: true });
          const livePostSendStatus = String(sheet.getRange(rowItem.rowIndex, 1).getValue() || '')
            .trim()
            .toUpperCase();
          preserveSuppression = CONCURRENT_SUPPRESSION_STATUSES.indexOf(livePostSendStatus) !== -1;

          const cellUpdates = [];
          if (preserveSuppression) {
            finalWrittenStatus = livePostSendStatus;
            const existingNotes = String(
              sheet.getRange(rowItem.rowIndex, 10).getValue() || ''
            ).trim();
            finalWrittenNotes = sanitizeCellValue(
              existingNotes ? existingNotes + ' | ' + context.successNote : context.successNote
            );
            cellUpdates.push({ col: 9, value: sentAtIso });
            cellUpdates.push({ col: 10, value: finalWrittenNotes });
            if (followUpCols.threadIdCol) {
              cellUpdates.push({ col: followUpCols.threadIdCol, value: sanitizedThreadId });
            }
          } else {
            finalWrittenStatus = 'SENT';
            finalWrittenNotes = context.successNote;
            cellUpdates.push({ col: 1, value: 'SENT' });
            cellUpdates.push({ col: 9, value: sentAtIso });
            cellUpdates.push({ col: 10, value: context.successNote });
            if (followUpCols.threadIdCol) {
              cellUpdates.push({ col: followUpCols.threadIdCol, value: sanitizedThreadId });
            }
            if (followUpCols.followupStageCol) {
              cellUpdates.push({ col: followUpCols.followupStageCol, value: 1 });
            }
            if (followUpCols.nextActionDateCol) {
              cellUpdates.push({ col: followUpCols.nextActionDateCol, value: nextActionDate });
            }
          }
          writeRowCellsBatched_(sheet, rowItem.rowIndex, cellUpdates);
        });
      },
      ledgerEntry: {
        k: 'i',
        t: encodeLedgerTabCode_(tabNameForLedger),
        r: rowItem.rowIndex,
        e: normalizedRecipient,
        c: rowItem.company ? String(rowItem.company).trim() : '',
        ts: sentAtMs,
        tid: threadId ? String(threadId) : '',
        na: nextActionDate,
        n: encodeLedgerInitialNote_(context.successNote),
      },
    });

    if (!writebackResult.ok) {
      invalidateOutreachTabSnapshot_(snapshot, snapshotTabName);
      Logger.log(
        `Post-send sheet writeback failed for ${rowItem.recipient} (row ${rowItem.rowIndex}; email already sent, preserving non-ERROR state): ${writebackResult.error}`
      );
      return { status: 'sent', remainingQuota, followUpCols };
    }

    if (preserveSuppression) {
      addSuppressionKeys_(
        context.suppressedRecipients,
        { email: normalizedRecipient, fallbackUrl, company: rowItem.company },
        { status: finalWrittenStatus, tab: context.suppressionTabLabel }
      );
    }

    const sentPatch = {
      status: finalWrittenStatus,
      sentTimestamp: sentAtIso,
      notes: finalWrittenNotes,
      followUpCols,
    };
    if (followUpCols.threadIdCol) {
      sentPatch.threadId = sanitizedThreadId;
    }
    if (!preserveSuppression) {
      if (followUpCols.followupStageCol) {
        sentPatch.followupStage = 1;
      }
      if (followUpCols.nextActionDateCol) {
        sentPatch.nextActionDate = nextActionDate;
      }
    }
    applyOutreachSnapshotRowMutation_(snapshot, snapshotTabName, rowItem.rowIndex, sentPatch);
    if (typeof context.formatSuccessLog === 'function') {
      Logger.log(context.formatSuccessLog(rowItem));
    }
    return { status: 'sent', remainingQuota, followUpCols };
  } catch (err) {
    if (emailSent) {
      invalidateOutreachTabSnapshot_(snapshot, snapshotTabName);
      Logger.log(
        `Post-send sheet writeback failed for ${rowItem.recipient} (row ${rowItem.rowIndex}; email already sent, preserving non-ERROR state): ${err}`
      );
      return { status: 'sent', remainingQuota, followUpCols };
    }
    const sanitizedErrNote = sanitizeCellValue(err.message || String(err));
    try {
      withOutreachWriteLock_(INGEST_LOCK_WAIT_MS, 'outreach send error writeback', () => {
        const liveErrStatus = String(sheet.getRange(rowItem.rowIndex, 1).getValue() || '')
          .trim()
          .toUpperCase();
        const isSuppressed = CONCURRENT_SUPPRESSION_STATUSES.indexOf(liveErrStatus) !== -1;
        if (isSuppressed) {
          const existingNotes = String(
            sheet.getRange(rowItem.rowIndex, 10).getValue() || ''
          ).trim();
          const mergedNote = sanitizeCellValue(
            existingNotes ? existingNotes + ' | ' + sanitizedErrNote : sanitizedErrNote
          );
          writeRowCellsBatched_(sheet, rowItem.rowIndex, [{ col: 10, value: mergedNote }]);
          applyOutreachSnapshotRowMutation_(snapshot, snapshotTabName, rowItem.rowIndex, {
            status: liveErrStatus,
            notes: mergedNote,
          });
        } else {
          writeRowCellsBatched_(sheet, rowItem.rowIndex, [
            { col: 1, value: 'ERROR' },
            { col: 10, value: sanitizedErrNote },
          ]);
          applyOutreachSnapshotRowMutation_(snapshot, snapshotTabName, rowItem.rowIndex, {
            status: 'ERROR',
            notes: sanitizedErrNote,
          });
        }
      });
    } catch (writeErr) {
      invalidateOutreachTabSnapshot_(snapshot, snapshotTabName);
      Logger.log(
        `Warning: failed to write ERROR status for ${rowItem.recipient} (row ${rowItem.rowIndex}) after send failure (${err}); row remains SENDING for automatic Gmail-verified stale-SENDING reconciliation on the next run: ${writeErr}`
      );
    }
    if (typeof context.formatErrorLog === 'function') {
      Logger.log(context.formatErrorLog(rowItem, err));
    }
    return { status: 'error', remainingQuota };
  }
}

/**
 * Sleeps for a jittered pacing delay when execution time budget still remains.
 */
function paceOutreachSend_(startTimeMs) {
  if (Date.now() - startTimeMs < MAX_EXECUTION_MS) {
    Utilities.sleep(getRandomSendDelayMs());
  }
}

/**
 * Sends pending emails for the currently selected active tab (or targetTabName / Spanish by default)
 * with concurrency locking, Gmail quota reserve checks, per-run send cap,
 * blank subject/body guards, immediate SpreadsheetApp.flush() durability,
 * cross-tab/same-run deduplication, jittered pacing, execution-time budgeting,
 * operator UI alerts, and deduplicated ScriptApp auto-resume triggers.
 */
function batchSendActiveTabOutreach(targetTabName, options) {
  const fromResumeTrigger = Boolean(options && options.fromResumeTrigger === true);
  const baseResult = { sent: 0, skipped: 0, errors: 0 };
  const lockedResult = {
    ...baseResult,
    stoppedReason: 'locked',
    remainingQuota: null,
    resumeScheduled: false,
  };
  const outcome = withOutreachSendLease_(
    {
      runner: 'batchSendActiveTabOutreach',
      returnOutcome: true,
      lockedLogMessage:
        'Batch send skipped: another send run is already active (send lease unavailable).',
      showAlert: true,
      lockedAlertTitle: 'Outreach Batch Skipped',
      lockedAlertBody:
        'Another outreach send run is already active. Wait for it to finish before starting a new batch.',
      lockedResult,
    },
    (leaseHandle) => {
      if (fromResumeTrigger) {
        try {
          clearPendingResumeTriggers(RESUME_TRIGGER_HANDLER);
        } catch (err) {
          Logger.log('Warning: could not clear fired resume trigger: ' + err);
        }
      }
      const startTimeMs = Date.now();
      const ss = getTargetSpreadsheet();
      const batchSnapshot = createOutreachPipelineSnapshot_(ss);

      try {
        const runBatchInitialReadLocked = (verifiedStaleClaims) =>
          withOutreachWriteLock_(
            OUTREACH_SEND_LOCK_WAIT_MS,
            'batch outreach initial read',
            () => {
              if (Array.isArray(verifiedStaleClaims) && verifiedStaleClaims.length > 0) {
                applyVerifiedStaleOutreachClaims_(ss, verifiedStaleClaims, {
                  pipelineSnapshot: batchSnapshot,
                });
              }

              let sheet = null;
              if (ALL_OUTREACH_TABS.indexOf(targetTabName) !== -1) {
                sheet = ss.getSheetByName(targetTabName);
              }
              if (!sheet) sheet = ss.getActiveSheet();
              if (!sheet || ALL_OUTREACH_TABS.indexOf(sheet.getName()) === -1) {
                sheet = ss.getSheetByName(OUTREACH_TAB_ES);
              }
              if (!sheet) {
                throw new Error(
                  'No se encontró la pestaña de outreach. Ejecuta la inicialización primero.'
                );
              }

              const tabName = sheet.getName();
              if (!verifiedStaleClaims) {
                reconcilePendingOutreachSentLedger_(ss, {
                  startTimeMs,
                  pipelineSnapshot: batchSnapshot,
                });
                const staleClaims = collectStaleOutreachClaimsFromSnapshot_(ss, batchSnapshot, [
                  OUTREACH_TAB_EN,
                  OUTREACH_TAB_ES,
                  OUTREACH_TAB_PT,
                ]);
                if (staleClaims.length > 0) {
                  return { staleClaims };
                }
              }

              const preflight = validateOutreachSendPreflight_({
                ss,
                tabName,
                pipelineSnapshot: batchSnapshot,
                compliancePrefix: `Blocked outreach send on ${tabName}`,
                showAlert: true,
                complianceAlertTitle: `Outreach Configuration Error — ${tabName}`,
                bounceAlertTitle: `Outreach Batch Paused — ${tabName}`,
                quotaAlertTitle: `Outreach Batch Stopped — ${tabName}`,
                formatQuotaLog: (rem, res) =>
                  `Batch send stopped before starting on ${tabName}: remaining Gmail quota (${rem}) is at or below reserve (${res}).`,
                formatQuotaAlertBody: (rem, res) =>
                  `Remaining Gmail quota (${rem}) is at or below the reserve (${res}). No emails were sent.`,
                baseResult,
                extraResultFields: { resumeScheduled: false },
              });
              if (!preflight.ok) {
                return {
                  earlyOutcome: {
                    result: preflight.result,
                    alertTitle: preflight.alertTitle,
                    alertBody: preflight.alertBody,
                  },
                };
              }

              const data = sheet.getDataRange().getValues();
              const suppressedRecipients =
                data.length > 1 ? buildSuppressedRecipientsMap(ss, batchSnapshot) : new Map();
              const suppressionVersion = getOutreachSuppressionVersion_();
              return {
                sheet,
                tabName,
                preflight,
                data,
                suppressedRecipients,
                suppressionVersion,
              };
            },
            { flush: false }
          );

        let initOutcome;
        try {
          initOutcome = runBatchInitialReadLocked(null);
          if (initOutcome && initOutcome.staleClaims && initOutcome.staleClaims.length > 0) {
            const verifiedStaleClaims = verifyStaleOutreachClaimsAgainstGmail_(
              initOutcome.staleClaims,
              { startTimeMs }
            );
            initOutcome = runBatchInitialReadLocked(verifiedStaleClaims);
          }
        } catch (lockErr) {
          if (lockErr && lockErr.code === 'locked') {
            return {
              result: lockedResult,
              alertTitle: 'Outreach Batch Skipped',
              alertBody:
                'Another outreach send run is already active. Wait for it to finish before starting a new batch.',
            };
          }
          throw lockErr;
        }

        if (initOutcome.earlyOutcome) {
          return initOutcome.earlyOutcome;
        }

        const { sheet, tabName, preflight, data, suppressedRecipients } = initOutcome;
        const suppressionState = { version: initOutcome.suppressionVersion };
        const { complianceConfig, quotaReserve } = preflight;
        let { remainingQuota } = preflight;
        const isSpanishTab = tabName === OUTREACH_TAB_ES;
        const tabLanguage = getOutreachLanguageForTab_(tabName);
        const batchSendCap = getConfiguredIntProperty(
          BATCH_SEND_CAP_PROPERTY,
          DEFAULT_BATCH_SEND_CAP,
          1
        );

        if (data.length <= 1) {
          scheduleResumeTrigger(tabName, 'completed');
          return {
            result: {
              ...baseResult,
              stoppedReason: 'completed',
              remainingQuota,
              resumeScheduled: false,
            },
            alertTitle: `Outreach Batch Complete — ${tabName}`,
            alertBody: `Sent: 0\nSkipped: 0\nErrors: 0\nStopped: completed\nRemaining Gmail quota: ${remainingQuota}`,
          };
        }

        let followUpCols = null;
        let sentCount = 0;
        let skippedCount = 0;
        let errorCount = 0;
        let stoppedReason = 'completed';
        let hasPendingFlush = false;

        for (let i = 1; i < data.length; i++) {
          const row = data[i];
          const status = String(row[0] || '')
            .trim()
            .toUpperCase();
          const recipient = String(row[3] || '').trim();
          if (status !== 'READY' || !recipient || !recipient.includes('@')) continue;

          if (Date.now() - startTimeMs >= MAX_EXECUTION_MS) {
            stoppedReason = 'time_limit';
            break;
          }
          if (sentCount >= batchSendCap) {
            stoppedReason = 'batch_cap';
            break;
          }

          const fallbackUrl = String(row[5] || '').trim();
          const dispatchResult = dispatchInitialOutreachRow_(
            sheet,
            {
              rowIndex: i + 1,
              company: row[1],
              recipient,
              fallbackUrl,
              website: fallbackUrl,
              subject: String(row[6] || '').trim(),
              body: String(row[7] || '').trim(),
            },
            {
              ss,
              leaseHandle,
              suppressionState,
              isSpanish: isSpanishTab,
              language: tabLanguage,
              complianceConfig,
              quotaReserve,
              remainingQuota,
              suppressedRecipients,
              followUpCols,
              startTimeMs,
              tabName,
              successNote: 'Successfully dispatched via Gmail',
              suppressionTabLabel: 'current run',
              formatDuplicateLog: (item, note) =>
                `Skipped duplicate email: ${item.recipient} (${note})`,
              formatBlankLog: (item, missing) =>
                `Blocked email to ${item.recipient}: blank ${missing}`,
              formatSuccessLog: (item) => `Sent email to: ${item.recipient} (${item.company})`,
              formatErrorLog: (item, err) => `Error sending to ${item.recipient}: ${err}`,
            }
          );

          if (typeof dispatchResult.remainingQuota === 'number') {
            remainingQuota = dispatchResult.remainingQuota;
          }
          if (dispatchResult.status === 'locked') {
            stoppedReason = 'locked';
            break;
          }
          if (dispatchResult.status === 'skipped') {
            skippedCount++;
            hasPendingFlush = true;
            continue;
          }
          if (dispatchResult.status === 'error') {
            errorCount++;
            hasPendingFlush = true;
            continue;
          }
          if (dispatchResult.status === 'quota_reserve') {
            stoppedReason = 'quota_reserve';
            break;
          }

          followUpCols = dispatchResult.followUpCols;
          sentCount++;
          hasPendingFlush = false;
          paceOutreachSend_(startTimeMs);
        }

        if (hasPendingFlush) {
          withOutreachWriteLock_(
            OUTREACH_SEND_LOCK_WAIT_MS,
            'batch outreach final flush',
            () => {}
          );
        }

        const resumeInfo = scheduleResumeTrigger(tabName, stoppedReason);
        const resumeScheduled = Boolean(resumeInfo && resumeInfo.scheduled);

        Logger.log(
          `Batch complete on ${tabName}. Sent: ${sentCount}, Skipped: ${skippedCount}, Errors: ${errorCount}, StoppedReason: ${stoppedReason}, RemainingQuota: ${remainingQuota}, ResumeScheduled: ${resumeScheduled}`
        );

        let alertSummary = `Sent: ${sentCount}\nSkipped: ${skippedCount}\nErrors: ${errorCount}\nStopped: ${stoppedReason}\nRemaining Gmail quota: ${remainingQuota}`;
        if (resumeScheduled) {
          alertSummary += `\nAuto-resume scheduled in ${Math.round(resumeInfo.delayMs / 60000)} min via ${resumeInfo.handler}.`;
        }

        return {
          result: {
            sent: sentCount,
            skipped: skippedCount,
            errors: errorCount,
            stoppedReason,
            remainingQuota,
            resumeScheduled,
          },
          alertTitle: `Outreach Batch Summary — ${tabName}`,
          alertBody: alertSummary,
        };
      } finally {
        clearOutreachPipelineSnapshot_(batchSnapshot);
      }
    }
  );

  if (outcome && outcome.alertTitle && outcome.alertBody) {
    showUiAlertIfAvailable(outcome.alertTitle, outcome.alertBody);
  }
  return outcome ? outcome.result : null;
}

const BOUNCE_EMAIL_TOKEN_REGEX =
  /[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+/gi;

/**
 * Single declarative inbound-monitoring registry keyed by outreach locale ('en', 'es', 'pt').
 * All runtime matchers for opt-out detection, auto-responder filtering, quoted-reply stripping,
 * and localized bounce parsing are compiled from this registry so adding or updating a locale
 * cannot drift across scanners.
 */
const OUTREACH_LOCALE_MONITORING_REGISTRY = Object.freeze({
  en: Object.freeze({
    tabName: OUTREACH_TAB_EN,
    optOutPhrases: Object.freeze([
      'unsubscribe',
      'opt[\\s-]+(?:me|us)[\\s-]+out',
      '(?:please|want to|like to)[\\s]+opt[\\s-]+out',
      'stop[\\s]+(?:emailing|contacting|messaging|sending)',
      'do[\\s]+not[\\s]+(?:contact|email)',
      "don'?t[\\s]+(?:contact|email)",
      'remove[\\s]+(?:me|us|my[\\s]+email|our[\\s]+email|this[\\s]+address)',
      'remove[\\s]+(?:(?:me|us|my[\\s]+email|our[\\s]+email|this[\\s]+email|this[\\s]+address)[\\s]+)?from[\\s]+(?:your|the|this)[\\s]+(?:list|mailing[\\s]+list|emails?|outreach)',
      'take[\\s]+(?:me|us)[\\s]+off[\\s]+(?:your|the|this)[\\s]+(?:list|mailing[\\s]+list)',
    ]),
    optOutStandaloneWords: Object.freeze(['stop', 'opt[\\s-]?out']),
    autoResponderSubjects: Object.freeze([
      'out of (?:the )?office',
      'ooo',
      'automatic reply',
      'auto[\\s-]?reply',
      'auto[\\s-]?response',
      'automated (?:reply|response)',
      'vacation reply',
      'away from (?:the )?office',
    ]),
    replyAttribution: Object.freeze({ lead: 'On', verb: 'wrote' }),
    forwardedSeparators: Object.freeze(['Original Message', 'Forwarded message']),
    inlineHeaderFromLabels: Object.freeze(['From']),
    inlineHeaderFieldLabels: Object.freeze(['Sent', 'Date', 'To', 'Subject']),
    complianceFooters: Object.freeze([OUTREACH_OPTOUT_EN, OUTREACH_PRIVACY_EN]),
    postalAddressPrefix: 'Mailing address:',
    postalAddressPrefixPattern: 'Mailing address',
    bounceReasonPrefixes: Object.freeze([
      'The response from the remote server was:',
      'The response was:',
    ]),
    bounceFailureSubjectMarkers: Object.freeze([
      'delivery status notification (failure)',
      'undelivered mail returned to sender',
      'mail delivery failed',
      'address not found',
      'undeliverable',
      'returned mail',
      'delivery failure',
      'failure notice',
      'message not delivered',
    ]),
    bounceFailureBodyMarkers: Object.freeze([
      'the response from the remote server was:',
      'the response was:',
      "because the address couldn't be found",
      'delivery status notification (failure)',
      'undelivered mail returned to sender',
      'mail delivery failed',
      'delivery failed',
      'delivery incomplete',
      'undeliverable',
      'address not found',
      'address could not be reached',
      'user unknown',
      'no such user',
      'mailbox unavailable',
      'mailbox full',
      'temporary failure',
      'temporary deferral',
    ]),
  }),
  es: Object.freeze({
    tabName: OUTREACH_TAB_ES,
    optOutPhrases: Object.freeze([
      'dar(?:me|nos)?[\\s]+de[\\s]+baja',
      'desuscribir(?:me|nos)?',
      'desinscribir(?:me|nos)?',
      'no[\\s,]+gracias',
      'no[\\s]+(?:me[\\s]+|nos[\\s]+)?(?:escriban|escribas|envien|envies|contacten|contactes)',
      '(?:eliminar|quitar|borrar)(?:me|nos)?[\\s]+de[\\s]+(?:su|tu|la|esta)[\\s]+lista',
    ]),
    optOutStandaloneWords: Object.freeze(['baja']),
    autoResponderSubjects: Object.freeze([
      'fuera de (?:la )?oficina',
      'respuesta automatica',
      'auto[\\s-]?respuesta',
      'ausente de la oficina',
      'mensaje automatico',
    ]),
    replyAttribution: Object.freeze({ lead: 'El', verb: 'escribi[oó]' }),
    forwardedSeparators: Object.freeze(['Mensaje original', 'Mensaje reenviado']),
    inlineHeaderFromLabels: Object.freeze(['De']),
    inlineHeaderFieldLabels: Object.freeze(['Enviado', 'Fecha', 'Para', 'Asunto']),
    complianceFooters: Object.freeze([OUTREACH_OPTOUT_ES, OUTREACH_PRIVACY_ES]),
    postalAddressPrefix: 'Dirección postal:',
    postalAddressPrefixPattern: 'Direcci[oó]n postal',
    bounceReasonPrefixes: Object.freeze([
      'La respuesta del servidor remoto fue:',
      'La respuesta fue:',
    ]),
    bounceFailureSubjectMarkers: Object.freeze([
      'no se ha podido entregar',
      'no se pudo entregar',
      'no se puede entregar',
      'error en la entrega',
      'fallo en la entrega',
      'notificacion de estado de entrega',
      'correo no entregado',
    ]),
    bounceFailureBodyMarkers: Object.freeze([
      'la respuesta del servidor remoto fue:',
      'la respuesta fue:',
      'no se ha podido entregar',
      'no se pudo entregar',
      'no se puede entregar',
      'error en la entrega',
      'fallo en la entrega',
      'buzon no encontrado',
    ]),
  }),
  pt: Object.freeze({
    tabName: OUTREACH_TAB_PT,
    optOutPhrases: Object.freeze([
      'descadastr(?:ar|e|em|o|amento)',
      'cancelar[\\s]+(?:a[\\s]+)?inscricao',
      'cancelar[\\s]+(?:o[\\s]+)?recebimento',
      'sair[\\s]+da[\\s]+lista',
      'nao[\\s]+(?:tenho|temos)[\\s]+interesse',
      'nao[\\s]+(?:quero|queremos)[\\s]+(?:mais[\\s]+)?receber',
      'nao[\\s]+(?:me[\\s]+|nos[\\s]+)?(?:enviar|envie|enviem)',
      'nao[\\s]+(?:entre|entrem|entrar)[\\s]+em[\\s]+contato',
      'nao[\\s,]+obrigad[oa]',
      '(?:remov(?:er|a|am)|retir(?:ar|e|em))(?:[\\s-]+(?:me|nos))?[\\s]+(?:(?:(?:o[\\s]+)?(?:meu|nosso)|este|esse)[\\s]+)?(?:e-?mail|endereco)',
      '(?:remov(?:er|a|am)|retir(?:ar|e|em))(?:[\\s-]+(?:me|nos))?[\\s]+(?:(?:(?:o[\\s]+)?(?:meu|nosso)|este|esse)[\\s]+(?:e-?mail|endereco)[\\s]+)?(?:da|desta|de[\\s]+(?:sua|esta|vossa))[\\s]+lista',
    ]),
    optOutStandaloneWords: Object.freeze([
      'cancelar',
      'descadastrar',
      'descadastre',
      'remover',
      'parar',
    ]),
    autoResponderSubjects: Object.freeze([
      'fora do escritorio',
      'ausente do escritorio',
      'resposta automatica',
      'mensagem automatica',
      'aviso de ferias',
      'em ferias',
      'ausencia temporaria',
    ]),
    replyAttribution: Object.freeze({ lead: 'Em', verb: 'escreveu' }),
    forwardedSeparators: Object.freeze(['Mensagem original', 'Mensagem encaminhada']),
    inlineHeaderFromLabels: Object.freeze(['De']),
    inlineHeaderFieldLabels: Object.freeze([
      'Enviada em',
      'Enviado em',
      'Enviado',
      'Data',
      'Para',
      'Assunto',
    ]),
    complianceFooters: Object.freeze([OUTREACH_OPTOUT_PT, OUTREACH_PRIVACY_PT]),
    postalAddressPrefix: 'Endereço postal:',
    postalAddressPrefixPattern: 'Endere[cç]o postal',
    bounceReasonPrefixes: Object.freeze(['A resposta do servidor remoto foi:', 'A resposta foi:']),
    bounceFailureSubjectMarkers: Object.freeze([
      'falha na entrega',
      'nao foi possivel entregar',
      'mensagem nao entregue',
      'erro na entrega',
      'notificacao de status de entrega',
      'entrega falhou',
      'email nao entregue',
    ]),
    bounceFailureBodyMarkers: Object.freeze([
      'a resposta do servidor remoto foi:',
      'a resposta foi:',
      'falha na entrega',
      'nao foi possivel entregar',
      'mensagem nao entregue',
      'erro na entrega',
      'endereco nao encontrado',
      'caixa postal nao encontrada',
    ]),
  }),
});

/**
 * Compiles all inbound monitoring matchers from OUTREACH_LOCALE_MONITORING_REGISTRY.
 */
function buildOutreachMonitoringMatchers_(registry) {
  const locales = Object.keys(registry);
  const dedupePreserveOrder = (items) => {
    const seen = Object.create(null);
    const out = [];
    for (let i = 0; i < items.length; i++) {
      const val = items[i];
      if (val && !seen[val]) {
        seen[val] = true;
        out.push(val);
      }
    }
    return out;
  };

  const optOutPhrases = [];
  const optOutStandaloneWords = [];
  const autoResponderSubjects = [];
  const replyAttributionSingleLineRegexes = [];
  const replyAttributionLeads = [];
  const replyAttributionVerbs = [];
  const forwardedSeparators = [];
  const inlineHeaderFromLabels = [];
  const inlineHeaderFieldLabels = [];
  const complianceFooters = [];
  const postalAddressPrefixes = [];
  const postalAddressPrefixPatterns = [];
  const bounceReasonPrefixRegexes = [];
  const bounceFailureSubjectMarkers = [];
  const bounceFailureBodyMarkers = [];

  for (let i = 0; i < locales.length; i++) {
    const cfg = registry[locales[i]];
    if (!cfg) continue;
    (cfg.optOutPhrases || []).forEach((p) => optOutPhrases.push(p));
    (cfg.optOutStandaloneWords || []).forEach((w) => optOutStandaloneWords.push(w));
    (cfg.autoResponderSubjects || []).forEach((s) => autoResponderSubjects.push(s));
    if (cfg.replyAttribution && cfg.replyAttribution.lead && cfg.replyAttribution.verb) {
      replyAttributionSingleLineRegexes.push(
        new RegExp(
          '^' + cfg.replyAttribution.lead + '\\s+.+' + cfg.replyAttribution.verb + ':\\s*$',
          'i'
        )
      );
      replyAttributionLeads.push(cfg.replyAttribution.lead);
      replyAttributionVerbs.push(cfg.replyAttribution.verb);
    }
    (cfg.forwardedSeparators || []).forEach((sep) => forwardedSeparators.push(escapeRegex(sep)));
    (cfg.inlineHeaderFromLabels || []).forEach((lbl) =>
      inlineHeaderFromLabels.push(escapeRegex(lbl))
    );
    (cfg.inlineHeaderFieldLabels || []).forEach((lbl) =>
      inlineHeaderFieldLabels.push(escapeRegex(lbl))
    );
    (cfg.complianceFooters || []).forEach((footer) => complianceFooters.push(footer));
    if (cfg.postalAddressPrefix) {
      postalAddressPrefixes.push(cfg.postalAddressPrefix);
    }
    if (cfg.postalAddressPrefixPattern) {
      postalAddressPrefixPatterns.push(cfg.postalAddressPrefixPattern);
    }
    (cfg.bounceReasonPrefixes || []).forEach((prefix) => {
      bounceReasonPrefixRegexes.push(new RegExp(escapeRegex(prefix) + '\\s*([^\\n\\r]+)', 'i'));
    });
    (cfg.bounceFailureSubjectMarkers || []).forEach((m) =>
      bounceFailureSubjectMarkers.push(escapeRegex(m))
    );
    (cfg.bounceFailureBodyMarkers || []).forEach((m) =>
      bounceFailureBodyMarkers.push(escapeRegex(m))
    );
  }

  const uniqueFieldLabels = dedupePreserveOrder(inlineHeaderFieldLabels).sort(
    (a, b) => b.length - a.length
  );

  return Object.freeze({
    optOutKeywordRegex: new RegExp(
      '\\b(?:' + dedupePreserveOrder(optOutPhrases).join('|') + ')\\b',
      'i'
    ),
    optOutStandaloneRegex: new RegExp(
      '^[\\s"\'¡!.,;:-]*(?:' +
        dedupePreserveOrder(optOutStandaloneWords).join('|') +
        ')[\\s"\'!.,;:-]*$',
      'i'
    ),
    autoResponderSubjectRegex: new RegExp(
      '\\b(?:' + dedupePreserveOrder(autoResponderSubjects).join('|') + ')\\b',
      'i'
    ),
    replyAttributionSingleLineRegexes: Object.freeze(replyAttributionSingleLineRegexes),
    replyAttributionLeadRegex: new RegExp(
      '^(?:' + dedupePreserveOrder(replyAttributionLeads).join('|') + ')\\s+',
      'i'
    ),
    replyAttributionVerbRegex: new RegExp(
      '(?:' + dedupePreserveOrder(replyAttributionVerbs).join('|') + '):\\s*$',
      'i'
    ),
    forwardedSeparatorRegex: new RegExp(
      '^-{2,}\\s*(?:' + dedupePreserveOrder(forwardedSeparators).join('|') + ')\\s*-{2,}\\s*$',
      'i'
    ),
    inlineHeaderFromRegex: new RegExp(
      '^(?:' + dedupePreserveOrder(inlineHeaderFromLabels).join('|') + '):\\s*.+$',
      'i'
    ),
    inlineHeaderFieldRegex: new RegExp('^(?:' + uniqueFieldLabels.join('|') + '):\\s*', 'i'),
    complianceFooters: Object.freeze(dedupePreserveOrder(complianceFooters)),
    postalAddressPrefixes: Object.freeze(dedupePreserveOrder(postalAddressPrefixes)),
    postalAddressLineRegex: new RegExp(
      '^(?:' + dedupePreserveOrder(postalAddressPrefixPatterns).join('|') + '):\\s*[^\\n]*$',
      'gim'
    ),
    bounceReasonPrefixRegexes: Object.freeze(bounceReasonPrefixRegexes),
    bounceFailureSubjectRegex: new RegExp(
      '(?:' + dedupePreserveOrder(bounceFailureSubjectMarkers).join('|') + ')',
      'i'
    ),
    bounceFailureBodyRegex: new RegExp(
      '(?:' + dedupePreserveOrder(bounceFailureBodyMarkers).join('|') + ')',
      'i'
    ),
  });
}

const OUTREACH_MONITORING_MATCHERS = buildOutreachMonitoringMatchers_(
  OUTREACH_LOCALE_MONITORING_REGISTRY
);
const OPTOUT_KEYWORD_REGEX = OUTREACH_MONITORING_MATCHERS.optOutKeywordRegex;
const OPTOUT_STANDALONE_REGEX = OUTREACH_MONITORING_MATCHERS.optOutStandaloneRegex;
const AUTO_RESPONDER_SUBJECT_REGEX = OUTREACH_MONITORING_MATCHERS.autoResponderSubjectRegex;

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
 * Fetches messages for an array of GmailThread objects in bounded chunks using
 * GmailApp.getMessagesForThreads(chunk), respecting MAX_EXECUTION_MS before each chunk.
 * Falls back to per-thread thread.getMessages() only when getMessagesForThreads is unavailable.
 */
function getMessagesForThreadsInChunks(threads, startTimeMs, chunkSize) {
  if (!Array.isArray(threads) || threads.length === 0) {
    return [];
  }
  const startedAt =
    typeof startTimeMs === 'number' && Number.isFinite(startTimeMs) ? startTimeMs : Date.now();
  const effectiveChunkSize =
    typeof chunkSize === 'number' && Number.isFinite(chunkSize) && chunkSize > 0
      ? Math.min(Math.floor(chunkSize), GMAIL_SEARCH_PAGE_SIZE)
      : GMAIL_SEARCH_PAGE_SIZE;
  const hasBatchFetch = typeof GmailApp.getMessagesForThreads === 'function';
  const threadMessages = [];

  const fetchChunkPerThread = (chunk) => {
    for (let i = 0; i < chunk.length; i++) {
      if (Date.now() - startedAt >= MAX_EXECUTION_MS) {
        return false;
      }
      const thread = chunk[i];
      let msgs = [];
      if (thread && typeof thread.getMessages === 'function') {
        try {
          const fetched = thread.getMessages();
          msgs = Array.isArray(fetched) ? fetched : [];
        } catch (threadErr) {
          Logger.log('Gmail thread.getMessages() failed; skipping thread: ' + threadErr);
          msgs = [];
        }
      }
      threadMessages.push(msgs);
    }
    return true;
  };

  for (let start = 0; start < threads.length; start += effectiveChunkSize) {
    if (Date.now() - startedAt >= MAX_EXECUTION_MS) {
      break;
    }

    const chunk = threads.slice(start, start + effectiveChunkSize);
    if (hasBatchFetch) {
      let batchResult = null;
      let batchSucceeded = false;
      try {
        batchResult = GmailApp.getMessagesForThreads(chunk);
        batchSucceeded = true;
      } catch (batchErr) {
        Logger.log(
          'GmailApp.getMessagesForThreads failed for chunk of ' +
            chunk.length +
            ' threads; falling back to per-thread reads: ' +
            batchErr
        );
      }

      if (batchSucceeded) {
        for (let i = 0; i < chunk.length; i++) {
          const msgs =
            Array.isArray(batchResult) && Array.isArray(batchResult[i]) ? batchResult[i] : [];
          threadMessages.push(msgs);
        }
      } else if (!fetchChunkPerThread(chunk)) {
        return threadMessages;
      }
    } else if (!fetchChunkPerThread(chunk)) {
      return threadMessages;
    }
  }

  return threadMessages;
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

const RAW_HEADER_BLOCK_CACHE = new WeakMap();

/**
 * Reads an RFC 2822 header value from a GmailMessage using getHeader() directly
 * when available, falling back to a WeakMap-cached header block parsed from
 * getRawContent() when getHeader() is unavailable or throws.
 */
function getMessageHeader(msg, headerName) {
  if (!msg || typeof msg !== 'object' || !headerName) return '';
  if (typeof msg.getHeader === 'function') {
    try {
      return String(msg.getHeader(headerName) || '').trim();
    } catch (_err) {
      // Fall back to cached getRawContent() when getHeader() throws
    }
  }
  if (typeof msg.getRawContent === 'function') {
    let headerBlock = RAW_HEADER_BLOCK_CACHE.get(msg);
    if (headerBlock === undefined) {
      const raw = String(msg.getRawContent() || '');
      const sepMatch = raw.match(/\r?\n\r?\n/);
      headerBlock = sepMatch ? raw.slice(0, sepMatch.index) : raw;
      RAW_HEADER_BLOCK_CACHE.set(msg, headerBlock);
    }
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
 * auto-responders by inspecting standard headers and EN/ES/PT subject markers.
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
 * Strips quoted reply lines, reply attribution headers (EN/ES/PT/Outlook), and our own
 * outreach opt-out footers so quoted text never triggers false opt-out or bounce matches.
 */
function stripQuotedReplyLines(rawBody) {
  if (!rawBody) return '';
  const lines = String(rawBody).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const kept = [];
  const singleLineAttributionRegexes =
    OUTREACH_MONITORING_MATCHERS.replyAttributionSingleLineRegexes;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Stop at standard reply attribution headers (single-line or wrapped onto next line)
    let isAttributionHeader = false;
    for (let r = 0; r < singleLineAttributionRegexes.length; r++) {
      if (singleLineAttributionRegexes[r].test(trimmed)) {
        isAttributionHeader = true;
        break;
      }
    }
    if (
      isAttributionHeader ||
      OUTREACH_MONITORING_MATCHERS.forwardedSeparatorRegex.test(trimmed) ||
      /^_{5,}\s*$/.test(trimmed)
    ) {
      break;
    }

    if (
      i + 1 < lines.length &&
      OUTREACH_MONITORING_MATCHERS.replyAttributionLeadRegex.test(trimmed) &&
      OUTREACH_MONITORING_MATCHERS.replyAttributionVerbRegex.test(lines[i + 1].trim())
    ) {
      break;
    }

    // Stop at Outlook / Apple Mail inline header block (From:/De: followed by Sent:/Enviada em:/Date:/Data:/To:/Subject:/Assunto:)
    if (
      OUTREACH_MONITORING_MATCHERS.inlineHeaderFromRegex.test(trimmed) &&
      i + 1 < lines.length &&
      OUTREACH_MONITORING_MATCHERS.inlineHeaderFieldRegex.test(lines[i + 1].trim())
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
  const complianceFooters = OUTREACH_MONITORING_MATCHERS.complianceFooters.slice();
  const configuredAddress = getConfiguredStringProperty(POSTAL_ADDRESS_PROPERTY);
  if (configuredAddress) {
    for (let p = 0; p < OUTREACH_MONITORING_MATCHERS.postalAddressPrefixes.length; p++) {
      complianceFooters.push(
        OUTREACH_MONITORING_MATCHERS.postalAddressPrefixes[p] + ' ' + configuredAddress
      );
    }
    complianceFooters.push(configuredAddress);
  }
  for (let f = 0; f < complianceFooters.length; f++) {
    const footerRegex = new RegExp(escapeRegex(complianceFooters[f]), 'gi');
    cleaned = cleaned.replace(footerRegex, '');
  }
  cleaned = cleaned.replace(OUTREACH_MONITORING_MATCHERS.postalAddressLineRegex, '');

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
 * Returns true if the stripped reply text contains an explicit English, Spanish, or
 * Portuguese opt-out phrase, or a standalone single-word opt-out reply.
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
 * Extracts a concise failure reason snippet from a DSN message body or Diagnostic-Code header
 * using localized EN/ES/PT remote server prefixes compiled from OUTREACH_LOCALE_MONITORING_REGISTRY.
 */
function extractBounceFailureReason(msg, rawBody, severity) {
  const text = String(rawBody || '');
  const prefixRegexes = OUTREACH_MONITORING_MATCHERS.bounceReasonPrefixRegexes;
  for (let i = 0; i < prefixRegexes.length; i++) {
    const prefixMatch = text.match(prefixRegexes[i]);
    if (prefixMatch && prefixMatch[1]) {
      return prefixMatch[1].trim().substring(0, 140);
    }
  }
  const diagMatch = text.match(/Diagnostic-Code\s*:\s*(?:smtp\s*;\s*)?([^\n\r]+)/i);
  if (diagMatch && diagMatch[1]) {
    return diagMatch[1].trim().substring(0, 140);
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
function scanRepliesAndOptOuts(startTimeMs, pipelineSnapshot) {
  const effectiveStartTimeMs =
    typeof startTimeMs === 'number' && Number.isFinite(startTimeMs) ? startTimeMs : Date.now();
  const ss = (pipelineSnapshot && pipelineSnapshot.ss) || getTargetSpreadsheet();
  const tabs = ALL_OUTREACH_TABS;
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

  const threadMessagesList = getMessagesForThreadsInChunks(
    threads,
    effectiveStartTimeMs,
    GMAIL_SEARCH_PAGE_SIZE
  );

  for (let t = 0; t < threadMessagesList.length; t++) {
    if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
      break;
    }
    const messages = threadMessagesList[t] || [];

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

  if (Object.keys(senderOutcomes).length === 0) {
    if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
      safeSpreadsheetFlush();
    }
    Logger.log('Reply & opt-out scan complete. Unsubscribed: 0, Replied: 0');
    return { unsubscribed: 0, replied: 0 };
  }

  withOutreachWriteLock_(INGEST_LOCK_WAIT_MS, 'reply and opt-out scan', () => {
    clearOutreachPipelineSnapshot_(pipelineSnapshot);
    const lockSnapshot = pipelineSnapshot || createOutreachPipelineSnapshot_(ss);
    try {
      tabs.forEach((tabName) => {
        const tabSnapshot = getOutreachTabMetadataSnapshot_(ss, tabName, lockSnapshot);
        if (!tabSnapshot || !tabSnapshot.sheet || tabSnapshot.rows.length === 0) return;
        const sheet = tabSnapshot.sheet;

        const dirtyStatusUpdates = [];
        const dirtyNotesUpdates = [];

        for (let r = 0; r < tabSnapshot.rows.length; r++) {
          const rowObj = tabSnapshot.rows[r];
          const email = String(rowObj.recipientEmail || '')
            .trim()
            .toLowerCase();
          if (!email || !senderOutcomes[email]) continue;

          const outcome = senderOutcomes[email];
          const currentStatus = String(rowObj.status || '')
            .trim()
            .toUpperCase();

          if (outcome.classification === 'UNSUBSCRIBED') {
            const canUnsubscribe =
              currentStatus !== 'UNSUBSCRIBED' &&
              (OUTREACH_UNSUBSCRIBABLE_STATUSES.indexOf(currentStatus) !== -1 ||
                outcome.fromOutreachThread);
            if (canUnsubscribe) {
              const unsubNote = sanitizeCellValue('UNSUBSCRIBED: ' + outcome.snippet);
              rowObj.status = 'UNSUBSCRIBED';
              rowObj.notes = unsubNote;
              dirtyStatusUpdates.push({ rowIndex: rowObj.rowIndex, value: 'UNSUBSCRIBED' });
              dirtyNotesUpdates.push({ rowIndex: rowObj.rowIndex, value: unsubNote });
              totalUnsubscribed++;
              Logger.log('Marked UNSUBSCRIBED in ' + tabName + ' for: ' + email);
            }
          } else if (outcome.classification === 'REPLIED') {
            // Restrict REPLIED transitions strictly to SENT or FALLBACK_SENT rows
            if (REPLY_ELIGIBLE_STATUSES.indexOf(currentStatus) !== -1) {
              const repliedNote = sanitizeCellValue('REPLIED: ' + outcome.snippet);
              rowObj.status = 'REPLIED';
              rowObj.notes = repliedNote;
              dirtyStatusUpdates.push({ rowIndex: rowObj.rowIndex, value: 'REPLIED' });
              dirtyNotesUpdates.push({ rowIndex: rowObj.rowIndex, value: repliedNote });
              totalReplied++;
              Logger.log('Marked REPLIED in ' + tabName + ' for: ' + email);
            }
          }
        }

        if (dirtyStatusUpdates.length > 0 || dirtyNotesUpdates.length > 0) {
          try {
            writeColumnCellUpdatesBatched_(sheet, 1, dirtyStatusUpdates);
            writeColumnCellUpdatesBatched_(sheet, 10, dirtyNotesUpdates);
          } catch (writeErr) {
            invalidateOutreachTabSnapshot_(lockSnapshot, tabName);
            throw writeErr;
          }
        }
      });

      if (totalUnsubscribed > 0 || totalReplied > 0) {
        bumpOutreachSuppressionVersion_();
      }
    } finally {
      clearOutreachPipelineSnapshot_(lockSnapshot);
    }
  });

  Logger.log(
    'Reply & opt-out scan complete. Unsubscribed: ' +
      totalUnsubscribed +
      ', Replied: ' +
      totalReplied
  );
  return { unsubscribed: totalUnsubscribed, replied: totalReplied };
}

/**
 * Returns true if a GmailMessage is an explicit RFC 3464 delivery success / relay confirmation
 * (Status: 2.x.x or Action: delivered/relayed/expanded without any 4xx/5xx failure indicators).
 */
function isDeliverySuccessNotification_(msg) {
  if (!msg || typeof msg !== 'object') return false;
  let hasSuccessStatus = false;
  let hasFailureStatus = false;
  let hasSuccessAction = false;
  let hasFailureAction = false;

  if (typeof msg.getHeader === 'function') {
    const statusHeader = String(msg.getHeader('Status') || '').trim();
    if (/^2\.\d+\.\d+/.test(statusHeader)) hasSuccessStatus = true;
    if (/^[45]\.\d+\.\d+/.test(statusHeader)) hasFailureStatus = true;

    const actionHeader = String(msg.getHeader('Action') || '')
      .trim()
      .toLowerCase();
    if (/^(?:delivered|relayed|expanded)$/.test(actionHeader)) hasSuccessAction = true;
    if (/^(?:failed|delayed)$/.test(actionHeader)) hasFailureAction = true;
  }

  if (typeof msg.getRawContent === 'function') {
    const rawContent = String(msg.getRawContent() || '');
    if (/^Status\s*:\s*2\.\d+\.\d+/im.test(rawContent)) hasSuccessStatus = true;
    if (/^Status\s*:\s*[45]\.\d+\.\d+/im.test(rawContent)) hasFailureStatus = true;
    if (/^Action\s*:\s*(?:delivered|relayed|expanded)\b/im.test(rawContent)) {
      hasSuccessAction = true;
    }
    if (/^Action\s*:\s*(?:failed|delayed)\b/im.test(rawContent)) {
      hasFailureAction = true;
    }
  }

  if (hasFailureStatus || hasFailureAction) return false;
  return hasSuccessStatus || hasSuccessAction;
}

/**
 * Returns true if a GmailMessage carries structured RFC 3464 failure/delay DSN headers.
 */
function hasStructuredDsnHeaders_(msg) {
  if (!msg || typeof msg !== 'object') return false;
  if (isDeliverySuccessNotification_(msg)) return false;

  if (typeof msg.getHeader === 'function') {
    const statusHeader = String(msg.getHeader('Status') || '').trim();
    if (
      msg.getHeader('Final-Recipient') ||
      msg.getHeader('Original-Recipient') ||
      msg.getHeader('X-Failed-Recipients') ||
      /^[45]\.\d+\.\d+/.test(statusHeader) ||
      msg.getHeader('Diagnostic-Code')
    ) {
      return true;
    }
  }
  if (typeof msg.getRawContent === 'function') {
    const rawContent = String(msg.getRawContent() || '');
    if (
      /^(?:Final-Recipient|Original-Recipient|X-Failed-Recipients|Diagnostic-Code)\s*:\s*[^\r\n]+/im.test(
        rawContent
      ) ||
      /^Status\s*:\s*[45]\.\d+\.\d+/im.test(rawContent)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if a GmailMessage carries a localized EN/ES/PT bounce failure subject
 * or plain-text body marker from OUTREACH_LOCALE_MONITORING_REGISTRY.
 */
function hasLocalizedBounceFailureMarker_(msg) {
  if (!msg || typeof msg !== 'object') return false;
  const subject =
    typeof msg.getSubject === 'function'
      ? String(msg.getSubject() || '')
      : getMessageHeader(msg, 'Subject');
  if (
    subject &&
    OUTREACH_MONITORING_MATCHERS.bounceFailureSubjectRegex.test(normalizeForKeywordMatch(subject))
  ) {
    return true;
  }
  if (typeof msg.getPlainBody === 'function') {
    const strippedBody = stripQuotedReplyLines(msg.getPlainBody());
    if (
      strippedBody &&
      OUTREACH_MONITORING_MATCHERS.bounceFailureBodyRegex.test(
        normalizeForKeywordMatch(strippedBody)
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true only for non-draft delivery failure notifications from mailer-daemon@
 * or postmaster@ senders gated on RFC 3464 DSN headers or localized EN/ES/PT failure
 * subject/body markers (or messages with structured DSN headers / legacy body-only fixtures
 * when no sender header is present). Rejects non-failure postmaster messages such as
 * DMARC reports and delivery confirmations.
 */
function isBounceNotificationMessage(msg) {
  if (!msg || typeof msg !== 'object') return false;
  if (typeof msg.isDraft === 'function' && msg.isDraft()) {
    return false;
  }
  if (isDeliverySuccessNotification_(msg)) {
    return false;
  }
  const hasGetFrom = typeof msg.getFrom === 'function';
  const fromRaw = hasGetFrom ? String(msg.getFrom() || '').trim() : getMessageHeader(msg, 'From');
  const fromEmail = extractEmailAddress(fromRaw);
  if (fromEmail) {
    if (!/^(?:mailer-daemon|postmaster)@/i.test(fromEmail)) {
      return false;
    }
    return hasStructuredDsnHeaders_(msg) || hasLocalizedBounceFailureMarker_(msg);
  }
  if (fromRaw) {
    return false;
  }
  if (hasStructuredDsnHeaders_(msg)) {
    return true;
  }
  return !hasGetFrom && hasLocalizedBounceFailureMarker_(msg);
}

/**
 * 🔍 AUTOMATED BOUNCE DETECTION:
 * Paginates Gmail inbox for protocol-first Delivery Status Notifications from
 * mailer-daemon / postmaster, gates each message on RFC 3464 DSN headers or localized
 * EN/ES/PT failure markers, distinguishes 5xx hard bounces from 4xx transient soft bounces,
 * protects terminal statuses (UNSUBSCRIBED, FALLBACK_SENT, REPLIED, BOUNCED),
 * and updates the Sheet accordingly.
 */
function detectAndMarkBounces(startTimeMs, pipelineSnapshot) {
  const effectiveStartTimeMs =
    typeof startTimeMs === 'number' && Number.isFinite(startTimeMs) ? startTimeMs : Date.now();
  const ss = (pipelineSnapshot && pipelineSnapshot.ss) || getTargetSpreadsheet();
  const tabs = ALL_OUTREACH_TABS;
  let totalBouncedFound = 0;
  let totalSoftBounces = 0;
  const bouncedByTab = {};
  for (let i = 0; i < tabs.length; i++) {
    bouncedByTab[tabs[i]] = 0;
  }

  // Protocol-first search for recent mailer-daemon / postmaster notices (past 14 days);
  // per-message gating in isBounceNotificationMessage enforces RFC 3464 DSN headers or
  // localized EN/ES/PT failure markers while rejecting DMARC reports & delivery confirmations.
  const query = '(from:mailer-daemon OR from:postmaster) newer_than:14d';
  const threads = paginateGmailSearch(query, effectiveStartTimeMs);

  if (threads.length === 0) {
    if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
      safeSpreadsheetFlush();
    }
    Logger.log('No delivery failure emails found in Gmail.');
    return { bounced: 0, softBounced: 0, bouncedByTab: bouncedByTab };
  }

  const parsedMessages = [];
  const threadMessagesList = getMessagesForThreadsInChunks(
    threads,
    effectiveStartTimeMs,
    GMAIL_SEARCH_PAGE_SIZE
  );
  for (let t = 0; t < threadMessagesList.length; t++) {
    if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
      break;
    }
    const messages = threadMessagesList[t] || [];
    for (let m = 0; m < messages.length; m++) {
      const msg = messages[m];
      if (!isBounceNotificationMessage(msg)) {
        continue;
      }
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

  if (parsedMessages.length === 0) {
    if (Date.now() - effectiveStartTimeMs >= MAX_EXECUTION_MS) {
      safeSpreadsheetFlush();
    }
    Logger.log('Bounce detection complete. Hard bounces marked: 0, Soft bounces logged: 0');
    return { bounced: 0, softBounced: 0 };
  }

  withOutreachWriteLock_(INGEST_LOCK_WAIT_MS, 'bounce detection', () => {
    clearOutreachPipelineSnapshot_(pipelineSnapshot);
    const lockSnapshot = pipelineSnapshot || createOutreachPipelineSnapshot_(ss);
    try {
      tabs.forEach((tabName) => {
        const tabSnapshot = getOutreachTabMetadataSnapshot_(ss, tabName, lockSnapshot);
        if (!tabSnapshot || !tabSnapshot.sheet || tabSnapshot.rows.length === 0) return;
        const sheet = tabSnapshot.sheet;

        // Map email -> list of snapshot row objects so duplicate rows are all updated
        const emailToRows = Object.create(null);
        for (let r = 0; r < tabSnapshot.rows.length; r++) {
          const rowObj = tabSnapshot.rows[r];
          const email = String(rowObj.recipientEmail || '')
            .trim()
            .toLowerCase();
          if (!email) continue;
          if (!emailToRows[email]) emailToRows[email] = [];
          emailToRows[email].push(rowObj);
        }

        const dirtyStatusUpdates = [];
        const dirtyNotesUpdates = [];

        parsedMessages.forEach(({ bouncedEmails, severity, failureReason }) => {
          if (!bouncedEmails) return;
          bouncedEmails.forEach((targetEmail) => {
            const matchedRows = emailToRows[targetEmail];
            if (!matchedRows) return;
            for (let i = 0; i < matchedRows.length; i++) {
              const rowObj = matchedRows[i];
              const currentStatus = String(rowObj.status || '')
                .trim()
                .toUpperCase();

              // Protect terminal statuses from status or note overwrites
              if (BOUNCE_PROTECTED_STATUSES.indexOf(currentStatus) !== -1) {
                continue;
              }

              if (severity === 'soft') {
                const existingNote = String(rowObj.notes || '').trim();
                const softNote = 'SOFT_BOUNCE (4xx): ' + failureReason;
                if (!existingNote.includes(softNote)) {
                  const updatedNote = sanitizeCellValue(
                    existingNote ? existingNote + ' | ' + softNote : softNote
                  );
                  rowObj.notes = updatedNote;
                  dirtyNotesUpdates.push({ rowIndex: rowObj.rowIndex, value: updatedNote });
                  totalSoftBounces++;
                  Logger.log('Logged 4xx soft bounce in ' + tabName + ' for: ' + targetEmail);
                }
                continue;
              }

              const hardNote = sanitizeCellValue(
                'BOUNCED: ' + failureReason + ' (Use Fallback Channel)'
              );
              rowObj.status = 'BOUNCED';
              rowObj.notes = hardNote;
              dirtyStatusUpdates.push({ rowIndex: rowObj.rowIndex, value: 'BOUNCED' });
              dirtyNotesUpdates.push({ rowIndex: rowObj.rowIndex, value: hardNote });
              totalBouncedFound++;
              bouncedByTab[tabName] = (bouncedByTab[tabName] || 0) + 1;
              Logger.log('Marked BOUNCED in ' + tabName + ' for: ' + targetEmail);
            }
          });
        });

        try {
          if (dirtyStatusUpdates.length > 0) {
            writeColumnCellUpdatesBatched_(sheet, 1, dirtyStatusUpdates);
          }
          if (dirtyNotesUpdates.length > 0) {
            writeColumnCellUpdatesBatched_(sheet, 10, dirtyNotesUpdates);
          }
        } catch (writeErr) {
          invalidateOutreachTabSnapshot_(lockSnapshot, tabName);
          throw writeErr;
        }
      });

      if (totalBouncedFound > 0) {
        bumpOutreachSuppressionVersion_();
      }
    } finally {
      clearOutreachPipelineSnapshot_(lockSnapshot);
    }
  });

  Logger.log(
    'Bounce detection complete. Hard bounces marked: ' +
      totalBouncedFound +
      ', Soft bounces logged: ' +
      totalSoftBounces
  );
  return { bounced: totalBouncedFound, softBounced: totalSoftBounces, bouncedByTab: bouncedByTab };
}

/**
 * Returns true if the email uses a blocked primary prefix, a known parked domain,
 * or a known hard-bounced mailbox.
 */
function isBlockedPrimaryEmail(email) {
  const clean = String(email || '')
    .trim()
    .toLowerCase();
  if (!STRICT_EMAIL_SYNTAX_REGEX.test(clean)) return true;
  if (KNOWN_HARD_BOUNCED_EMAILS.indexOf(clean) !== -1) return true;
  const atIdx = clean.lastIndexOf('@');
  const localPart = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (BLOCKED_PRIMARY_EMAIL_PREFIXES.indexOf(localPart) !== -1) return true;
  if (isKnownParkedOrRetiredDomain_(domain)) return true;
  return !isValidProspectEmail(clean);
}

/**
 * Resolves a validated categoryKey into its localized spreadsheet label.
 */
function resolveCategoryFromKey(categoryKey, domain, company, isSpanish) {
  const lang = resolveOutreachLanguage_(isSpanish);
  const key = String(categoryKey || '')
    .trim()
    .toLowerCase();
  if (key === 'creator') {
    return {
      key: 'creator',
      label:
        lang === 'pt'
          ? 'Criador / Podcast / Newsletter'
          : lang === 'es'
            ? 'Creador / Podcast / Newsletter'
            : 'Creator / Podcast / Newsletter',
    };
  }
  if (key === 'fantasy') {
    return {
      key: 'fantasy',
      label:
        lang === 'pt'
          ? 'Fantasy & Escalações'
          : lang === 'es'
            ? 'Fantasy & Alineaciones'
            : 'Fantasy Football',
    };
  }
  if (key === 'enterprise_scores') {
    return {
      key: 'enterprise_scores',
      label:
        lang === 'pt'
          ? 'Placares & Estatísticas'
          : lang === 'es'
            ? 'Scores & Datos'
            : 'Live Scores & Stats',
    };
  }
  if (key === 'editorial') {
    return {
      key: 'editorial',
      label:
        lang === 'pt'
          ? 'Mídia Esportiva / Web'
          : lang === 'es'
            ? 'Medio Deportivo / Web'
            : 'Sports Media / Web',
    };
  }
  return detectProspectCategory(domain, company, '', lang);
}

/**
 * Extracts all normalized domains and lowercase recipient emails across all outreach tabs
 * so external discovery runners can deduplicate before scanning or pushing.
 * When a lock-scoped `prospectSnapshot` is provided, reuses its cached rows instead of
 * rescanning tabs via SpreadsheetApp.
 */
function listExistingDomainsAndEmails(ss, prospectSnapshot) {
  const useSnapshot = isOutreachProspectSnapshot_(prospectSnapshot);
  const spreadsheet = useSnapshot ? null : ss || getTargetSpreadsheet();
  const domainSet = new Set();
  const emailSet = new Set();
  const tabs = ALL_OUTREACH_TABS;
  const urlHostRegex = /https?:\/\/([^\s/"'<>?#]+)/gi;

  for (let t = 0; t < tabs.length; t++) {
    const tabName = tabs[t];
    let data;
    if (useSnapshot) {
      const tabEntry = prospectSnapshot.tabs[tabName];
      if (!tabEntry || !Array.isArray(tabEntry.rows)) continue;
      data = tabEntry.rows;
    } else {
      const sheet = spreadsheet.getSheetByName(tabName);
      if (!sheet) continue;
      data = sheet.getDataRange().getValues();
    }
    for (let r = 1; r < data.length; r++) {
      const row = data[r];
      if (!Array.isArray(row)) continue;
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
  if (!lock || !lock.tryLock(INGEST_LOCK_WAIT_MS)) {
    const lockErr = new Error(
      'Could not acquire script lock for prospect ingestion after waiting ' +
        INGEST_LOCK_WAIT_MS +
        'ms; retry shortly'
    );
    lockErr.code = 'locked';
    throw lockErr;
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
      rejectedNoContact: 0,
      truncatedCount: truncatedCount,
      truncated: truncatedCount > 0,
      details: [],
    };
    let noEmailPendingCount = 0;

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

      if (item.parked === true || isKnownParkedOrRetiredDomain_(domain)) {
        summary.rejectedInvalid++;
        summary.details.push({ domain: domain, status: 'rejected_parked' });
        continue;
      }

      if (isBlockedProspectDomain(domain)) {
        summary.rejectedInvalid++;
        summary.details.push({ domain: domain, status: 'rejected_blocked_domain' });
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

      let candidateCompany = String(item.company || '').trim();
      if (!candidateCompany) {
        const label = domain.split('.')[0] || domain;
        candidateCompany = label.charAt(0).toUpperCase() + label.slice(1);
      }

      if (
        findSuppressionMatch_(suppressedRecipients, {
          email: rawEmail,
          fallbackUrl: 'https://' + domain,
          company: candidateCompany,
        })
      ) {
        summary.skippedSuppressed++;
        summary.details.push({ domain: domain, email: rawEmail, status: 'skipped_suppressed' });
        continue;
      }

      if (rawEmail) {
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

      let lang;
      if (typeof item.language === 'string' && item.language.trim()) {
        lang = resolveOutreachLanguage_(item.language);
      } else if (typeof item.isSpanish === 'boolean') {
        lang = item.isSpanish ? 'es' : 'en';
      } else {
        lang = resolveOutreachLanguage_(defaultIsSpanish);
      }
      const isSpanish = lang === 'es';
      const tabName = getOutreachTabForLanguage_(lang);

      const company = sanitizeProspectCompanyName(item.company, domain);

      const sourceTag = String(item.source || 'discovery').trim();
      const explicitCategoryKey = String(item.categoryKey || '').trim();
      const effectiveCategoryKey =
        explicitCategoryKey ||
        (sourceTag.toLowerCase().indexOf('itunes_podcasts') !== -1 ? 'creator' : '');
      const category = resolveCategoryFromKey(effectiveCategoryKey, domain, company, lang);
      const pitch = buildDynamicOutreachPitch({
        company: company,
        domain: domain,
        categoryKey: category.key,
        language: lang,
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

      let initialStatus;
      let notesLog;
      if (!primaryEmail) {
        const hasDedicatedForm = hasDedicatedContactFormUrl(contactForm);
        const hasSocial = hasActionableSocialHandle(socials);
        if (!hasDedicatedForm && !hasSocial) {
          summary.rejectedNoContact++;
          summary.details.push({ domain: domain, status: 'rejected_no_contact' });
          continue;
        }
        if (noEmailPendingCount >= MAX_NO_EMAIL_PENDING_REVIEW_PER_RUN) {
          summary.rejectedNoContact++;
          summary.details.push({ domain: domain, status: 'rejected_no_email_cap' });
          continue;
        }
        noEmailPendingCount++;
        initialStatus = 'PENDING_REVIEW';
        summary.insertedPendingReview++;
        notesLog =
          'Auto-discovered (' +
          sourceTag +
          ') from ' +
          domain +
          (blockedEmailNote
            ? ' — ' + blockedEmailNote
            : ' — Contact form/social only (no verified public email)') +
          ' — Pending manual review';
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
      pendingRowsByTab[tabName].push({
        status: initialStatus,
        company: company,
        category: category.label,
        email: primaryEmail,
        fallbackChannel: fallbackChannel,
        fallbackUrl: fallbackUrl,
        subject: pitch.subject,
        body: pitch.body,
        sentTimestamp: '',
        notes: notesLog,
        threadId: '',
        followupStage: '',
        nextActionDate: '',
      });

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

    const tabsToWrite = ALL_OUTREACH_TABS;
    let statusRule = null;
    let wroteAny = false;

    for (let t = 0; t < tabsToWrite.length; t++) {
      const tabName = tabsToWrite[t];
      const pendingRecords = pendingRowsByTab[tabName];
      if (!pendingRecords || pendingRecords.length === 0) continue;

      let sheet = ss.getSheetByName(tabName);
      if (!sheet) {
        if (tabName === OUTREACH_TAB_ES) {
          setupSheetTab(OUTREACH_TAB_ES, SPANISH_LEADS, { suppressAlert: true });
        } else if (tabName === OUTREACH_TAB_PT) {
          setupSheetTab(OUTREACH_TAB_PT, PORTUGUESE_LEADS, { suppressAlert: true });
        } else {
          setupSheetTab(OUTREACH_TAB_EN, ENGLISH_LEADS, { suppressAlert: true });
        }
        sheet = ss.getSheetByName(tabName);
      }

      migrateAndEnsureFollowUpHeaders_(sheet);
      const headerToCol = readSheetHeaderIndexMap_(sheet);
      const rowWidth = Math.max(getSheetLastColumnSafe_(sheet), HEADERS.length);
      const rowsToAppend = pendingRecords.map((record) =>
        buildOutreachRowFromHeaderMap_(headerToCol, record, rowWidth)
      );

      const startRow = sheet.getLastRow() + 1;
      sheet
        .getRange(startRow, 1, rowsToAppend.length, rowsToAppend[0].length)
        .setValues(rowsToAppend);
      if (!statusRule) {
        statusRule = SpreadsheetApp.newDataValidation()
          .requireValueInList(STATUS_OPTIONS, true)
          .build();
      }
      const statusCol = headerToCol[normalizeSheetHeader_('Status')] || 1;
      sheet.getRange(startRow, statusCol, rowsToAppend.length, 1).setDataValidation(statusRule);
      wroteAny = true;
    }

    if (wroteAny) {
      safeSpreadsheetFlush();
    }

    if (summary.insertedNeedsFallback > 0) {
      refreshFallbackQueueTab_(ss, { skipLock: true });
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
 * Maps an outreach tab name or language code ('en', 'es', 'pt') to its canonical
 * per-tab Script Property keys for bounce watermarks and canary recovery state.
 */
function getBounceBreakerTabConfig_(tabOrLang) {
  const raw = String(tabOrLang || '').trim();
  const lower = raw.toLowerCase();
  if (raw === OUTREACH_TAB_EN || lower === 'en' || lower === 'english') {
    return {
      lang: 'en',
      langUpper: 'EN',
      tabName: OUTREACH_TAB_EN,
      windowFloorProperty: BOUNCE_WINDOW_FLOOR_ISO_EN_PROPERTY,
      canaryLockoutProperty: BOUNCE_CANARY_LOCKOUT_UNTIL_PREFIX + 'EN',
      canarySentMetaProperty: BOUNCE_CANARY_SENT_META_PREFIX + 'EN',
    };
  }
  if (raw === OUTREACH_TAB_ES || lower === 'es' || lower === 'spanish') {
    return {
      lang: 'es',
      langUpper: 'ES',
      tabName: OUTREACH_TAB_ES,
      windowFloorProperty: BOUNCE_WINDOW_FLOOR_ISO_ES_PROPERTY,
      canaryLockoutProperty: BOUNCE_CANARY_LOCKOUT_UNTIL_PREFIX + 'ES',
      canarySentMetaProperty: BOUNCE_CANARY_SENT_META_PREFIX + 'ES',
    };
  }
  if (raw === OUTREACH_TAB_PT || lower === 'pt' || lower === 'portuguese') {
    return {
      lang: 'pt',
      langUpper: 'PT',
      tabName: OUTREACH_TAB_PT,
      windowFloorProperty: BOUNCE_WINDOW_FLOOR_ISO_PT_PROPERTY,
      canaryLockoutProperty: BOUNCE_CANARY_LOCKOUT_UNTIL_PREFIX + 'PT',
      canarySentMetaProperty: BOUNCE_CANARY_SENT_META_PREFIX + 'PT',
    };
  }
  return null;
}

/**
 * Resolves an optional tab or language selector ('all', 'en', 'es', 'pt', or tab name)
 * into a canonical scope and list of tab config objects.
 */
function resolveOutreachBreakerTargetTabs_(tabOrLang) {
  const allConfigs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES, OUTREACH_TAB_PT].map((t) =>
    getBounceBreakerTabConfig_(t)
  );
  const raw = String(tabOrLang || '').trim();
  if (!raw || raw.toLowerCase() === 'all') {
    return { ok: true, scope: 'all', configs: allConfigs };
  }
  const single = getBounceBreakerTabConfig_(raw);
  if (!single) {
    return {
      ok: false,
      scope: raw,
      configs: [],
      error:
        'Unsupported bounce breaker target "' +
        raw +
        '". Expected one of: all, en, es, pt, or an outreach tab name.',
    };
  }
  return { ok: true, scope: single.lang, configs: [single] };
}

/**
 * Parses an ISO string or epoch-ms string from Script Properties into epoch ms (or null).
 */
function parsePersistedTimestampMs_(rawValue) {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) return null;
  const numeric = Number(trimmed);
  const parsedMs =
    Number.isFinite(numeric) && /^\d+$/.test(trimmed) ? numeric : Date.parse(trimmed);
  return Number.isFinite(parsedMs) ? parsedMs : null;
}

/**
 * Returns the configured per-tab daily canary send cap (default 2, hard max 3, 0 disables canary).
 */
function getBounceCanaryMaxSends_() {
  const configured = getConfiguredIntProperty(
    BOUNCE_CANARY_MAX_SENDS_PROPERTY,
    DEFAULT_BOUNCE_CANARY_MAX_SENDS,
    0
  );
  return Math.max(0, Math.min(HARD_MAX_BOUNCE_CANARY_SENDS, configured));
}

/**
 * Reads per-tab canary send tracking metadata from Script Properties.
 */
function readCanarySentMeta_(props, tabConfig) {
  if (!props || typeof props.getProperty !== 'function' || !tabConfig) {
    return { date: '', countToday: 0, totalCount: 0, firstSentMs: null, lastSentIso: null };
  }
  try {
    const raw = String(props.getProperty(tabConfig.canarySentMetaProperty) || '').trim();
    if (!raw) {
      return { date: '', countToday: 0, totalCount: 0, firstSentMs: null, lastSentIso: null };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { date: '', countToday: 0, totalCount: 0, firstSentMs: null, lastSentIso: null };
    }
    const todayKey = new Date(Date.now()).toISOString().slice(0, 10);
    const savedDate = String(parsed.date || '').trim();
    const countToday = savedDate === todayKey ? Math.max(0, Number(parsed.countToday || 0)) : 0;
    const totalCount = Math.max(countToday, Number(parsed.totalCount || 0));
    const firstSentMs =
      typeof parsed.firstSentMs === 'number' && Number.isFinite(parsed.firstSentMs)
        ? parsed.firstSentMs
        : parsePersistedTimestampMs_(parsed.firstSentIso);
    const lastSentIso = parsed.lastSentIso ? String(parsed.lastSentIso).trim() : null;
    return {
      date: savedDate,
      countToday: countToday,
      totalCount: totalCount,
      firstSentMs: firstSentMs,
      lastSentIso: lastSentIso,
    };
  } catch (err) {
    return { date: '', countToday: 0, totalCount: 0, firstSentMs: null, lastSentIso: null };
  }
}

/**
 * Records a dispatched canary email for a rate-tripped tab in Script Properties.
 */
function recordCanarySend_(tabName, sentIso) {
  const tabConfig = getBounceBreakerTabConfig_(tabName);
  if (!tabConfig) return;
  try {
    const props = PropertiesService.getScriptProperties();
    if (!props || typeof props.setProperty !== 'function') return;
    const nowMs = Date.now();
    const effectiveIso = sentIso || new Date(nowMs).toISOString();
    const effectiveMs = parsePersistedTimestampMs_(effectiveIso) || nowMs;
    const todayKey = new Date(nowMs).toISOString().slice(0, 10);
    const existing = readCanarySentMeta_(props, tabConfig);
    const nextMeta = {
      date: todayKey,
      countToday: (existing.date === todayKey ? existing.countToday : 0) + 1,
      totalCount: (existing.totalCount || 0) + 1,
      firstSentMs: existing.firstSentMs !== null ? existing.firstSentMs : effectiveMs,
      firstSentIso:
        existing.firstSentMs !== null ? new Date(existing.firstSentMs).toISOString() : effectiveIso,
      lastSentIso: effectiveIso,
    };
    props.setProperty(tabConfig.canarySentMetaProperty, JSON.stringify(nextMeta));
  } catch (err) {
    Logger.log('Warning: could not persist canary send metadata for ' + tabName + ': ' + err);
  }
}

/**
 * Deletes a Script Property safely (falling back to empty string when deleteProperty is absent).
 */
function deleteScriptPropertySafe_(props, key) {
  if (!props || !key) return;
  if (typeof props.deleteProperty === 'function') {
    props.deleteProperty(key);
  } else if (typeof props.setProperty === 'function') {
    props.setProperty(key, '');
  }
}

/**
 * Clears any persisted bounce circuit breaker cooldown and advances the rolling bounce
 * window watermark(s) to the current timestamp after operator review and list cleanup.
 * Accepts optional `{ tab, lang, showAlert, throwOnLocked, ss }` where `tab`/`lang` can be
 * 'all' (default), 'en', 'es', 'pt', or an outreach tab name.
 */
function clearBounceCircuitBreakerCooldown(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const showAlert = opts.showAlert !== false;
  const throwOnLocked = Boolean(opts.throwOnLocked);
  const targetInput = opts.tab || opts.lang || 'all';
  const resolved = resolveOutreachBreakerTargetTabs_(targetInput);
  if (!resolved.ok) {
    Logger.log('Warning: ' + resolved.error);
    return {
      cleared: false,
      scope: resolved.scope,
      previousCooldownUntil: null,
      previousWindowFloorIso: null,
      windowFloorIso: null,
      error: resolved.error,
    };
  }

  let resetLogMsg = null;
  const result = withOutreachExclusiveMutationLock_(
    {
      runner: 'clearBounceCircuitBreakerCooldown',
      contextLabel: 'clear bounce circuit breaker',
      lockWaitMs: INGEST_LOCK_WAIT_MS,
      throwOnLocked: throwOnLocked,
      showAlert: showAlert,
      lockedLogMessage:
        'clearBounceCircuitBreakerCooldown skipped: OUTREACH_SEND_LEASE is currently held by an active send run.',
      lockedErrorMessage:
        'Cannot clear bounce circuit breaker while OUTREACH_SEND_LEASE is held by an active send batch. Retry once the send batch completes.',
      lockedAlertTitle: 'Bounce Circuit Breaker Reset Skipped',
      lockedAlertBody:
        'An outreach send batch is currently active. Wait for it to finish before resetting the bounce circuit breaker.',
      lockedResult: {
        cleared: false,
        scope: resolved.scope,
        locked: true,
        skipped: true,
        stoppedReason: 'locked',
      },
    },
    () => {
      let previousCooldownUntil = null;
      let previousWindowFloorIso = null;
      const previousTabFloors = {};
      const updatedTabFloors = {};
      const windowFloorIso = new Date(Date.now()).toISOString();

      try {
        const props = PropertiesService.getScriptProperties();
        if (props) {
          if (typeof props.getProperty === 'function') {
            previousCooldownUntil =
              props.getProperty(BOUNCE_BREAKER_COOLDOWN_UNTIL_PROPERTY) || null;
            previousWindowFloorIso = props.getProperty(BOUNCE_WINDOW_FLOOR_ISO_PROPERTY) || null;
            for (let i = 0; i < resolved.configs.length; i++) {
              const cfg = resolved.configs[i];
              previousTabFloors[cfg.lang] = props.getProperty(cfg.windowFloorProperty) || null;
            }
          }
          if (resolved.scope === 'all') {
            deleteScriptPropertySafe_(props, BOUNCE_BREAKER_COOLDOWN_UNTIL_PROPERTY);
            deleteScriptPropertySafe_(props, BOUNCE_BREAKER_ALERT_SENT_AT_PROPERTY);
            if (typeof props.setProperty === 'function') {
              props.setProperty(BOUNCE_WINDOW_FLOOR_ISO_PROPERTY, windowFloorIso);
            }
          }
          for (let i = 0; i < resolved.configs.length; i++) {
            const cfg = resolved.configs[i];
            if (typeof props.setProperty === 'function') {
              props.setProperty(cfg.windowFloorProperty, windowFloorIso);
            }
            updatedTabFloors[cfg.lang] = windowFloorIso;
            deleteScriptPropertySafe_(props, cfg.canaryLockoutProperty);
            deleteScriptPropertySafe_(props, cfg.canarySentMetaProperty);
          }
        }
      } catch (err) {
        Logger.log('Warning: could not reset bounce circuit breaker: ' + err);
        return {
          cleared: false,
          scope: resolved.scope,
          previousCooldownUntil: previousCooldownUntil,
          previousWindowFloorIso: previousWindowFloorIso,
          windowFloorIso: null,
          error: String(err),
        };
      }

      // Re-evaluate read-only to refresh Outreach Status tab and clear alert dedup if fully healthy
      try {
        const ss = opts.ss || getTargetSpreadsheet();
        if (ss && typeof ss.getSheetByName === 'function') {
          const postResetBreaker = evaluateBounceCircuitBreaker(ss, 0, null, { readOnly: true });
          if (postResetBreaker && !postResetBreaker.tripped) {
            try {
              const props = PropertiesService.getScriptProperties();
              deleteScriptPropertySafe_(props, BOUNCE_BREAKER_ALERT_SENT_AT_PROPERTY);
            } catch (clearErr) {
              Logger.log('Warning: could not clear bounce alert dedup property: ' + clearErr);
            }
          }
          refreshOutreachStatusTab_(ss, postResetBreaker, {
            contextLabel: 'clear bounce circuit breaker status refresh',
            skipLock: true,
          });
        }
      } catch (statusErr) {
        Logger.log(
          'Warning: could not refresh "' +
            OUTREACH_STATUS_TAB +
            '" after breaker reset: ' +
            statusErr
        );
      }

      const scopeLabel =
        resolved.scope === 'all' ? 'all tabs' : 'tab ' + resolved.configs[0].tabName;
      const cooldownMsg =
        resolved.scope === 'all'
          ? previousCooldownUntil
            ? 'Cleared persisted bounce circuit breaker cooldown (was active until ' +
              previousCooldownUntil +
              ').'
            : 'No active persisted bounce circuit breaker cooldown was set.'
          : 'Cleared per-tab bounce circuit breaker state for ' + scopeLabel + '.';
      const prevWatermarkDisplay =
        resolved.scope === 'all'
          ? previousWindowFloorIso || 'none'
          : previousTabFloors[resolved.configs[0].lang] || previousWindowFloorIso || 'none';
      const watermarkMsg =
        ' Rolling bounce window watermark set to ' +
        windowFloorIso +
        ' (previous watermark: ' +
        prevWatermarkDisplay +
        ').';
      resetLogMsg = cooldownMsg + watermarkMsg;

      return {
        cleared: true,
        scope: resolved.scope,
        tabsCleared: resolved.configs.map((c) => c.tabName),
        previousCooldownUntil: previousCooldownUntil,
        previousWindowFloorIso:
          resolved.scope === 'all'
            ? previousWindowFloorIso
            : previousTabFloors[resolved.configs[0].lang],
        previousTabFloors: previousTabFloors,
        updatedTabFloors: updatedTabFloors,
        windowFloorIso: windowFloorIso,
      };
    }
  );

  if (result && result.cleared && resetLogMsg) {
    Logger.log(resetLogMsg);
    if (showAlert) {
      showUiAlertIfAvailable('Bounce Circuit Breaker Reset', resetLogMsg);
    }
  }

  return result;
}

/**
 * Evaluates the rolling email-only bounce-rate circuit breaker independently per language tab
 * (`Outreach - English`, `Outreach - Spanish`, `Outreach - Portuguese`), while keeping the
 * single-run burst stop (`DEFAULT_BOUNCE_RUN_MAX = 5`) global across all tabs with a 24h cooldown.
 * Supports bounded post-cooldown canary recovery (`OUTREACH_BOUNCE_CANARY_MAX_SENDS`, default 2,
 * hard max 3) on rate-tripped tabs with immediate re-lockout if any canary email bounces.
 */
function evaluateBounceCircuitBreaker(ss, runHardBounces, pipelineSnapshot, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const readOnly = Boolean(opts.readOnly);
  const runBouncesByTab =
    opts.runBouncesByTab && typeof opts.runBouncesByTab === 'object' ? opts.runBouncesByTab : {};
  const spreadsheet = ss || (pipelineSnapshot && pipelineSnapshot.ss) || getTargetSpreadsheet();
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
  const cooldownHours = getConfiguredIntProperty(
    BOUNCE_BREAKER_COOLDOWN_HOURS_PROPERTY,
    DEFAULT_BOUNCE_BREAKER_COOLDOWN_HOURS,
    1
  );
  const canaryMaxSends = getBounceCanaryMaxSends_();

  const nowMs = Date.now();
  let props = null;
  let persistedCooldownUntilMs = null;
  let persistedBurstCooldownActive = false;
  let globalWindowFloorMs = null;
  let globalWindowFloorIso = null;
  try {
    props = PropertiesService.getScriptProperties();
    const rawCooldown =
      props && typeof props.getProperty === 'function'
        ? String(props.getProperty(BOUNCE_BREAKER_COOLDOWN_UNTIL_PROPERTY) || '').trim()
        : '';
    if (rawCooldown) {
      const parsedCooldownMs = parsePersistedTimestampMs_(rawCooldown);
      if (parsedCooldownMs !== null && parsedCooldownMs > nowMs) {
        persistedCooldownUntilMs = parsedCooldownMs;
        persistedBurstCooldownActive = true;
      } else if (!readOnly && props) {
        deleteScriptPropertySafe_(props, BOUNCE_BREAKER_COOLDOWN_UNTIL_PROPERTY);
      }
    }
    const rawFloor =
      props && typeof props.getProperty === 'function'
        ? String(props.getProperty(BOUNCE_WINDOW_FLOOR_ISO_PROPERTY) || '').trim()
        : '';
    if (rawFloor) {
      const parsedFloorMs = parsePersistedTimestampMs_(rawFloor);
      if (parsedFloorMs !== null) {
        globalWindowFloorMs = parsedFloorMs;
        globalWindowFloorIso = new Date(parsedFloorMs).toISOString();
      }
    }
  } catch (err) {
    Logger.log('Warning: could not read persisted bounce breaker properties: ' + err);
  }

  const recentRunBounces = Math.max(0, Number(runHardBounces || 0));
  const runBurstTripped = recentRunBounces >= maxRunBounces;

  let cooldownUntilIso =
    persistedCooldownUntilMs !== null ? new Date(persistedCooldownUntilMs).toISOString() : null;
  if (runBurstTripped) {
    const newCooldownUntilMs = nowMs + cooldownHours * 60 * 60 * 1000;
    cooldownUntilIso = new Date(newCooldownUntilMs).toISOString();
    if (!readOnly && props && typeof props.setProperty === 'function') {
      try {
        props.setProperty(BOUNCE_BREAKER_COOLDOWN_UNTIL_PROPERTY, cooldownUntilIso);
      } catch (err) {
        Logger.log('Warning: could not persist bounce breaker cooldown: ' + err);
      }
    }
  }

  const burstTripped = runBurstTripped || persistedBurstCooldownActive;
  const rollingCutoffMs = nowMs - windowDays * 24 * 60 * 60 * 1000;
  const globalCutoffMs =
    globalWindowFloorMs !== null ? Math.max(rollingCutoffMs, globalWindowFloorMs) : rollingCutoffMs;

  const tabs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES, OUTREACH_TAB_PT];
  const byTab = {};
  const byLang = {};
  let totalBounced = 0;
  let totalDispatched = 0;
  let anyRollingDaysData = false;
  let anyLatestRowsFallback = false;

  for (let t = 0; t < tabs.length; t++) {
    const tabName = tabs[t];
    const tabConfig = getBounceBreakerTabConfig_(tabName);
    let tabOwnFloorMs = null;
    let canaryLockoutUntilMs = null;
    let canaryLockoutActive = false;
    let canaryMeta = {
      date: '',
      countToday: 0,
      totalCount: 0,
      firstSentMs: null,
      lastSentIso: null,
    };

    if (props && typeof props.getProperty === 'function' && tabConfig) {
      try {
        const rawTabFloor = String(props.getProperty(tabConfig.windowFloorProperty) || '').trim();
        if (rawTabFloor) {
          tabOwnFloorMs = parsePersistedTimestampMs_(rawTabFloor);
        }
        const rawCanaryLock = String(
          props.getProperty(tabConfig.canaryLockoutProperty) || ''
        ).trim();
        let canaryLockoutExpiredOrInvalid = false;
        if (rawCanaryLock) {
          const parsedLockMs = parsePersistedTimestampMs_(rawCanaryLock);
          if (parsedLockMs !== null && parsedLockMs > nowMs) {
            canaryLockoutUntilMs = parsedLockMs;
            canaryLockoutActive = true;
          } else {
            canaryLockoutExpiredOrInvalid = true;
            if (!readOnly) {
              deleteScriptPropertySafe_(props, tabConfig.canaryLockoutProperty);
              deleteScriptPropertySafe_(props, tabConfig.canarySentMetaProperty);
            }
          }
        }
        if (!canaryLockoutExpiredOrInvalid) {
          canaryMeta = readCanarySentMeta_(props, tabConfig);
        }
      } catch (propErr) {
        Logger.log(
          'Warning: could not read per-tab bounce properties for ' + tabName + ': ' + propErr
        );
      }
    }

    let effectiveFloorMs = globalWindowFloorMs;
    if (tabOwnFloorMs !== null) {
      effectiveFloorMs =
        effectiveFloorMs !== null ? Math.max(effectiveFloorMs, tabOwnFloorMs) : tabOwnFloorMs;
    }
    const tabCutoffMs =
      effectiveFloorMs !== null ? Math.max(rollingCutoffMs, effectiveFloorMs) : rollingCutoffMs;
    const tabFloorIso = effectiveFloorMs !== null ? new Date(effectiveFloorMs).toISOString() : null;

    const tabSnapshot = getOutreachTabMetadataSnapshot_(spreadsheet, tabName, pipelineSnapshot);
    const tabTimestampedRows = [];
    const tabUntimestamped = [];
    let readyCount = 0;
    let lastSentMs = null;
    let canaryBounceFromRow = false;

    if (tabSnapshot && Array.isArray(tabSnapshot.rows)) {
      for (let r = 0; r < tabSnapshot.rows.length; r++) {
        const row = tabSnapshot.rows[r];
        const status = String(row.status || '')
          .trim()
          .toUpperCase();
        if (status === 'READY') {
          readyCount++;
        }
        if (EMAIL_DISPATCHED_STATUSES.indexOf(status) === -1) continue;
        const sentTsMs = parseSentTimestampMs(row.sentTimestamp);
        if (sentTsMs !== null) {
          if (lastSentMs === null || sentTsMs > lastSentMs) {
            lastSentMs = sentTsMs;
          }
          tabTimestampedRows.push({ status: status, sentTsMs: sentTsMs });
          if (
            status === 'BOUNCED' &&
            canaryMeta.totalCount > 0 &&
            canaryMeta.firstSentMs !== null &&
            sentTsMs >= canaryMeta.firstSentMs &&
            sentTsMs >= tabCutoffMs
          ) {
            canaryBounceFromRow = true;
          }
        } else {
          tabUntimestamped.push(status);
        }
      }
    }

    const recentTabRows = tabTimestampedRows.filter((row) => row.sentTsMs >= tabCutoffMs);
    let tabBounced = 0;
    let tabDispatched = 0;
    let tabWindowMode = 'rolling_days';

    if (recentTabRows.length > 0) {
      anyRollingDaysData = true;
      for (let i = 0; i < recentTabRows.length; i++) {
        tabDispatched++;
        if (recentTabRows[i].status === 'BOUNCED') {
          tabBounced++;
        }
      }
    } else if (
      effectiveFloorMs === null &&
      (tabUntimestamped.length > 0 || tabTimestampedRows.length === 0)
    ) {
      if (tabUntimestamped.length > 0) {
        tabWindowMode = 'latest_rows';
        anyLatestRowsFallback = true;
        const startIdx = Math.max(0, tabUntimestamped.length - windowMaxRows);
        for (let i = tabUntimestamped.length - 1; i >= startIdx; i--) {
          tabDispatched++;
          if (tabUntimestamped[i] === 'BOUNCED') {
            tabBounced++;
          }
        }
      }
    }

    const tabBounceRatePct =
      tabDispatched > 0 ? Math.round((tabBounced / tabDispatched) * 10000) / 100 : 0;
    const tabRateTripped = tabDispatched >= minSample && tabBounceRatePct >= maxBounceRatePct;
    const tabRunBounces = Math.max(0, Number(runBouncesByTab[tabName] || 0));

    // If any canary email bounced (detected either by run bounces on this tab or a BOUNCED row
    // sent at/after the tab's first canary send), immediately re-lock this tab into full PAUSED
    // mode for cooldownHours and halt canary sends.
    const canaryBounceDetected = Boolean(
      canaryMeta.totalCount > 0 && (canaryBounceFromRow || tabRunBounces > 0)
    );
    if (canaryBounceDetected && !canaryLockoutActive) {
      canaryLockoutUntilMs = nowMs + cooldownHours * 60 * 60 * 1000;
      canaryLockoutActive = true;
      if (!readOnly && props && typeof props.setProperty === 'function' && tabConfig) {
        try {
          props.setProperty(
            tabConfig.canaryLockoutProperty,
            new Date(canaryLockoutUntilMs).toISOString()
          );
        } catch (lockErr) {
          Logger.log(
            'Warning: could not persist canary bounce lockout for ' + tabName + ': ' + lockErr
          );
        }
      }
    }

    let tabState = 'ACTIVE';
    let tabReason = 'ok';
    let tabTripped = false;
    let canaryEligible = false;
    let canaryCap = null;

    if (burstTripped) {
      tabState = 'PAUSED';
      tabReason = 'run_bounce_burst';
      tabTripped = true;
      canaryEligible = false;
      canaryCap = 0;
    } else if (tabRateTripped) {
      tabTripped = true;
      if (canaryLockoutActive || canaryMaxSends <= 0) {
        tabState = 'PAUSED';
        tabReason = canaryLockoutActive ? 'canary_bounce_lockout' : 'bounce_rate_exceeded';
        canaryEligible = false;
        canaryCap = 0;
      } else {
        tabState = 'CANARY';
        tabReason = 'bounce_rate_canary';
        canaryEligible = true;
        canaryCap = Math.max(0, canaryMaxSends - canaryMeta.countToday);
      }
    } else if (canaryLockoutActive) {
      tabState = 'PAUSED';
      tabReason = 'canary_bounce_lockout';
      tabTripped = true;
      canaryEligible = false;
      canaryCap = 0;
    }

    const tabEntry = {
      tabName: tabName,
      lang: tabConfig.lang,
      state: tabState,
      tripped: tabTripped,
      rateTripped: tabRateTripped,
      burstTripped: burstTripped,
      reason: tabReason,
      bouncedCount: tabBounced,
      totalDispatched: tabDispatched,
      bounceRatePct: tabBounceRatePct,
      runHardBounces: tabRunBounces,
      windowMode: tabWindowMode,
      windowFloorIso: tabFloorIso,
      effectiveCutoffIso: new Date(tabCutoffMs).toISOString(),
      canaryEligible: canaryEligible,
      canaryCap: canaryCap,
      canaryMaxSends: canaryMaxSends,
      canarySentToday: canaryMeta.countToday,
      canarySentCount: canaryMeta.totalCount,
      canaryLastSentIso: canaryMeta.lastSentIso,
      canaryBounceDetected: canaryBounceDetected,
      canaryLockoutActive: canaryLockoutActive,
      canaryLockoutUntil:
        canaryLockoutUntilMs !== null ? new Date(canaryLockoutUntilMs).toISOString() : null,
      lastSentTimestamp: lastSentMs !== null ? new Date(lastSentMs).toISOString() : null,
      readyCount: readyCount,
    };

    byTab[tabName] = tabEntry;
    byLang[tabConfig.lang] = tabEntry;
    totalBounced += tabBounced;
    totalDispatched += tabDispatched;
  }

  const bounceRatePct =
    totalDispatched > 0 ? Math.round((totalBounced / totalDispatched) * 10000) / 100 : 0;
  const tabEntries = [byTab[OUTREACH_TAB_EN], byTab[OUTREACH_TAB_ES], byTab[OUTREACH_TAB_PT]];
  const anyTabRateTripped = tabEntries.some((t) => t.rateTripped);
  const anyTabTripped = tabEntries.some((t) => t.tripped);
  const allTabsPaused = tabEntries.every((t) => t.state === 'PAUSED');
  const anyTabCanary = tabEntries.some((t) => t.state === 'CANARY');
  const anyTabActive = tabEntries.some((t) => t.state === 'ACTIVE');

  const rateTripped = anyTabRateTripped;
  const tripped = burstTripped || anyTabTripped;
  const overallState = !tripped
    ? 'ACTIVE'
    : burstTripped || allTabsPaused
      ? 'PAUSED'
      : anyTabCanary
        ? 'CANARY'
        : 'PAUSED';
  const windowMode = anyRollingDaysData
    ? 'rolling_days'
    : anyLatestRowsFallback
      ? 'latest_rows'
      : 'rolling_days';
  const topReason = burstTripped
    ? 'run_bounce_burst'
    : rateTripped
      ? 'bounce_rate_exceeded'
      : anyTabTripped
        ? 'canary_bounce_lockout'
        : 'ok';

  return {
    tripped: tripped,
    rateTripped: rateTripped,
    burstTripped: burstTripped,
    reason: topReason,
    overallState: overallState,
    anyTabActive: anyTabActive,
    anyTabCanary: anyTabCanary,
    allTabsPaused: allTabsPaused,
    bouncedCount: totalBounced,
    totalDispatched: totalDispatched,
    bounceRatePct: bounceRatePct,
    runHardBounces: recentRunBounces,
    maxBounceRatePct: maxBounceRatePct,
    minSample: minSample,
    maxRunBounces: maxRunBounces,
    windowDays: windowDays,
    windowMaxRows: windowMaxRows,
    windowMode: windowMode,
    windowFloorIso: globalWindowFloorIso,
    effectiveCutoffIso: new Date(globalCutoffMs).toISOString(),
    persistedCooldownActive: burstTripped,
    cooldownUntil: cooldownUntilIso,
    cooldownHours: cooldownHours,
    canaryMaxSends: canaryMaxSends,
    byTab: byTab,
    byLang: byLang,
  };
}

/**
 * Dispatches a quota-safe, throttled bilingual batch across both Outreach - English and
 * Outreach - Spanish tabs with LockService, quota reserve, suppression map, jittered delays,
 * immediate SpreadsheetApp.flush(), and MAX_EXECUTION_MS budgeting.
 */
function sendDailyBilingualBatch(startTimeMs, maxSendsOverride, pipelineSnapshot) {
  const baseResult = { sent: 0, sentEn: 0, sentEs: 0, sentPt: 0, skipped: 0, errors: 0 };
  const lockedResult = { ...baseResult, stoppedReason: 'locked', remainingQuota: null };
  return withOutreachSendLease_(
    {
      runner: 'sendDailyBilingualBatch',
      lockedLogMessage: 'Daily bilingual send skipped: send lease unavailable.',
      lockedResult,
    },
    (leaseHandle) => {
      clearOutreachPipelineSnapshot_(pipelineSnapshot);
      const startedAt = typeof startTimeMs === 'number' ? startTimeMs : Date.now();
      const ss = (pipelineSnapshot && pipelineSnapshot.ss) || getTargetSpreadsheet();
      const effectiveSnapshot = pipelineSnapshot || createOutreachPipelineSnapshot_(ss);
      try {
        const runDailyInitialReadLocked = (verifiedStaleClaims) =>
          withOutreachWriteLock_(
            OUTREACH_SEND_LOCK_WAIT_MS,
            'daily bilingual outreach initial read',
            () => {
              if (Array.isArray(verifiedStaleClaims) && verifiedStaleClaims.length > 0) {
                applyVerifiedStaleOutreachClaims_(ss, verifiedStaleClaims, {
                  pipelineSnapshot: effectiveSnapshot,
                });
              }
              if (!verifiedStaleClaims) {
                reconcilePendingOutreachSentLedger_(ss, {
                  startTimeMs: startedAt,
                  pipelineSnapshot: effectiveSnapshot,
                });
                const staleClaims = collectStaleOutreachClaimsFromSnapshot_(ss, effectiveSnapshot, [
                  OUTREACH_TAB_EN,
                  OUTREACH_TAB_ES,
                  OUTREACH_TAB_PT,
                ]);
                if (staleClaims.length > 0) {
                  return { staleClaims };
                }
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

              const preflight = validateOutreachSendPreflight_({
                ss,
                allowPerTabIsolation: true,
                pipelineSnapshot: effectiveSnapshot,
                compliancePrefix: 'Blocked daily bilingual outreach send',
                maxSends: dailyCap,
                formatQuotaLog: (rem, res) =>
                  `Daily bilingual send stopped before starting: remaining quota (${rem}) <= reserve (${res}).`,
                baseResult,
              });
              if (!preflight.ok) {
                return { earlyResult: preflight.result };
              }

              const enShare = getConfiguredShareFraction(
                PER_TAB_SHARE_PROPERTY,
                DEFAULT_PER_TAB_SHARE_PCT
              );
              const suppressedRecipients = buildSuppressedRecipientsMap(ss, effectiveSnapshot);
              const suppressionVersion = getOutreachSuppressionVersion_();
              const preflightBreaker = preflight.circuitBreaker || null;

              const buildQueue = (tabName) => {
                const tabBreaker =
                  preflightBreaker && preflightBreaker.byTab
                    ? preflightBreaker.byTab[tabName] || null
                    : null;
                const isPaused = Boolean(tabBreaker && tabBreaker.state === 'PAUSED');
                const isCanary = Boolean(tabBreaker && tabBreaker.state === 'CANARY');
                const tabMaxSends = isPaused
                  ? 0
                  : isCanary
                    ? Math.max(0, Math.min(dailyCap, Number(tabBreaker.canaryCap || 0)))
                    : dailyCap;
                const tabSnapshot = getOutreachTabMetadataSnapshot_(ss, tabName, effectiveSnapshot);
                if (!tabSnapshot || !tabSnapshot.sheet || tabMaxSends <= 0) {
                  return {
                    tabName,
                    sheet: tabSnapshot ? tabSnapshot.sheet : null,
                    rows: [],
                    cursor: 0,
                    sent: 0,
                    maxSends: 0,
                    isCanary,
                    breakerState: tabBreaker ? tabBreaker.state : 'ACTIVE',
                    followUpCols: null,
                  };
                }
                const rows = [];
                for (let i = 0; i < tabSnapshot.rows.length; i++) {
                  const row = tabSnapshot.rows[i];
                  const status = String(row.status || '')
                    .trim()
                    .toUpperCase();
                  const recipient = String(row.recipientEmail || '').trim();
                  if (status === 'READY' && recipient && recipient.includes('@')) {
                    const fallbackUrl = String(row.fallbackUrl || '').trim();
                    rows.push({
                      rowIndex: row.rowIndex,
                      company: row.company,
                      recipient,
                      fallbackUrl,
                      website: fallbackUrl,
                      subject: '',
                      body: '',
                      hydrated: false,
                    });
                  }
                }
                const hasAllFollowUpCols = Boolean(
                  tabSnapshot.followUpCols &&
                  tabSnapshot.followUpCols.threadIdCol &&
                  tabSnapshot.followUpCols.followupStageCol &&
                  tabSnapshot.followUpCols.nextActionDateCol
                );
                return {
                  tabName,
                  sheet: tabSnapshot.sheet,
                  rows,
                  cursor: 0,
                  sent: 0,
                  maxSends: tabMaxSends,
                  isCanary,
                  breakerState: tabBreaker ? tabBreaker.state : 'ACTIVE',
                  followUpCols: hasAllFollowUpCols ? tabSnapshot.followUpCols : null,
                };
              };

              const enQueue = buildQueue(OUTREACH_TAB_EN);
              const esQueue = buildQueue(OUTREACH_TAB_ES);
              const ptQueue = buildQueue(OUTREACH_TAB_PT);
              return {
                dailyCap,
                preflight,
                enShare,
                suppressedRecipients,
                suppressionVersion,
                enQueue,
                esQueue,
                ptQueue,
              };
            },
            { flush: false }
          );

        let initOutcome;
        try {
          initOutcome = runDailyInitialReadLocked(null);
          if (initOutcome && initOutcome.staleClaims && initOutcome.staleClaims.length > 0) {
            const verifiedStaleClaims = verifyStaleOutreachClaimsAgainstGmail_(
              initOutcome.staleClaims,
              { startTimeMs: startedAt }
            );
            if (verifiedStaleClaims.length === 0 && Date.now() - startedAt >= MAX_EXECUTION_MS) {
              return {
                ...baseResult,
                stoppedReason: 'time_limit',
                remainingQuota: MailApp.getRemainingDailyQuota(),
              };
            }
            initOutcome = runDailyInitialReadLocked(verifiedStaleClaims);
          }
        } catch (lockErr) {
          if (lockErr && lockErr.code === 'locked') {
            return lockedResult;
          }
          throw lockErr;
        }

        if (initOutcome.earlyResult) {
          return initOutcome.earlyResult;
        }

        const { dailyCap, preflight, enShare, suppressedRecipients, enQueue, esQueue, ptQueue } =
          initOutcome;
        const suppressionState = { version: initOutcome.suppressionVersion };
        const { complianceConfig, quotaReserve } = preflight;
        let { remainingQuota } = preflight;

        let targetEn = 0;
        let targetEs = 0;
        let targetPt = 0;
        const hasEnInit = enQueue.rows.length > 0 && enQueue.maxSends > 0;
        const hasEsInit = esQueue.rows.length > 0 && esQueue.maxSends > 0;
        const hasPtInit = ptQueue.rows.length > 0 && ptQueue.maxSends > 0;

        if (!hasPtInit) {
          targetEn = Math.min(dailyCap, Math.max(1, Math.round(dailyCap * enShare)));
          targetEs = Math.max(0, dailyCap - targetEn);
        } else if (hasEnInit && hasEsInit) {
          targetPt = Math.floor(dailyCap / 3);
          const remainingForEnEs = Math.max(0, dailyCap - targetPt);
          targetEn = Math.min(
            remainingForEnEs,
            Math.max(remainingForEnEs > 0 ? 1 : 0, Math.round(remainingForEnEs * enShare))
          );
          targetEs = Math.max(0, remainingForEnEs - targetEn);
        } else if (hasEnInit) {
          targetEn = Math.min(dailyCap, Math.max(1, Math.round(dailyCap * enShare)));
          targetPt = Math.max(0, dailyCap - targetEn);
        } else if (hasEsInit) {
          targetEs = Math.min(dailyCap, Math.max(1, Math.round(dailyCap * (1 - enShare))));
          targetPt = Math.max(0, dailyCap - targetEs);
        } else {
          targetPt = dailyCap;
        }
        targetEn = Math.min(targetEn, enQueue.maxSends);
        targetEs = Math.min(targetEs, esQueue.maxSends);
        targetPt = Math.min(targetPt, ptQueue.maxSends);

        let totalSent = 0;
        let skippedCount = 0;
        let errorCount = 0;
        let stoppedReason = 'completed';
        let turnIndex = 0;
        let hasPendingFlush = false;

        while (totalSent < dailyCap) {
          const enHasMore = enQueue.cursor < enQueue.rows.length && enQueue.sent < enQueue.maxSends;
          const esHasMore = esQueue.cursor < esQueue.rows.length && esQueue.sent < esQueue.maxSends;
          const ptHasMore = ptQueue.cursor < ptQueue.rows.length && ptQueue.sent < ptQueue.maxSends;
          if (!enHasMore && !esHasMore && !ptHasMore) break;
          if (Date.now() - startedAt >= MAX_EXECUTION_MS) {
            stoppedReason = 'time_limit';
            break;
          }

          // Interleave active tabs up to their per-tab share; allow spillover only within maxSends
          const queues = [
            { queue: enQueue, hasMore: enHasMore, target: targetEn },
            { queue: esQueue, hasMore: esHasMore, target: targetEs },
            { queue: ptQueue, hasMore: ptHasMore, target: targetPt },
          ];
          const underTarget = queues.filter((q) => q.hasMore && q.queue.sent < q.target);
          const candidates = underTarget.length > 0 ? underTarget : queues.filter((q) => q.hasMore);
          const chosen = candidates[turnIndex % candidates.length].queue;
          turnIndex++;

          const item = chosen.rows[chosen.cursor++];
          const dispatchResult = dispatchInitialOutreachRow_(chosen.sheet, item, {
            ss,
            leaseHandle,
            suppressionState,
            hydrateBeforeSend: true,
            isSpanish: chosen.tabName === OUTREACH_TAB_ES,
            language: getOutreachLanguageForTab_(chosen.tabName),
            complianceConfig,
            quotaReserve,
            remainingQuota,
            suppressedRecipients,
            followUpCols: chosen.followUpCols,
            pipelineSnapshot: effectiveSnapshot,
            startTimeMs: startedAt,
            tabName: chosen.tabName,
            successNote: chosen.isCanary
              ? 'Successfully dispatched via daily auto-send (canary recovery)'
              : 'Successfully dispatched via daily auto-send',
            suppressionTabLabel: chosen.tabName,
            formatSuccessLog: (rowItem) =>
              `Daily auto-send dispatched [${chosen.tabName}${chosen.isCanary ? ' — CANARY' : ''}] to: ${rowItem.recipient} (${rowItem.company})`,
            formatErrorLog: (rowItem, err) =>
              `Daily auto-send error for ${rowItem.recipient}: ${err}`,
          });

          if (typeof dispatchResult.remainingQuota === 'number') {
            remainingQuota = dispatchResult.remainingQuota;
          }
          if (dispatchResult.status === 'locked') {
            stoppedReason = 'locked';
            break;
          }
          if (dispatchResult.status === 'skipped') {
            skippedCount++;
            hasPendingFlush = true;
            continue;
          }
          if (dispatchResult.status === 'error') {
            errorCount++;
            hasPendingFlush = true;
            continue;
          }
          if (dispatchResult.status === 'quota_reserve') {
            stoppedReason = 'quota_reserve';
            break;
          }

          chosen.followUpCols = dispatchResult.followUpCols;
          chosen.sent++;
          if (chosen.isCanary) {
            recordCanarySend_(chosen.tabName, new Date(Date.now()).toISOString());
          }
          totalSent++;
          hasPendingFlush = false;
          if (totalSent >= dailyCap) {
            stoppedReason = 'daily_cap';
            break;
          }
          paceOutreachSend_(startedAt);
        }

        if (hasPendingFlush) {
          withOutreachWriteLock_(
            OUTREACH_SEND_LOCK_WAIT_MS,
            'daily bilingual outreach final flush',
            () => {}
          );
        }

        const canarySentEn = enQueue.isCanary ? enQueue.sent : 0;
        const canarySentEs = esQueue.isCanary ? esQueue.sent : 0;
        const canarySentPt = ptQueue.isCanary ? ptQueue.sent : 0;
        return {
          sent: totalSent,
          sentEn: enQueue.sent,
          sentEs: esQueue.sent,
          sentPt: ptQueue.sent,
          canarySent: canarySentEn + canarySentEs + canarySentPt,
          canarySentEn: canarySentEn,
          canarySentEs: canarySentEs,
          canarySentPt: canarySentPt,
          skipped: skippedCount,
          errors: errorCount,
          stoppedReason,
          remainingQuota,
        };
      } finally {
        clearOutreachPipelineSnapshot_(effectiveSnapshot);
      }
    }
  );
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
  const ss = getTargetSpreadsheet();
  const replies = scanRepliesAndOptOuts(startTimeMs);
  const bounces = detectAndMarkBounces(startTimeMs);
  const autoSendEnabled = getConfiguredBoolProperty(AUTO_SEND_ENABLED_PROPERTY, false);

  if (!autoSendEnabled) {
    const readOnlyBreaker =
      Date.now() - startTimeMs < MAX_EXECUTION_MS
        ? evaluateBounceCircuitBreaker(ss, bounces.bounced || 0, null, {
            readOnly: true,
            runBouncesByTab: bounces.bouncedByTab || {},
          })
        : null;
    maybeRefreshFallbackQueueForPipeline_(ss, startTimeMs, bounces);
    maybeRefreshOutreachStatusTab_(ss, startTimeMs, readOnlyBreaker, null);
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
      sentPt: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'auto_send_disabled',
      remainingQuota: remainingQuota,
    };
  }

  const circuitBreaker = evaluateBounceCircuitBreaker(ss, bounces.bounced || 0, null, {
    runBouncesByTab: bounces.bouncedByTab || {},
  });
  const breakerAlertResult = maybeHandleBounceBreakerOwnerAlert_(circuitBreaker);

  const burstTripped = Boolean(
    circuitBreaker.burstTripped || circuitBreaker.persistedCooldownActive
  );
  const hasEligibleColdTab = Boolean(
    !burstTripped &&
    circuitBreaker.byTab &&
    Object.keys(circuitBreaker.byTab).some((tabName) => {
      const tb = circuitBreaker.byTab[tabName];
      return (
        tb &&
        (tb.readyCount || 0) > 0 &&
        (tb.state === 'ACTIVE' || (tb.state === 'CANARY' && tb.canaryCap > 0))
      );
    })
  );

  if (circuitBreaker.tripped && !hasEligibleColdTab) {
    const followupEnabled = getConfiguredBoolProperty(FOLLOWUP_ENABLED_PROPERTY, false);
    let followups = {
      sent: 0,
      sentEn: 0,
      sentEs: 0,
      sentPt: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: burstTripped
        ? 'bounce_circuit_breaker'
        : followupEnabled
          ? 'skipped'
          : 'followup_disabled',
      remainingQuota: null,
    };

    if (!burstTripped && followupEnabled) {
      if (Date.now() - startTimeMs >= MAX_EXECUTION_MS) {
        followups.stoppedReason = 'time_limit';
      } else {
        const dailyCap = getConfiguredIntProperty(
          DAILY_SEND_CAP_PROPERTY,
          DEFAULT_DAILY_SEND_CAP,
          1
        );
        followups = sendDueFollowUps({
          startTimeMs: startTimeMs,
          maxSends: dailyCap,
          bypassGate: false,
          showAlert: false,
        });
      }
    }

    maybeRefreshFallbackQueueForPipeline_(ss, startTimeMs, bounces);
    maybeRefreshOutreachStatusTab_(ss, startTimeMs, circuitBreaker, null);
    const remainingQuota =
      typeof followups.remainingQuota === 'number'
        ? followups.remainingQuota
        : MailApp.getRemainingDailyQuota();
    Logger.log(
      'Daily outreach pipeline PAUSED cold sends by bounce circuit breaker (' +
        circuitBreaker.reason +
        '): rate=' +
        circuitBreaker.bounceRatePct +
        '% (' +
        circuitBreaker.bouncedCount +
        '/' +
        circuitBreaker.totalDispatched +
        '), runBounces=' +
        circuitBreaker.runHardBounces +
        ', followupsSent=' +
        (followups.sent || 0)
    );
    return {
      replies: replies,
      bounces: bounces,
      autoSendEnabled: true,
      followupEnabled: followupEnabled,
      circuitBreaker: circuitBreaker,
      breakerAlert: breakerAlertResult,
      followups: followups,
      sent: 0,
      sentEn: 0,
      sentEs: 0,
      sentPt: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'bounce_circuit_breaker',
      remainingQuota: remainingQuota,
    };
  }

  if (Date.now() - startTimeMs >= MAX_EXECUTION_MS) {
    maybeRefreshOutreachStatusTab_(ss, startTimeMs, circuitBreaker, null);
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
      breakerAlert: breakerAlertResult,
      sent: 0,
      sentEn: 0,
      sentEs: 0,
      sentPt: 0,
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
    sentPt: 0,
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
      sentPt: 0,
      canarySent: 0,
      canarySentEn: 0,
      canarySentEs: 0,
      canarySentPt: 0,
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
      sentPt: 0,
      canarySent: 0,
      canarySentEn: 0,
      canarySentEs: 0,
      canarySentPt: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'daily_cap',
      remainingQuota: MailApp.getRemainingDailyQuota(),
    };
  } else {
    batch = sendDailyBilingualBatch(startTimeMs, remainingDailyCap);
  }

  maybeRefreshFallbackQueueForPipeline_(ss, startTimeMs, bounces);
  maybeRefreshOutreachStatusTab_(ss, startTimeMs, circuitBreaker, batch);

  Logger.log(
    'Daily outreach pipeline complete. Sent: ' +
      batch.sent +
      ' (EN: ' +
      batch.sentEn +
      ', ES: ' +
      batch.sentEs +
      ', PT: ' +
      batch.sentPt +
      '), FollowUps: ' +
      followups.sent +
      ' (EN: ' +
      followups.sentEn +
      ', ES: ' +
      followups.sentEs +
      ', PT: ' +
      followups.sentPt +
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
    breakerAlert: breakerAlertResult,
    followups: followups,
    sent: batch.sent,
    sentEn: batch.sentEn,
    sentEs: batch.sentEs,
    sentPt: batch.sentPt,
    canarySent: batch.canarySent || 0,
    canarySentEn: batch.canarySentEn || 0,
    canarySentEs: batch.canarySentEs || 0,
    canarySentPt: batch.canarySentPt || 0,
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
function buildFollowUpBlockedRecipientsSet(ss, pipelineSnapshot) {
  const spreadsheet = ss || (pipelineSnapshot && pipelineSnapshot.ss) || getTargetSpreadsheet();
  const blocked = new Set();
  const tabs = ALL_OUTREACH_TABS;

  for (let t = 0; t < tabs.length; t++) {
    const tabSnapshot = getOutreachTabMetadataSnapshot_(spreadsheet, tabs[t], pipelineSnapshot);
    if (!tabSnapshot) continue;
    const followUpCols = tabSnapshot.followUpCols || {};
    for (let r = 0; r < tabSnapshot.rows.length; r++) {
      const row = tabSnapshot.rows[r];
      const status = String(row.status || '')
        .trim()
        .toUpperCase();
      const email = String(row.recipientEmail || '')
        .trim()
        .toLowerCase();
      if (!email) continue;
      const stage = followUpCols.followupStageCol
        ? parseInt(String(row.followupStage || '').trim(), 10)
        : NaN;
      if (
        FOLLOWUP_BLOCKED_STATUSES.indexOf(status) !== -1 ||
        (Number.isFinite(stage) && stage >= MAX_FOLLOWUP_STAGE)
      ) {
        blocked.add(email);
      }
    }
  }

  const pendingEntries = getPendingSentLedger_();
  for (let i = 0; i < pendingEntries.length; i++) {
    const entry = pendingEntries[i];
    const email = String((entry && entry.e) || '')
      .trim()
      .toLowerCase();
    if (email) {
      blocked.add(email);
    }
  }

  return blocked;
}

/**
 * Inspects an array of GmailMessages and returns true if it contains zero messages,
 * an unidentifiable sender, any bounce daemon message, or any non-draft message from
 * an external sender.
 */
function messagesHaveExternalOrBounceMessage(messages, selfAddresses) {
  if (!Array.isArray(messages) || messages.length === 0) {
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
 * Counts non-draft messages in a GmailMessage array sent by any address in selfAddresses.
 */
function countNonDraftSelfMessages_(messages, selfAddresses) {
  if (!Array.isArray(messages) || messages.length === 0 || !selfAddresses) {
    return 0;
  }

  let count = 0;
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg) continue;
    if (typeof msg.isDraft === 'function' && msg.isDraft()) {
      continue;
    }
    const fromRaw = typeof msg.getFrom === 'function' ? msg.getFrom() : '';
    const fromEmail = extractEmailAddress(fromRaw);
    if (fromEmail && selfAddresses.has(fromEmail)) {
      count++;
    }
  }
  return count;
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
  return messagesHaveExternalOrBounceMessage(messages, selfAddresses);
}

/**
 * Builds the Re: subject line for a 7-day follow-up from the sheet subject or thread's first message.
 */
function buildFollowUpReplySubject(rowSubject, thread, isSpanish) {
  const lang = resolveOutreachLanguage_(isSpanish);
  let baseSubject = String(rowSubject || '').trim();
  if (!baseSubject && thread && typeof thread.getFirstMessageSubject === 'function') {
    baseSubject = String(thread.getFirstMessageSubject() || '').trim();
  }
  if (!baseSubject) {
    baseSubject =
      lang === 'pt'
        ? 'Parceria editorial com o Playmaker'
        : lang === 'es'
          ? 'Colaboración con Playmaker'
          : 'Playmaker partnership';
  }
  if (/^re:\s*/i.test(baseSubject)) {
    return baseSubject;
  }
  return 'Re: ' + baseSubject;
}

/**
 * Builds a concise localized EN, ES, or PT-BR 7-day follow-up body containing a UTM-tagged
 * Playmaker URL and the required opt-out and compliance footer.
 */
function buildFollowUpReplyBody(company, isSpanish, complianceConfig, recipient) {
  const lang = resolveOutreachLanguage_(isSpanish);
  const cleanCompany = String(company || '').trim();
  const signoffName = (complianceConfig && complianceConfig.senderName) || 'Playmaker Team';
  const routePath = lang === 'pt' ? '/pt/' : lang === 'es' ? '/es/' : '/';
  const pressKitPath =
    lang === 'pt' ? '/pt/marketing.html' : lang === 'es' ? '/es/marketing.html' : '/marketing.html';
  const utmSource = normalizeProspectSlug(cleanCompany, recipient);
  const utmCampaign =
    lang === 'pt'
      ? OUTREACH_UTM_CAMPAIGN_PT
      : lang === 'es'
        ? OUTREACH_UTM_CAMPAIGN_ES
        : OUTREACH_UTM_CAMPAIGN_EN;
  const playmakerUrl = buildPlaymakerUtmUrl(routePath, utmSource, utmCampaign, 'followup_7d');
  const pressKitUrl = buildPlaymakerUtmUrl(
    pressKitPath,
    utmSource,
    utmCampaign,
    'followup_7d_press_kit'
  );

  let baseBody;
  if (lang === 'pt') {
    const greetingLine = cleanCompany ? 'Olá equipe do ' + cleanCompany + ',' : 'Olá equipe,';
    baseBody =
      greetingLine +
      '\n\n' +
      'Passando rapidamente para retomar meu e-mail anterior caso tenha ficado perdido na caixa de entrada esta semana. ' +
      'Acabamos de reunir 10 Hubs de Liga (incluindo Brasileirão e Copa Libertadores), 3 Hubs de Premiações, 40 Hubs de Clubes, 16 Hubs de Seleções, Passa e Joga (2 jogadores) em 12 de 12 modos, Ligas Privadas de Amigos (?league=CODE) e Raridade de Escolha ao Vivo. ' +
      'Se fizer sentido compartilhar um link gratuito dos 12 desafios diários de futebol em português no Playmaker (' +
      playmakerUrl +
      ') com a sua comunidade, aqui está também nosso kit de imprensa em português com capturas de tela e textos prontos: ' +
      pressKitUrl +
      '\n\n' +
      'Um abraço,\n' +
      signoffName;
  } else if (lang === 'es') {
    const greetingLine = cleanCompany ? 'Hola equipo de ' + cleanCompany + ',' : 'Hola equipo,';
    baseBody =
      greetingLine +
      '\n\n' +
      'Solo quería dar un breve seguimiento por si mi correo anterior quedó enterrado esta semana. ' +
      'Acabamos de sumar 10 Hubs de Liga, 3 Hubs de Premios, 40 Hubs de Club, 16 Hubs de Selección, Pasar y Jugar (2 jugadores) en 12 de 12 modos, Ligas Privadas de Amigos (?league=CODE) y Rareza de Elección en Vivo. ' +
      'Si les encaja probar un enlace directo a los 12 retos diarios gratuitos de fútbol en Playmaker ' +
      '(' +
      playmakerUrl +
      ') con su comunidad, aquí tienen también nuestro kit de prensa con capturas y enlaces listos para pegar: ' +
      pressKitUrl +
      '\n\n' +
      'Un saludo,\n' +
      signoffName;
  } else {
    const greetingLine = cleanCompany ? 'Hi ' + cleanCompany + ' team,' : 'Hi there,';
    baseBody =
      greetingLine +
      '\n\n' +
      'Just floating this back to the top of your inbox in case it got buried this week. ' +
      'We recently added 10 League Hubs, 3 Award Hubs, 40 dedicated Club Hubs, 16 Nation Hubs, 2-Player Pass & Play across 12 of 12 modes, Private Friend Leagues (?league=CODE), and Live Pick Rarity. ' +
      'If sharing a free daily football trivia link from Playmaker (' +
      playmakerUrl +
      ') could be a fun fit for your audience, our press kit has ready-to-paste snippets and screenshots here: ' +
      pressKitUrl +
      '\n\n' +
      'Best regards,\n' +
      signoffName;
  }

  return ensureOutboundBodyCompliance(baseBody, lang, complianceConfig);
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
      sentPt: 0,
      skipped: 0,
      errors: 0,
      stoppedReason: 'followup_disabled',
      remainingQuota: MailApp.getRemainingDailyQuota(),
    };
  }

  const baseResult = { sent: 0, sentEn: 0, sentEs: 0, sentPt: 0, skipped: 0, errors: 0 };
  const lockedResult = { ...baseResult, stoppedReason: 'locked', remainingQuota: null };
  const outcome = withOutreachSendLease_(
    {
      runner: 'sendDueFollowUps',
      returnOutcome: true,
      lockedLogMessage: 'Follow-up pass skipped: send lease unavailable.',
      showAlert,
      lockedAlertTitle: 'Follow-Up Pass Skipped',
      lockedAlertBody:
        'Another outreach run is already active. Wait for it to finish before running follow-ups.',
      lockedResult,
    },
    (leaseHandle) => {
      const sharedSnapshot =
        opts.pipelineSnapshot && typeof opts.pipelineSnapshot === 'object'
          ? opts.pipelineSnapshot
          : null;
      clearOutreachPipelineSnapshot_(sharedSnapshot);
      const ss = (sharedSnapshot && sharedSnapshot.ss) || getTargetSpreadsheet();
      const effectiveSnapshot = sharedSnapshot || createOutreachPipelineSnapshot_(ss);
      try {
        const todayIso = formatIsoDateOnly(startedAt);
        const tabs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES, OUTREACH_TAB_PT];

        const runFollowUpInitialReadLocked = (verifiedStaleClaims) =>
          withOutreachWriteLock_(
            OUTREACH_SEND_LOCK_WAIT_MS,
            'follow-up initial read',
            () => {
              if (Array.isArray(verifiedStaleClaims) && verifiedStaleClaims.length > 0) {
                applyVerifiedStaleOutreachClaims_(ss, verifiedStaleClaims, {
                  pipelineSnapshot: effectiveSnapshot,
                });
              }
              if (!verifiedStaleClaims) {
                reconcilePendingOutreachSentLedger_(ss, {
                  startTimeMs: startedAt,
                  pipelineSnapshot: effectiveSnapshot,
                });
                const staleClaims = collectStaleOutreachClaimsFromSnapshot_(
                  ss,
                  effectiveSnapshot,
                  tabs
                );
                if (staleClaims.length > 0) {
                  return { staleClaims };
                }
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

              const preflight = validateOutreachSendPreflight_({
                ss,
                pipelineSnapshot: effectiveSnapshot,
                allowRateTripped: true,
                compliancePrefix: 'Blocked outreach follow-up send',
                showAlert,
                complianceAlertTitle: 'Follow-Up Configuration Error',
                bounceAlertTitle: 'Follow-Up Pass Paused — Bounce Circuit Breaker',
                quotaAlertTitle: 'Follow-Up Pass Stopped',
                maxSends,
                formatQuotaLog: (rem, res) =>
                  `Follow-up pass stopped before starting: remaining quota (${rem}) <= reserve (${res}).`,
                formatQuotaAlertBody: (rem, res) =>
                  `Remaining Gmail quota (${rem}) is at or below reserve (${res}). No follow-ups were sent.`,
                baseResult,
              });
              if (!preflight.ok) {
                return {
                  earlyOutcome: {
                    result: preflight.result,
                    alertTitle: preflight.alertTitle,
                    alertBody: preflight.alertBody,
                  },
                };
              }

              const blockedRecipients = buildFollowUpBlockedRecipientsSet(ss, effectiveSnapshot);
              const suppressionVersion = getOutreachSuppressionVersion_();
              const tabWork = [];

              for (let t = 0; t < tabs.length; t++) {
                const tabName = tabs[t];
                const tabSnapshot = getOutreachTabMetadataSnapshot_(ss, tabName, effectiveSnapshot);
                if (!tabSnapshot || !tabSnapshot.sheet) continue;
                const sheet = tabSnapshot.sheet;
                const followUpCols = tabSnapshot.followUpCols || {};
                if (
                  !followUpCols.threadIdCol ||
                  !followUpCols.followupStageCol ||
                  !followUpCols.nextActionDateCol
                ) {
                  continue;
                }

                const tabCandidates = [];
                for (let r = 0; r < tabSnapshot.rows.length; r++) {
                  const row = tabSnapshot.rows[r];
                  const status = String(row.status || '')
                    .trim()
                    .toUpperCase();
                  if (status !== 'SENT') continue;

                  const stage = parseInt(String(row.followupStage || '').trim(), 10);
                  if (stage !== 1) continue;

                  const threadId = String(row.threadId || '')
                    .replace(/^'/, '')
                    .trim();
                  if (!threadId) {
                    tabCandidates.push({
                      rowIndex: row.rowIndex,
                      row,
                      threadId: '',
                      recipient: '',
                      missingThreadId: true,
                      thread: null,
                      messages: null,
                    });
                    continue;
                  }

                  const nextActionIso = normalizeIsoDateOnly(row.nextActionDate);
                  if (!nextActionIso || nextActionIso > todayIso) {
                    continue;
                  }

                  const recipient = String(row.recipientEmail || '')
                    .trim()
                    .toLowerCase();
                  tabCandidates.push({
                    rowIndex: row.rowIndex,
                    row,
                    threadId,
                    recipient,
                    missingThreadId: false,
                    thread: null,
                    messages: null,
                  });
                }

                tabWork.push({
                  tabName,
                  isSpanish: tabName === OUTREACH_TAB_ES,
                  language: getOutreachLanguageForTab_(tabName),
                  sheet,
                  followUpCols,
                  tabCandidates,
                });
              }

              return {
                maxSends,
                preflight,
                blockedRecipients,
                suppressionVersion,
                tabWork,
              };
            },
            { flush: false }
          );

        let initOutcome;
        try {
          initOutcome = runFollowUpInitialReadLocked(null);
          if (initOutcome && initOutcome.staleClaims && initOutcome.staleClaims.length > 0) {
            const verifiedStaleClaims = verifyStaleOutreachClaimsAgainstGmail_(
              initOutcome.staleClaims,
              { startTimeMs: startedAt }
            );
            if (verifiedStaleClaims.length === 0 && Date.now() - startedAt >= MAX_EXECUTION_MS) {
              const remainingQuota = MailApp.getRemainingDailyQuota();
              return {
                result: {
                  ...baseResult,
                  stoppedReason: 'time_limit',
                  remainingQuota,
                },
                alertTitle: showAlert ? 'Follow-Up Pass Complete' : null,
                alertBody: showAlert
                  ? 'Sent: 0 (EN: 0, ES: 0, PT: 0)\nSkipped: 0\nErrors: 0\nStopped: time_limit\nRemaining Gmail quota: ' +
                    remainingQuota
                  : null,
              };
            }
            initOutcome = runFollowUpInitialReadLocked(verifiedStaleClaims);
          }
        } catch (lockErr) {
          if (lockErr && lockErr.code === 'locked') {
            return {
              result: lockedResult,
              alertTitle: showAlert ? 'Follow-Up Pass Skipped' : null,
              alertBody: showAlert
                ? 'Another outreach run is already active. Wait for it to finish before running follow-ups.'
                : null,
            };
          }
          throw lockErr;
        }

        if (initOutcome.earlyOutcome) {
          return initOutcome.earlyOutcome;
        }

        const { maxSends, preflight, blockedRecipients, tabWork } = initOutcome;
        let lastSeenSuppressionVersion = initOutcome.suppressionVersion;
        const { complianceConfig, quotaReserve } = preflight;
        let { remainingQuota } = preflight;

        const selfAddresses = new Set();
        const senderEmail = getOutreachSenderEmail();
        if (senderEmail) selfAddresses.add(senderEmail);
        if (complianceConfig.replyTo) selfAddresses.add(complianceConfig.replyTo.toLowerCase());

        const followedUpThisRun = new Set();

        let totalSent = 0;
        let sentEn = 0;
        let sentEs = 0;
        let sentPt = 0;
        let skippedCount = 0;
        let errorCount = 0;
        let stoppedReason = 'completed';
        let hasPendingFlush = false;
        let lastLeaseRefreshMs = Date.now();

        const persistBlockedFollowUpRowUnlocked_ = (sheet, rowIndex, followUpCols, row, reason) => {
          const blockNote =
            '[' + new Date().toISOString() + '] Follow-up blocked pre-send (' + reason + ')';
          const liveNotes = String(sheet.getRange(rowIndex, 10).getValue() || '').trim();
          const baseNotes = liveNotes || String((row && row.notes) || '').trim();
          const sanitizedMergedNotes = sanitizeCellValue(
            baseNotes ? baseNotes + ' | ' + blockNote : blockNote
          );
          writeRowCellsBatched_(sheet, rowIndex, [
            { col: 10, value: sanitizedMergedNotes },
            { col: followUpCols.nextActionDateCol, value: '' },
          ]);
          return {
            nextActionDate: '',
            notes: sanitizedMergedNotes,
          };
        };

        for (let t = 0; t < tabWork.length; t++) {
          if (stoppedReason !== 'completed') break;

          const { tabName, language, sheet, followUpCols, tabCandidates } = tabWork[t];

          let cursor = 0;
          while (cursor < tabCandidates.length && stoppedReason === 'completed') {
            const remainingSends = maxSends - totalSent;
            if (remainingSends <= 0) {
              stoppedReason = 'daily_cap';
              break;
            }
            if (Date.now() - startedAt >= MAX_EXECUTION_MS) {
              stoppedReason = 'time_limit';
              break;
            }
            if (remainingQuota <= quotaReserve) {
              stoppedReason = 'quota_reserve';
              break;
            }

            const windowLimit = Math.min(
              remainingSends,
              Math.max(0, remainingQuota - quotaReserve),
              GMAIL_SEARCH_PAGE_SIZE
            );
            const windowCandidates = [];
            const windowThreadsById = new Map();
            const resolvedThreadGroups = [];
            const validThreads = [];
            let eligibleAttempts = 0;

            while (cursor < tabCandidates.length && eligibleAttempts < windowLimit) {
              const candidate = tabCandidates[cursor++];
              windowCandidates.push(candidate);

              if (
                candidate.missingThreadId ||
                !candidate.recipient ||
                blockedRecipients.has(candidate.recipient) ||
                followedUpThisRun.has(candidate.recipient)
              ) {
                continue;
              }

              const candidateCompany = String(
                (candidate.row && candidate.row.company) || ''
              ).trim();
              const candidateFallbackUrl = String(
                (candidate.row && candidate.row.fallbackUrl) || ''
              ).trim();
              const prePrefetchBlockReason = getPreSendBlockReason_(
                candidate.recipient,
                candidateCompany,
                candidateFallbackUrl
              );
              if (prePrefetchBlockReason) {
                candidate.preSendBlockReason = prePrefetchBlockReason;
                continue;
              }

              if (Date.now() - startedAt >= MAX_EXECUTION_MS) {
                break;
              }

              eligibleAttempts++;
              if (windowThreadsById.has(candidate.threadId)) {
                const cachedEntry = windowThreadsById.get(candidate.threadId);
                if (cachedEntry.thread) {
                  candidate.thread = cachedEntry.thread;
                  cachedEntry.candidates.push(candidate);
                }
              } else {
                let thread = null;
                try {
                  if (typeof GmailApp.getThreadById === 'function') {
                    thread = GmailApp.getThreadById(candidate.threadId);
                  }
                } catch (lookupErr) {
                  Logger.log(
                    'Follow-up skipped: GmailApp.getThreadById failed for ' +
                      candidate.threadId +
                      ': ' +
                      lookupErr
                  );
                  thread = null;
                }
                const entry = { thread, candidates: thread ? [candidate] : [] };
                windowThreadsById.set(candidate.threadId, entry);
                if (thread) {
                  candidate.thread = thread;
                  resolvedThreadGroups.push(entry);
                  validThreads.push(thread);
                }
              }

              if (
                leaseHandle &&
                typeof leaseHandle.refresh === 'function' &&
                Date.now() - lastLeaseRefreshMs >= OUTREACH_SEND_LEASE_PREFETCH_REFRESH_INTERVAL_MS
              ) {
                if (!leaseHandle.refresh()) {
                  Logger.log(
                    'Aborted 7-day follow-up prefetch [' +
                      tabName +
                      ']: lost OUTREACH_SEND_LEASE during Gmail thread lookup'
                  );
                  stoppedReason = 'locked';
                  break;
                }
                lastLeaseRefreshMs = Date.now();
              }
            }

            if (stoppedReason !== 'completed') {
              break;
            }

            if (validThreads.length > 0 && Date.now() - startedAt < MAX_EXECUTION_MS) {
              const fetchedMessages = getMessagesForThreadsInChunks(
                validThreads,
                startedAt,
                GMAIL_SEARCH_PAGE_SIZE
              );
              for (let i = 0; i < fetchedMessages.length; i++) {
                const groupCandidates = resolvedThreadGroups[i].candidates;
                for (let j = 0; j < groupCandidates.length; j++) {
                  groupCandidates[j].messages = fetchedMessages[i];
                }
              }
              if (leaseHandle && typeof leaseHandle.refresh === 'function') {
                if (!leaseHandle.refresh()) {
                  Logger.log(
                    'Aborted 7-day follow-up prefetch [' +
                      tabName +
                      ']: lost OUTREACH_SEND_LEASE after Gmail message prefetch'
                  );
                  stoppedReason = 'locked';
                  break;
                }
                lastLeaseRefreshMs = Date.now();
              }
            }

            for (let w = 0; w < windowCandidates.length; w++) {
              const candidate = windowCandidates[w];
              if (candidate.missingThreadId) {
                skippedCount++;
                continue;
              }

              const recipient = candidate.recipient;
              if (
                !recipient ||
                blockedRecipients.has(recipient) ||
                followedUpThisRun.has(recipient)
              ) {
                skippedCount++;
                continue;
              }

              if (Date.now() - startedAt >= MAX_EXECUTION_MS) {
                stoppedReason = 'time_limit';
                break;
              }

              if (candidate.preSendBlockReason) {
                const row = candidate.row;
                const rowIndex = candidate.rowIndex;
                let blockOutcome;
                try {
                  blockOutcome = withOutreachWriteLock_(
                    OUTREACH_SEND_LOCK_WAIT_MS,
                    'follow-up pre-send block',
                    () => {
                      if (leaseHandle && typeof leaseHandle.refreshUnlocked === 'function') {
                        if (!leaseHandle.refreshUnlocked()) {
                          Logger.log(
                            'Aborted 7-day follow-up [' +
                              tabName +
                              '] row ' +
                              rowIndex +
                              ' (' +
                              recipient +
                              '): lost OUTREACH_SEND_LEASE during pre-send block writeback'
                          );
                          return { locked: true };
                        }
                        lastLeaseRefreshMs = Date.now();
                      }
                      const liveStatus = String(sheet.getRange(rowIndex, 1).getValue() || '')
                        .trim()
                        .toUpperCase();
                      if (liveStatus !== 'SENT') {
                        applyOutreachSnapshotRowMutation_(effectiveSnapshot, tabName, rowIndex, {
                          status: liveStatus,
                        });
                        if (FOLLOWUP_BLOCKED_STATUSES.indexOf(liveStatus) !== -1) {
                          blockedRecipients.add(recipient);
                        }
                        return { patch: null };
                      }
                      const patch = persistBlockedFollowUpRowUnlocked_(
                        sheet,
                        rowIndex,
                        followUpCols,
                        row,
                        candidate.preSendBlockReason
                      );
                      return { patch };
                    }
                  );
                } catch (blockErr) {
                  if (blockErr && blockErr.code === 'locked') {
                    stoppedReason = 'locked';
                    break;
                  }
                  invalidateOutreachTabSnapshot_(effectiveSnapshot, tabName);
                  Logger.log(
                    'Warning: failed to persist blocked follow-up row [' +
                      tabName +
                      '] row ' +
                      rowIndex +
                      ': ' +
                      blockErr
                  );
                }
                if (blockOutcome && blockOutcome.locked) {
                  stoppedReason = 'locked';
                  break;
                }
                if (blockOutcome && blockOutcome.patch) {
                  applyOutreachSnapshotRowMutation_(
                    effectiveSnapshot,
                    tabName,
                    rowIndex,
                    blockOutcome.patch
                  );
                }
                blockedRecipients.add(recipient);
                Logger.log(
                  'Blocked 7-day follow-up pre-send [' +
                    tabName +
                    '] row ' +
                    rowIndex +
                    ' (' +
                    recipient +
                    '): ' +
                    candidate.preSendBlockReason
                );
                skippedCount++;
                continue;
              }

              if (totalSent >= maxSends) {
                stoppedReason = 'daily_cap';
                break;
              }

              if (remainingQuota <= quotaReserve) {
                stoppedReason = 'quota_reserve';
                break;
              }

              const thread = candidate.thread;
              if (
                !thread ||
                messagesHaveExternalOrBounceMessage(candidate.messages, selfAddresses)
              ) {
                skippedCount++;
                continue;
              }

              const row = candidate.row;
              const rowIndex = candidate.rowIndex;
              const threadId = candidate.threadId;
              const company = String(row.company || '').trim();

              if (
                countNonDraftSelfMessages_(candidate.messages, selfAddresses) >= MAX_FOLLOWUP_STAGE
              ) {
                try {
                  const promoPatch = withOutreachWriteLock_(
                    OUTREACH_SEND_LOCK_WAIT_MS,
                    'follow-up already-sent stage promotion',
                    () => {
                      const liveStageRaw = String(
                        sheet.getRange(rowIndex, followUpCols.followupStageCol).getValue() || ''
                      ).trim();
                      const liveStageNum = parseInt(liveStageRaw, 10);
                      if (
                        liveStageNum === 1 ||
                        liveStageRaw.toUpperCase() === FOLLOWUP_CLAIM_STAGE
                      ) {
                        const promoNote =
                          '[' +
                          new Date().toISOString() +
                          '] Follow-up already present in Gmail thread (promoted to stage 2)';
                        const liveNotes = String(
                          sheet.getRange(rowIndex, 10).getValue() || ''
                        ).trim();
                        const mergedNotes = sanitizeCellValue(
                          liveNotes ? liveNotes + ' | ' + promoNote : promoNote
                        );
                        if (followUpCols.nextActionDateCol < followUpCols.followupStageCol - 1) {
                          writeRowCellsBatched_(sheet, rowIndex, [
                            { col: 10, value: mergedNotes },
                            { col: followUpCols.followupStageCol, value: MAX_FOLLOWUP_STAGE },
                          ]);
                          writeRowCellsBatched_(sheet, rowIndex, [
                            { col: followUpCols.nextActionDateCol, value: '' },
                          ]);
                        } else {
                          writeRowCellsBatched_(sheet, rowIndex, [
                            { col: 10, value: mergedNotes },
                            { col: followUpCols.followupStageCol, value: MAX_FOLLOWUP_STAGE },
                            { col: followUpCols.nextActionDateCol, value: '' },
                          ]);
                        }
                        return {
                          followupStage: MAX_FOLLOWUP_STAGE,
                          nextActionDate: '',
                          notes: mergedNotes,
                        };
                      }
                      return null;
                    }
                  );
                  if (promoPatch) {
                    applyOutreachSnapshotRowMutation_(
                      effectiveSnapshot,
                      tabName,
                      rowIndex,
                      promoPatch
                    );
                  }
                } catch (promoErr) {
                  invalidateOutreachTabSnapshot_(effectiveSnapshot, tabName);
                  Logger.log(
                    'Warning: failed to promote already-followed-up row [' +
                      tabName +
                      '] row ' +
                      rowIndex +
                      ': ' +
                      promoErr
                  );
                }
                blockedRecipients.add(recipient);
                skippedCount++;
                continue;
              }

              let preSendCheck;
              try {
                preSendCheck = withOutreachWriteLock_(
                  OUTREACH_SEND_LOCK_WAIT_MS,
                  'follow-up pre-send check',
                  () => {
                    if (leaseHandle && typeof leaseHandle.refreshUnlocked === 'function') {
                      if (!leaseHandle.refreshUnlocked()) {
                        Logger.log(
                          'Aborted 7-day follow-up [' +
                            tabName +
                            '] row ' +
                            rowIndex +
                            ' (' +
                            recipient +
                            '): lost OUTREACH_SEND_LEASE during pre-send refresh'
                        );
                        return { proceed: false, locked: true };
                      }
                      lastLeaseRefreshMs = Date.now();
                    }

                    const liveVersion = getOutreachSuppressionVersion_();
                    if (liveVersion && liveVersion !== lastSeenSuppressionVersion) {
                      const refreshedBlocked = buildFollowUpBlockedRecipientsSet(ss, null);
                      refreshedBlocked.forEach((email) => blockedRecipients.add(email));
                      lastSeenSuppressionVersion = liveVersion;
                    }

                    if (blockedRecipients.has(recipient)) {
                      Logger.log(
                        'Skipped 7-day follow-up [' +
                          tabName +
                          '] row ' +
                          rowIndex +
                          ' (' +
                          recipient +
                          '): recipient became suppressed concurrently'
                      );
                      return { proceed: false };
                    }

                    const liveStatus = String(sheet.getRange(rowIndex, 1).getValue() || '')
                      .trim()
                      .toUpperCase();
                    if (liveStatus !== 'SENT') {
                      applyOutreachSnapshotRowMutation_(effectiveSnapshot, tabName, rowIndex, {
                        status: liveStatus,
                      });
                      if (FOLLOWUP_BLOCKED_STATUSES.indexOf(liveStatus) !== -1) {
                        blockedRecipients.add(recipient);
                      }
                      Logger.log(
                        'Skipped 7-day follow-up [' +
                          tabName +
                          '] row ' +
                          rowIndex +
                          ' (' +
                          recipient +
                          '): live status is ' +
                          (liveStatus || '(blank)') +
                          ' (expected SENT)'
                      );
                      return { proceed: false };
                    }

                    const liveStageRaw = String(
                      sheet.getRange(rowIndex, followUpCols.followupStageCol).getValue() || ''
                    ).trim();
                    const liveStageNum = parseInt(liveStageRaw, 10);
                    if (liveStageNum !== 1 || liveStageRaw.toUpperCase() === FOLLOWUP_CLAIM_STAGE) {
                      applyOutreachSnapshotRowMutation_(effectiveSnapshot, tabName, rowIndex, {
                        followupStage: liveStageRaw,
                      });
                      Logger.log(
                        'Skipped 7-day follow-up [' +
                          tabName +
                          '] row ' +
                          rowIndex +
                          ' (' +
                          recipient +
                          '): live Follow-Up Stage is ' +
                          (liveStageRaw || '(blank)') +
                          ' (expected 1)'
                      );
                      return { proceed: false };
                    }

                    const liveFallbackUrl = String(
                      sheet.getRange(rowIndex, 6).getValue() || ''
                    ).trim();
                    const lockedPreSendBlockReason = getPreSendBlockReason_(
                      recipient,
                      company,
                      liveFallbackUrl || String(row.fallbackUrl || '').trim()
                    );
                    if (lockedPreSendBlockReason) {
                      const blockPatch = persistBlockedFollowUpRowUnlocked_(
                        sheet,
                        rowIndex,
                        followUpCols,
                        row,
                        lockedPreSendBlockReason
                      );
                      applyOutreachSnapshotRowMutation_(
                        effectiveSnapshot,
                        tabName,
                        rowIndex,
                        blockPatch
                      );
                      blockedRecipients.add(recipient);
                      Logger.log(
                        'Blocked 7-day follow-up pre-send [' +
                          tabName +
                          '] row ' +
                          rowIndex +
                          ' (' +
                          recipient +
                          '): ' +
                          lockedPreSendBlockReason
                      );
                      return { proceed: false };
                    }

                    writeRowCellsBatched_(sheet, rowIndex, [
                      { col: followUpCols.followupStageCol, value: FOLLOWUP_CLAIM_STAGE },
                    ]);
                    return { proceed: true };
                  }
                );
              } catch (preSendLockErr) {
                if (preSendLockErr && preSendLockErr.code === 'locked') {
                  stoppedReason = 'locked';
                  break;
                }
                throw preSendLockErr;
              }

              if (preSendCheck && preSendCheck.locked) {
                stoppedReason = 'locked';
                break;
              }
              if (!preSendCheck || !preSendCheck.proceed) {
                skippedCount++;
                continue;
              }
              applyOutreachSnapshotRowMutation_(effectiveSnapshot, tabName, rowIndex, {
                followupStage: FOLLOWUP_CLAIM_STAGE,
              });

              let emailSent = false;
              try {
                const tabLang = language || getOutreachLanguageForTab_(tabName);
                const replySubject = buildFollowUpReplySubject(row.subject, thread, tabLang);
                const replyBody = buildFollowUpReplyBody(
                  company,
                  tabLang,
                  complianceConfig,
                  recipient
                );
                GmailApp.sendEmail(recipient, replySubject, replyBody, {
                  name: complianceConfig.senderName,
                  replyTo: complianceConfig.replyTo,
                });
                emailSent = true;
                remainingQuota = Math.max(0, remainingQuota - 1);
                totalSent++;
                if (tabLang === 'pt') sentPt++;
                else if (tabLang === 'es') sentEs++;
                else sentEn++;
                followedUpThisRun.add(recipient);
                blockedRecipients.add(recipient);

                const sentAtMs = Date.now();
                const followupNote =
                  '[' +
                  new Date(sentAtMs).toISOString() +
                  '] Sent 7-day in-thread follow-up (stage 2)';
                let sanitizedMergedNotes = sanitizeCellValue(
                  String(row.notes || '').trim()
                    ? String(row.notes || '').trim() + ' | ' + followupNote
                    : followupNote
                );

                const writebackResult = commitPostSendWriteback_({
                  startTimeMs: startedAt,
                  writeFn: () => {
                    withOutreachWriteLock_(
                      INGEST_LOCK_WAIT_MS,
                      'follow-up post-send writeback',
                      () => {
                        const liveNotes = String(
                          sheet.getRange(rowIndex, 10).getValue() || ''
                        ).trim();
                        const baseNotes = liveNotes || String(row.notes || '').trim();
                        const mergedNotes = baseNotes
                          ? baseNotes + ' | ' + followupNote
                          : followupNote;
                        sanitizedMergedNotes = sanitizeCellValue(mergedNotes);

                        if (followUpCols.nextActionDateCol < followUpCols.followupStageCol - 1) {
                          // Non-contiguous reverse layout: write Follow-Up Stage before Next Action Date.
                          writeRowCellsBatched_(sheet, rowIndex, [
                            { col: 10, value: sanitizedMergedNotes },
                            { col: followUpCols.followupStageCol, value: MAX_FOLLOWUP_STAGE },
                          ]);
                          writeRowCellsBatched_(sheet, rowIndex, [
                            { col: followUpCols.nextActionDateCol, value: '' },
                          ]);
                        } else {
                          writeRowCellsBatched_(sheet, rowIndex, [
                            { col: 10, value: sanitizedMergedNotes },
                            { col: followUpCols.followupStageCol, value: MAX_FOLLOWUP_STAGE },
                            { col: followUpCols.nextActionDateCol, value: '' },
                          ]);
                        }
                      }
                    );
                  },
                  ledgerEntry: {
                    k: 'f',
                    t: encodeLedgerTabCode_(tabName),
                    r: rowIndex,
                    e: recipient,
                    ts: sentAtMs,
                    st: MAX_FOLLOWUP_STAGE,
                  },
                });

                if (writebackResult.ok) {
                  hasPendingFlush = false;
                  applyOutreachSnapshotRowMutation_(effectiveSnapshot, tabName, rowIndex, {
                    followupStage: MAX_FOLLOWUP_STAGE,
                    nextActionDate: '',
                    notes: sanitizedMergedNotes,
                  });
                } else {
                  errorCount++;
                  invalidateOutreachTabSnapshot_(effectiveSnapshot, tabName);
                  Logger.log(
                    'Post-send sheet writeback failed for follow-up [' +
                      tabName +
                      '] row ' +
                      rowIndex +
                      ' (' +
                      recipient +
                      '; email already sent, recorded in pending ledger): ' +
                      writebackResult.error
                  );
                }
                Logger.log(
                  'Sent 7-day follow-up [' +
                    tabName +
                    '] to: ' +
                    recipient +
                    ' (thread=' +
                    threadId +
                    ')'
                );
              } catch (sendErr) {
                errorCount++;
                if (emailSent) {
                  Logger.log(
                    'Post-send sheet writeback failed for follow-up [' +
                      tabName +
                      '] row ' +
                      rowIndex +
                      ' (' +
                      recipient +
                      '; email already sent): ' +
                      sendErr
                  );
                  invalidateOutreachTabSnapshot_(effectiveSnapshot, tabName);
                } else {
                  Logger.log('Error sending follow-up to ' + recipient + ': ' + sendErr);
                  try {
                    const errAtMs = Date.now();
                    const backoffDate = computeNextActionDateIso(
                      errAtMs,
                      FOLLOWUP_ERROR_BACKOFF_DAYS
                    );
                    const errMessage =
                      sendErr && sendErr.message ? String(sendErr.message) : String(sendErr);
                    const errNote =
                      '[' +
                      new Date(errAtMs).toISOString() +
                      '] Follow-up send error (backoff until ' +
                      backoffDate +
                      '): ' +
                      errMessage;
                    withOutreachWriteLock_(
                      INGEST_LOCK_WAIT_MS,
                      'follow-up error backoff writeback',
                      () => {
                        const liveNotes = String(
                          sheet.getRange(rowIndex, 10).getValue() || ''
                        ).trim();
                        const baseNotes = liveNotes || String(row.notes || '').trim();
                        const mergedErrNotes = baseNotes ? baseNotes + ' | ' + errNote : errNote;
                        const sanitizedErrNotes = sanitizeCellValue(mergedErrNotes);
                        writeRowCellsBatched_(sheet, rowIndex, [
                          { col: 10, value: sanitizedErrNotes },
                          { col: followUpCols.followupStageCol, value: 1 },
                          { col: followUpCols.nextActionDateCol, value: backoffDate },
                        ]);
                        hasPendingFlush = true;
                        applyOutreachSnapshotRowMutation_(effectiveSnapshot, tabName, rowIndex, {
                          followupStage: 1,
                          nextActionDate: backoffDate,
                          notes: sanitizedErrNotes,
                        });
                      }
                    );
                  } catch (backoffErr) {
                    invalidateOutreachTabSnapshot_(effectiveSnapshot, tabName);
                    Logger.log(
                      'Failed to record follow-up error backoff for ' +
                        recipient +
                        ': ' +
                        backoffErr
                    );
                  }
                }
              }

              if (emailSent) {
                if (totalSent >= maxSends) {
                  stoppedReason = 'daily_cap';
                  break;
                }

                paceOutreachSend_(startedAt);
              }
            }
          }
        }

        if (hasPendingFlush) {
          withOutreachWriteLock_(OUTREACH_SEND_LOCK_WAIT_MS, 'follow-up final flush', () => {});
        }

        const alertTitle = showAlert ? 'Follow-Up Pass Complete' : null;
        const alertBody = showAlert
          ? 'Sent: ' +
            totalSent +
            ' (EN: ' +
            sentEn +
            ', ES: ' +
            sentEs +
            ', PT: ' +
            sentPt +
            ')\nSkipped: ' +
            skippedCount +
            '\nErrors: ' +
            errorCount +
            '\nStopped: ' +
            stoppedReason +
            '\nRemaining Gmail quota: ' +
            remainingQuota
          : null;

        return {
          result: {
            sent: totalSent,
            sentEn: sentEn,
            sentEs: sentEs,
            sentPt: sentPt,
            skipped: skippedCount,
            errors: errorCount,
            stoppedReason: stoppedReason,
            remainingQuota: remainingQuota,
          },
          alertTitle,
          alertBody,
        };
      } finally {
        clearOutreachPipelineSnapshot_(effectiveSnapshot);
      }
    }
  );

  if (outcome && outcome.alertTitle && outcome.alertBody) {
    showUiAlertIfAvailable(outcome.alertTitle, outcome.alertBody);
  }
  return outcome ? outcome.result : null;
}

/**
 * 🔁 Sheets menu action: runs due 7-day follow-ups on demand with operator summary alert.
 */
function runManualDueFollowUps() {
  return sendDueFollowUps({ bypassGate: true, showAlert: true });
}

/**
 * Maps a fallback channel type or explicit UTM medium to the standardized outreach utm_medium value.
 */
function resolveFallbackUtmMedium(channelOrMedium) {
  const raw = String(channelOrMedium || '')
    .trim()
    .toLowerCase();
  if (!raw || raw === 'email' || raw === 'outreach_email' || raw === OUTREACH_UTM_MEDIUM) {
    return OUTREACH_UTM_MEDIUM;
  }
  if (
    raw === 'social_dm' ||
    raw === 'outreach_social_dm' ||
    raw === OUTREACH_UTM_MEDIUM_SOCIAL_DM
  ) {
    return OUTREACH_UTM_MEDIUM_SOCIAL_DM;
  }
  if (raw === 'web_form' || raw === 'outreach_web_form' || raw === OUTREACH_UTM_MEDIUM_WEB_FORM) {
    return OUTREACH_UTM_MEDIUM_WEB_FORM;
  }
  return sanitizeUtmSlug(raw);
}

/**
 * Rewrites or appends utm_medium on a Playmaker URL without relying on the URL global.
 */
function rewriteUrlUtmMedium(url, targetMedium) {
  const str = String(url || '').trim();
  if (!str) return str;
  const encodedMedium = encodeURIComponent(resolveFallbackUtmMedium(targetMedium));
  if (/([?&]utm_medium=)[^&#]*/i.test(str)) {
    return str.replace(/([?&]utm_medium=)[^&#]*/i, '$1' + encodedMedium);
  }
  const hashIdx = str.indexOf('#');
  const base = hashIdx >= 0 ? str.slice(0, hashIdx) : str;
  const hash = hashIdx >= 0 ? str.slice(hashIdx) : '';
  const sep = base.indexOf('?') >= 0 ? '&' : '?';
  return base + sep + 'utm_medium=' + encodedMedium + hash;
}

/**
 * Extracts the UTM-tagged Playmaker URL from an outreach Email Body, or synthesizes a
 * localized UTM-tagged fallback URL if none is present. When channelOrMedium is provided
 * (e.g. 'social_dm' or 'web_form'), rewrites or emits the matching channel-specific utm_medium.
 */
function extractPlaymakerUtmUrlFromBody(emailBody, company, isSpanish, channelOrMedium) {
  const lang = resolveOutreachLanguage_(isSpanish);
  const targetMedium = resolveFallbackUtmMedium(channelOrMedium);
  const bodyStr = String(emailBody || '');
  const matches = bodyStr.match(/https:\/\/playmaker\.best[^\s)"'<>]*/gi) || [];
  let firstClean = '';
  for (let i = 0; i < matches.length; i++) {
    const cleaned = matches[i].replace(/[.,;:!?]+$/, '');
    if (!firstClean) firstClean = cleaned;
    if (/utm_source=/i.test(cleaned)) {
      return rewriteUrlUtmMedium(cleaned, targetMedium);
    }
  }
  if (firstClean) {
    return rewriteUrlUtmMedium(firstClean, targetMedium);
  }
  const routePath = lang === 'pt' ? '/pt/' : lang === 'es' ? '/es/' : '/';
  const campaign =
    lang === 'pt'
      ? OUTREACH_UTM_CAMPAIGN_PT
      : lang === 'es'
        ? OUTREACH_UTM_CAMPAIGN_ES
        : OUTREACH_UTM_CAMPAIGN_EN;
  return buildPlaymakerUtmUrl(
    routePath,
    normalizeProspectSlug(company, ''),
    campaign,
    'fallback',
    targetMedium
  );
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
 * Generates localized EN, ES, or PT-BR fallback outreach copy tailored to social DM vs web contact forms.
 */
function buildFallbackCopyForLead(lead) {
  const company = String((lead && lead.company) || '').trim() || 'Team';
  const category = String((lead && lead.category) || '').trim();
  const fallbackChannel = String((lead && lead.fallbackChannel) || '').trim();
  const fallbackUrl = String((lead && lead.fallbackUrl) || '').trim();
  const lang = resolveOutreachLanguage_(
    lead && lead.language !== undefined ? lead.language : Boolean(lead && lead.isSpanish)
  );
  const senderName =
    String((lead && lead.senderName) || '').trim() ||
    getConfiguredStringProperty(SENDER_NAME_PROPERTY) ||
    'Playmaker Team';

  const channelType = classifyFallbackChannelType(fallbackChannel, fallbackUrl);
  const utmMedium = resolveFallbackUtmMedium(channelType);
  const playmakerUrl = extractPlaymakerUtmUrlFromBody(
    lead && lead.emailBody,
    company,
    lang,
    utmMedium
  );

  if (channelType === 'social_dm') {
    const dmMessage =
      lang === 'pt'
        ? 'Olá ' +
          company +
          '! Criamos o Playmaker, um arcade gratuito com 12 desafios diários de futebol em português sem cadastro (Maiores Transferências, Escalação, Passaporte FC e mais), 10 Hubs de Liga, 3 Hubs de Premiações e Passa e Joga (2 jogadores) em 12 de 12 modos. Topam testar um desafio diário com a sua audiência? ' +
          playmakerUrl
        : lang === 'es'
          ? '¡Hola ' +
            company +
            '! Creamos Playmaker, un arcade gratuito con 12 retos diarios de fútbol sin registro (Top Fichajes, Once Inicial, Pasaporte FC y más), 10 Hubs de Liga, 3 Hubs de Premios y Pasar y Jugar (2 jugadores) en 12 de 12 modos. ¿Les gustaría probar un reto diario con su comunidad? ' +
            playmakerUrl
          : 'Hey ' +
            company +
            "! We built Playmaker — a free, no-signup arcade of 12 daily football trivia games (Top Transfers, Lin'em Up, Passport FC & more), 10 League Hubs, 3 Award Hubs, and 2-Player Pass & Play across 12 of 12 modes. Would love to share a daily challenge link for your audience: " +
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
  if (lang === 'pt') {
    subject = 'Parceria de trivia diária de futebol para o ' + company + ' — Playmaker';
    message =
      'Olá equipe do ' +
      company +
      ',\n\n' +
      'Entramos em contato porque a sua cobertura' +
      (category ? ' (' + category + ')' : '') +
      ' combina muito com o Playmaker, um arcade gratuito e sem cadastro com 12 jogos diários de trivia de futebol em português, 10 Hubs de Liga (incluindo Brasileirão e Copa Libertadores), 3 Hubs de Premiações e Passa e Joga (2 jogadores) em 12 de 12 modos, com dados verificados.\n\n' +
      'Todos os 12 modos se renovam às 00:00 UTC com grades de resultado sem spoilers. Vocês podem testar ao vivo aqui: ' +
      playmakerUrl +
      '\n\n' +
      'Podemos conversar sobre incluir um link de desafio diário para a sua comunidade?\n\n' +
      'Um abraço,\n' +
      senderName;
  } else if (lang === 'es') {
    subject = 'Colaboración de trivia diaria de fútbol para ' + company + ' — Playmaker';
    message =
      'Hola equipo de ' +
      company +
      ',\n\n' +
      'Les escribimos porque su cobertura' +
      (category ? ' (' + category + ')' : '') +
      ' encaja genial con Playmaker, un arcade gratuito y sin registro con 12 juegos diarios de trivia futbolera, 10 Hubs de Liga, 3 Hubs de Premios y Pasar y Jugar (2 jugadores) en 12 de 12 modos, basados en datos verificados.\n\n' +
      'Cada reto se reinicia a las 00:00 UTC y genera resultados sin spoilers listos para compartir. Pueden probarlo aquí: ' +
      playmakerUrl +
      '\n\n' +
      '¿Podemos explorar incluir un enlace de reto diario para su audiencia?\n\n' +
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
      'audience is a great match for Playmaker, a free, no-signup arcade of 12 daily football trivia puzzles featuring 10 League Hubs, 3 Award Hubs, and 2-Player Pass & Play across 12 of 12 modes, powered by verified career and match data.\n\n' +
      'All 12 modes reset daily at 00:00 UTC with spoiler-free share grids. You can try it live here: ' +
      playmakerUrl +
      '\n\n' +
      'Would you be open to featuring a daily challenge link for your community?\n\n' +
      'Best regards,\n' +
      senderName;
  }

  const copyText =
    (lang === 'pt' ? 'Assunto: ' : lang === 'es' ? 'Asunto: ' : 'Subject: ') +
    subject +
    '\n\n' +
    message;
  return {
    channelType: channelType,
    playmakerUrl: playmakerUrl,
    subject: subject,
    message: message,
    copyText: copyText,
  };
}

/**
 * Collects all BOUNCED and NEEDS_FALLBACK rows across all outreach tabs
 * with generated localized fallback copy.
 */
function collectFallbackLeads(ss, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const skipEmailBody = opts.skipEmailBody === true;
  const targetSs = ss || getTargetSpreadsheet();
  const tabs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES, OUTREACH_TAB_PT];
  const byTab = Object.create(null);
  const items = [];
  let bouncedCount = 0;
  let needsFallbackCount = 0;
  const senderName = getConfiguredStringProperty(SENDER_NAME_PROPERTY) || 'Playmaker Team';

  const requiredHeaderNames = [
    'Status',
    'Company / Entity',
    'Category',
    'Fallback Channel',
    'Fallback URL / Handle',
    'Email Body',
    'Sent Timestamp',
    'Notes / Log',
  ];

  for (let t = 0; t < tabs.length; t++) {
    const tabName = tabs[t];
    byTab[tabName] = [];
    const sheet = targetSs.getSheetByName(tabName);
    if (!sheet) continue;

    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) continue;

    const isSpanish = tabName === OUTREACH_TAB_ES;
    const language = getOutreachLanguageForTab_(tabName);
    const sheetLastCol = getSheetLastColumnSafe_(sheet);
    let headerToCol = readSheetHeaderIndexMap_(sheet, HEADERS.length);
    if (sheetLastCol > HEADERS.length) {
      let missingAny = false;
      for (let h = 0; h < requiredHeaderNames.length; h++) {
        if (!headerToCol[normalizeSheetHeader_(requiredHeaderNames[h])]) {
          missingAny = true;
          break;
        }
      }
      if (missingAny) {
        headerToCol = readSheetHeaderIndexMap_(sheet);
      }
    }

    let hasRecognizedHeader = false;
    for (let h = 0; h < HEADERS.length; h++) {
      if (headerToCol[normalizeSheetHeader_(HEADERS[h])]) {
        hasRecognizedHeader = true;
        break;
      }
    }

    const resolveCol = (headerName, canonicalCol) => {
      const mapped = headerToCol[normalizeSheetHeader_(headerName)];
      if (mapped) return mapped;
      return hasRecognizedHeader ? null : canonicalCol;
    };

    const statusCol = resolveCol('Status', 1);
    if (!statusCol) continue;
    const companyCol = resolveCol('Company / Entity', 2);
    const categoryCol = resolveCol('Category', 3);
    const fallbackChannelCol = resolveCol('Fallback Channel', 5);
    const fallbackUrlCol = resolveCol('Fallback URL / Handle', 6);
    const emailBodyCol = skipEmailBody ? null : resolveCol('Email Body', 8);
    const sentTimestampCol = resolveCol('Sent Timestamp', 9);
    const notesCol = resolveCol('Notes / Log', 10);

    const statusValues = sheet.getRange(2, statusCol, lastRow - 1, 1).getValues() || [];
    const matchedRows = [];
    for (let r = 0; r < statusValues.length; r++) {
      const status = String((statusValues[r] && statusValues[r][0]) || '')
        .trim()
        .toUpperCase();
      if (status === 'BOUNCED' || status === 'NEEDS_FALLBACK') {
        matchedRows.push({ rowIndex: r + 2, status: status });
      }
    }
    if (matchedRows.length === 0) continue;

    const neededCols = [];
    const candidateCols = [
      companyCol,
      categoryCol,
      fallbackChannelCol,
      fallbackUrlCol,
      emailBodyCol,
      sentTimestampCol,
      notesCol,
    ];
    for (let c = 0; c < candidateCols.length; c++) {
      const col = candidateCols[c];
      if (col && neededCols.indexOf(col) === -1) {
        neededCols.push(col);
      }
    }
    neededCols.sort((a, b) => a - b);

    const colSpans = [];
    let spanIdx = 0;
    while (spanIdx < neededCols.length) {
      const startCol = neededCols[spanIdx];
      let endCol = startCol;
      while (spanIdx + 1 < neededCols.length && neededCols[spanIdx + 1] === endCol + 1) {
        spanIdx++;
        endCol = neededCols[spanIdx];
      }
      colSpans.push({ startCol: startCol, width: endCol - startCol + 1 });
      spanIdx++;
    }

    const minRow = matchedRows[0].rowIndex;
    const maxRow = matchedRows[matchedRows.length - 1].rowIndex;
    const spanRowCount = maxRow - minRow + 1;
    const spanValuesBySpan = [];
    for (let s = 0; s < colSpans.length; s++) {
      const span = colSpans[s];
      spanValuesBySpan.push(
        sheet.getRange(minRow, span.startCol, spanRowCount, span.width).getValues() || []
      );
    }

    for (let m = 0; m < matchedRows.length; m++) {
      const matched = matchedRows[m];
      const status = matched.status;
      if (status === 'BOUNCED') bouncedCount++;
      else needsFallbackCount++;

      const relativeRowIdx = matched.rowIndex - minRow;
      const cellByCol = Object.create(null);
      for (let s = 0; s < colSpans.length; s++) {
        const span = colSpans[s];
        const spanMatrix = spanValuesBySpan[s];
        const spanRow = (spanMatrix && spanMatrix[relativeRowIdx]) || [];
        for (let offset = 0; offset < span.width; offset++) {
          cellByCol[span.startCol + offset] = spanRow[offset];
        }
      }

      const company = companyCol ? String(cellByCol[companyCol] || '').trim() : '';
      const category = categoryCol ? String(cellByCol[categoryCol] || '').trim() : '';
      const fallbackChannel = fallbackChannelCol
        ? String(cellByCol[fallbackChannelCol] || '').trim()
        : '';
      const fallbackUrl = fallbackUrlCol ? String(cellByCol[fallbackUrlCol] || '').trim() : '';
      const emailBody = emailBodyCol ? String(cellByCol[emailBodyCol] || '') : '';
      const sentTimestamp = sentTimestampCol
        ? String(cellByCol[sentTimestampCol] || '').trim()
        : '';
      const notes = notesCol ? String(cellByCol[notesCol] || '').trim() : '';

      const generated = buildFallbackCopyForLead({
        company: company,
        category: category,
        fallbackChannel: fallbackChannel,
        fallbackUrl: fallbackUrl,
        emailBody: emailBody,
        isSpanish: isSpanish,
        language: language,
        senderName: senderName,
      });

      const entry = {
        tabName: tabName,
        rowIndex: matched.rowIndex,
        status: status,
        language: language.toUpperCase(),
        company: company,
        category: category,
        fallbackChannel: fallbackChannel,
        fallbackUrl: fallbackUrl,
        sentTimestamp: sentTimestamp,
        notes: notes,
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
 * Overwrites a sheet's top-left range with `rows` first, then clears any stale trailing
 * rows or columns without issuing a destructive `clearContents()` ahead of `setValues()`.
 * Falls back to writing empty strings when a mock Range does not implement `clearContent()`.
 */
function overwriteSheetValuesAndTrim_(sheet, rows) {
  if (!sheet || !Array.isArray(rows) || rows.length === 0 || !Array.isArray(rows[0])) {
    return;
  }
  const numRows = rows.length;
  const numCols = rows[0].length;
  if (numCols <= 0) return;

  const prevLastRow = typeof sheet.getLastRow === 'function' ? Number(sheet.getLastRow()) || 0 : 0;
  const prevLastCol =
    typeof sheet.getLastColumn === 'function' ? Number(sheet.getLastColumn()) || 0 : 0;

  sheet.getRange(1, 1, numRows, numCols).setValues(rows);

  const clearRangeSafe = (startRow, startCol, rowCount, colCount) => {
    if (rowCount <= 0 || colCount <= 0) return;
    const range = sheet.getRange(startRow, startCol, rowCount, colCount);
    if (range && typeof range.clearContent === 'function') {
      range.clearContent();
    } else if (range && typeof range.setValues === 'function') {
      const blanks = [];
      for (let r = 0; r < rowCount; r++) {
        const blankRow = [];
        for (let c = 0; c < colCount; c++) {
          blankRow.push('');
        }
        blanks.push(blankRow);
      }
      range.setValues(blanks);
    }
  };

  if (prevLastRow > numRows) {
    const clearCols = Math.max(prevLastCol, numCols);
    clearRangeSafe(numRows + 1, 1, prevLastRow - numRows, clearCols);
  }
  if (prevLastCol > numCols) {
    clearRangeSafe(1, numCols + 1, numRows, prevLastCol - numCols);
  }
}

/**
 * Headless helper: writes/refreshes the 'Fallback Queue' tab with every BOUNCED and
 * NEEDS_FALLBACK lead across both tabs and ready-to-paste EN/ES copy.
 * Supports pre-collected leads ({ collected }) and callers that already hold ScriptLock ({ skipLock: true }).
 */
function refreshFallbackQueueTab_(ss, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const targetSs = ss || getTargetSpreadsheet();
  const skipLock = opts.skipLock === true;
  const lockWaitMs =
    typeof opts.lockWaitMs === 'number' && Number.isFinite(opts.lockWaitMs) && opts.lockWaitMs >= 0
      ? opts.lockWaitMs
      : INGEST_LOCK_WAIT_MS;
  const contextLabel = opts.contextLabel || 'refresh fallback queue';

  const collectedLeads =
    opts.collected && Array.isArray(opts.collected.items)
      ? opts.collected
      : collectFallbackLeads(targetSs);

  const writeQueue = () => {
    let queueSheet = targetSs.getSheetByName(FALLBACK_QUEUE_TAB);
    if (!queueSheet) {
      queueSheet = targetSs.insertSheet(FALLBACK_QUEUE_TAB);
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
    for (let i = 0; i < collectedLeads.items.length; i++) {
      const item = collectedLeads.items[i];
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
    overwriteSheetValuesAndTrim_(queueSheet, rows);
    if (skipLock) {
      safeSpreadsheetFlush();
    }
    return collectedLeads;
  };

  if (skipLock) {
    return writeQueue();
  }
  return withOutreachWriteLock_(lockWaitMs, contextLabel, writeQueue);
}

/**
 * Best-effort Fallback Queue refresh used by runDailyOutreachPipeline() whenever time budget
 * remains and either new hard bounces occurred, fallback leads exist, or the queue tab has stale rows.
 * Logs a warning on lock contention or transient errors instead of aborting pipeline reporting.
 */
function maybeRefreshFallbackQueueForPipeline_(ss, startTimeMs, bounces) {
  if (Date.now() - startTimeMs >= MAX_EXECUTION_MS) {
    return;
  }
  try {
    const targetSs = ss || getTargetSpreadsheet();
    const collected = collectFallbackLeads(targetSs, { skipEmailBody: true });
    const queueSheet = targetSs.getSheetByName(FALLBACK_QUEUE_TAB);
    const queueHasStaleRows = Boolean(
      queueSheet && typeof queueSheet.getLastRow === 'function' && queueSheet.getLastRow() > 1
    );
    const hasNewBounces = Boolean(bounces && bounces.bounced > 0);
    if (hasNewBounces || collected.total > 0 || queueHasStaleRows) {
      refreshFallbackQueueTab_(targetSs, {
        collected: collected,
        contextLabel: 'daily outreach pipeline fallback queue refresh',
      });
    }
  } catch (refreshErr) {
    Logger.log(
      'Daily outreach pipeline warning: could not refresh "' +
        FALLBACK_QUEUE_TAB +
        '" tab: ' +
        refreshErr
    );
  }
}

/**
 * 📋 Sheets menu action: writes/refreshes the 'Fallback Queue' tab with every BOUNCED and
 * NEEDS_FALLBACK lead across both tabs and ready-to-paste EN/ES copy, then displays a summary.
 */
function openFallbackCopySummary() {
  const ss = getTargetSpreadsheet();
  const collected = refreshFallbackQueueTab_(ss, {
    contextLabel: 'open fallback copy summary',
  });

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
 * Builds the tabular rows written to the dedicated 'Outreach Status' sheet tab.
 * Preserves the 10-column 'Fallback Queue' tab untouched and never writes secrets or URLs.
 */
function buildOutreachStatusSheetRows_(circuitBreaker, batchResult, diagnostics) {
  const updatedAtIso = new Date(Date.now()).toISOString();
  const cb = circuitBreaker && typeof circuitBreaker === 'object' ? circuitBreaker : null;
  const diag =
    diagnostics && typeof diagnostics === 'object'
      ? diagnostics
      : collectOutreachSendDiagnostics_();
  const overallState = cb ? cb.overallState || (cb.tripped ? 'PAUSED' : 'ACTIVE') : 'UNKNOWN';
  const overallReason = cb ? cb.reason || 'ok' : 'unavailable';
  const overallRatio = cb
    ? cb.bounceRatePct + '% (' + cb.bouncedCount + '/' + cb.totalDispatched + ')'
    : 'n/a';
  const globalFloor = cb && cb.windowFloorIso ? cb.windowFloorIso : 'none';
  const globalCutoff = cb && cb.effectiveCutoffIso ? cb.effectiveCutoffIso : 'none';
  const globalCooldown = cb && cb.cooldownUntil ? cb.cooldownUntil : 'none';
  const canaryCap =
    cb && typeof cb.canaryMaxSends === 'number' ? cb.canaryMaxSends : getBounceCanaryMaxSends_();

  let alertSentAt = 'none';
  try {
    const props = PropertiesService.getScriptProperties();
    if (props && typeof props.getProperty === 'function') {
      alertSentAt = props.getProperty(BOUNCE_BREAKER_ALERT_SENT_AT_PROPERTY) || 'none';
    }
  } catch (err) {}

  const resetInstructions =
    'Run GitHub Actions workflow ".github/workflows/outreach_ops.yml" (action=reset_only or reconcile_and_reset, lang=all|en|es|pt) or Apps Script menu item 13 (clearBounceCircuitBreakerCooldown).';

  const summaryRows = [
    ['Playmaker Outreach Status', 'Value'],
    ['Updated At (UTC)', updatedAtIso],
    ['Overall Breaker State', overallState],
    ['Overall Reason', overallReason],
    ['Rolling Bounce Rate (All Tabs)', overallRatio],
    ['Global Watermark Floor', globalFloor],
    ['Effective Rolling Cutoff', globalCutoff],
    ['Global Burst Cooldown Until', globalCooldown],
    ['Canary Max Sends / Tab / Day', canaryCap],
    ['Last Owner Alert Sent At', alertSentAt],
    ['Auto-Send Enabled', diag.autoSendEnabled ? 'true' : 'false'],
    ['Follow-Up Enabled', diag.followupEnabled ? 'true' : 'false'],
    ['Daily Pipeline Trigger Installed', diag.dailyPipelineTriggerInstalled ? 'true' : 'false'],
    ['Daily Monitor Trigger Installed', diag.dailyMonitorTriggerInstalled ? 'true' : 'false'],
    ['Reset Instructions', resetInstructions],
    ['', ''],
  ];

  const tabHeaders = [
    'Tab',
    'Lang',
    'State',
    'Reason',
    'Bounce Rate',
    'Bounced / Dispatched',
    'Effective Cutoff',
    'Tab Watermark',
    'Cooldown / Canary Lockout Until',
    'Canary Sent Today',
    'Last Sent Timestamp',
    'READY Count',
  ];

  const batch = batchResult && typeof batchResult === 'object' ? batchResult : null;
  const sentByLang = {
    en: batch ? Number(batch.sentEn || 0) : 0,
    es: batch ? Number(batch.sentEs || 0) : 0,
    pt: batch ? Number(batch.sentPt || 0) : 0,
  };
  const canarySentByLang = {
    en: batch ? Number(batch.canarySentEn || 0) : 0,
    es: batch ? Number(batch.canarySentEs || 0) : 0,
    pt: batch ? Number(batch.canarySentPt || 0) : 0,
  };

  const tabs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES, OUTREACH_TAB_PT];
  const tabRows = [tabHeaders];
  for (let i = 0; i < tabs.length; i++) {
    const tabName = tabs[i];
    const tb = cb && cb.byTab ? cb.byTab[tabName] || null : null;
    const lang = tb ? tb.lang : getOutreachLanguageForTab_(tabName);
    const tabSentNow = sentByLang[lang] || 0;
    const tabCanaryNow = canarySentByLang[lang] || 0;
    const readyCount = tb ? Math.max(0, Number(tb.readyCount || 0) - tabSentNow) : 0;
    const lastSent =
      tabSentNow > 0 ? updatedAtIso : tb && tb.lastSentTimestamp ? tb.lastSentTimestamp : 'none';
    const canaryToday = tb ? Number(tb.canarySentToday || 0) + tabCanaryNow : tabCanaryNow;
    const lockoutUntil =
      tb && tb.burstTripped && globalCooldown !== 'none'
        ? globalCooldown
        : tb && tb.canaryLockoutUntil
          ? tb.canaryLockoutUntil
          : 'none';
    tabRows.push([
      tabName,
      lang,
      tb ? tb.state : 'UNKNOWN',
      tb ? tb.reason : 'unavailable',
      tb ? tb.bounceRatePct + '%' : 'n/a',
      tb ? tb.bouncedCount + '/' + tb.totalDispatched : '0/0',
      tb && tb.effectiveCutoffIso ? tb.effectiveCutoffIso : 'none',
      tb && tb.windowFloorIso ? tb.windowFloorIso : 'none',
      lockoutUntil,
      canaryToday,
      lastSent,
      readyCount,
    ]);
  }

  const width = tabHeaders.length;
  const padded = [];
  for (let i = 0; i < summaryRows.length; i++) {
    const row = summaryRows[i].slice();
    while (row.length < width) row.push('');
    padded.push(sanitizeRow(row));
  }
  for (let i = 0; i < tabRows.length; i++) {
    padded.push(sanitizeRow(tabRows[i]));
  }
  return padded;
}

/**
 * Writes the current overall and per-tab bounce circuit breaker status into the dedicated
 * 'Outreach Status' sheet tab. Performs zero reads of the outreach lead tabs when
 * `circuitBreaker` is passed in.
 */
function refreshOutreachStatusTab_(ss, circuitBreaker, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const targetSs = ss || getTargetSpreadsheet();
  if (!targetSs || typeof targetSs.getSheetByName !== 'function') {
    return { written: false, reason: 'no_spreadsheet' };
  }
  const skipLock = Boolean(opts.skipLock);
  const lockWaitMs =
    typeof opts.lockWaitMs === 'number' ? opts.lockWaitMs : ATTRIBUTION_SYNC_LOCK_WAIT_MS;
  const contextLabel = opts.contextLabel || 'refresh outreach status tab';
  const rows = buildOutreachStatusSheetRows_(
    circuitBreaker,
    opts.batchResult || null,
    opts.diagnostics || null
  );

  const writeStatus = () => {
    let statusSheet = targetSs.getSheetByName(OUTREACH_STATUS_TAB);
    if (!statusSheet) {
      if (typeof targetSs.insertSheet !== 'function') {
        return { written: false, reason: 'cannot_insert_sheet' };
      }
      statusSheet = targetSs.insertSheet(OUTREACH_STATUS_TAB);
    }
    overwriteSheetValuesAndTrim_(statusSheet, rows);
    if (skipLock) {
      safeSpreadsheetFlush();
    }
    return { written: true, sheetName: OUTREACH_STATUS_TAB, rowCount: rows.length };
  };

  if (skipLock) {
    return writeStatus();
  }
  return withOutreachWriteLock_(lockWaitMs, contextLabel, writeStatus);
}

/**
 * Best-effort wrapper called on every runDailyOutreachPipeline() execution to update
 * the 'Outreach Status' tab without aborting pipeline execution on transient errors.
 */
function maybeRefreshOutreachStatusTab_(ss, startTimeMs, circuitBreaker, batchResult) {
  if (Date.now() - startTimeMs >= MAX_EXECUTION_MS) {
    return { written: false, reason: 'time_limit' };
  }
  try {
    return refreshOutreachStatusTab_(ss, circuitBreaker, {
      batchResult: batchResult,
      contextLabel: 'daily outreach pipeline status refresh',
    });
  } catch (statusErr) {
    Logger.log(
      'Daily outreach pipeline warning: could not refresh "' +
        OUTREACH_STATUS_TAB +
        '" tab: ' +
        statusErr
    );
    return { written: false, reason: 'error', error: String(statusErr) };
  }
}

/**
 * Formats a concise bounce circuit breaker status summary block for owner alerts and digests.
 */
function formatBounceBreakerStatusBlock_(circuitBreaker) {
  if (!circuitBreaker || typeof circuitBreaker !== 'object') {
    return 'Bounce Circuit Breaker: status unavailable.';
  }
  const lines = [
    'Bounce Circuit Breaker Status: ' +
      (circuitBreaker.overallState || (circuitBreaker.tripped ? 'PAUSED' : 'ACTIVE')) +
      ' (reason: ' +
      (circuitBreaker.reason || 'ok') +
      ')',
    'Rolling Bounce Rate (All Tabs): ' +
      circuitBreaker.bounceRatePct +
      '% (' +
      circuitBreaker.bouncedCount +
      '/' +
      circuitBreaker.totalDispatched +
      ', threshold: ' +
      circuitBreaker.maxBounceRatePct +
      '%)',
    'Global Watermark Floor: ' + (circuitBreaker.windowFloorIso || 'none'),
    'Global Burst Cooldown Until: ' + (circuitBreaker.cooldownUntil || 'none'),
  ];
  const tabs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES, OUTREACH_TAB_PT];
  if (circuitBreaker.byTab) {
    lines.push('Per-Tab Status:');
    for (let i = 0; i < tabs.length; i++) {
      const tabName = tabs[i];
      const tb = circuitBreaker.byTab[tabName];
      if (!tb) continue;
      lines.push(
        '  - ' +
          tabName +
          ' [' +
          tb.lang.toUpperCase() +
          ']: ' +
          tb.state +
          ' (' +
          tb.reason +
          ') | rate=' +
          tb.bounceRatePct +
          '% (' +
          tb.bouncedCount +
          '/' +
          tb.totalDispatched +
          ') | READY=' +
          (tb.readyCount || 0) +
          (tb.canaryLockoutUntil ? ' | canaryLockoutUntil=' + tb.canaryLockoutUntil : '')
      );
    }
  }
  lines.push(
    'Reset Instructions: Run GitHub Actions ".github/workflows/outreach_ops.yml" ' +
      '(action=reset_only or reconcile_and_reset, lang=all|en|es|pt) or Apps Script menu item 13 (clearBounceCircuitBreakerCooldown).'
  );
  return lines.join('\n');
}

/**
 * Sends at most one owner alert email via GmailApp.sendEmail when the bounce circuit breaker
 * transitions to tripped during runDailyOutreachPipeline(), guarded by Script Property
 * OUTREACH_BOUNCE_BREAKER_ALERT_SENT_AT and respecting Gmail daily quota reserves.
 * Clears the dedup property once the breaker returns to healthy (tripped === false).
 */
function maybeHandleBounceBreakerOwnerAlert_(circuitBreaker) {
  if (!circuitBreaker || typeof circuitBreaker !== 'object') {
    return { sent: false, reason: 'no_breaker' };
  }
  let props;
  try {
    props = PropertiesService.getScriptProperties();
  } catch (err) {
    return { sent: false, reason: 'props_unavailable' };
  }

  if (!circuitBreaker.tripped) {
    try {
      const existingAlert =
        props && typeof props.getProperty === 'function'
          ? props.getProperty(BOUNCE_BREAKER_ALERT_SENT_AT_PROPERTY)
          : null;
      if (existingAlert) {
        deleteScriptPropertySafe_(props, BOUNCE_BREAKER_ALERT_SENT_AT_PROPERTY);
      }
    } catch (clearErr) {
      Logger.log('Warning: could not clear bounce alert dedup property: ' + clearErr);
    }
    return { sent: false, reason: 'healthy' };
  }

  let alreadySentAt;
  try {
    alreadySentAt =
      props && typeof props.getProperty === 'function'
        ? String(props.getProperty(BOUNCE_BREAKER_ALERT_SENT_AT_PROPERTY) || '').trim()
        : '';
  } catch (readErr) {
    alreadySentAt = '';
  }
  if (alreadySentAt) {
    return { sent: false, reason: 'already_alerted', alertSentAt: alreadySentAt };
  }

  const recipientEmail =
    getOutreachSenderEmail() || getConfiguredStringProperty(REPLY_TO_PROPERTY).toLowerCase();
  if (!recipientEmail) {
    Logger.log('Bounce breaker alert skipped: could not determine owner email.');
    return { sent: false, reason: 'missing_recipient' };
  }

  const quotaReserve = getConfiguredIntProperty(QUOTA_RESERVE_PROPERTY, DEFAULT_QUOTA_RESERVE, 0);
  const remainingQuota = MailApp.getRemainingDailyQuota();
  if (remainingQuota <= quotaReserve) {
    Logger.log(
      'Bounce breaker alert skipped: remaining Gmail quota (' +
        remainingQuota +
        ') <= reserve (' +
        quotaReserve +
        ').'
    );
    return { sent: false, reason: 'quota_reserve', remainingQuota: remainingQuota };
  }

  const subject =
    'Playmaker Outreach Alert: Bounce Circuit Breaker ' +
    (circuitBreaker.overallState || 'PAUSED') +
    ' (' +
    circuitBreaker.reason +
    ')';
  const body =
    'Playmaker Cold Outreach Bounce Circuit Breaker triggered.\n\n' +
    formatBounceBreakerStatusBlock_(circuitBreaker) +
    '\n\nOpen the "' +
    OUTREACH_STATUS_TAB +
    '" tab in the Footy Feedback spreadsheet for live per-tab metrics.';

  try {
    GmailApp.sendEmail(recipientEmail, subject, body);
  } catch (sendErr) {
    const errMsg = sendErr && sendErr.message ? sendErr.message : String(sendErr);
    Logger.log('Bounce breaker owner alert failed to send: ' + errMsg);
    return { sent: false, reason: 'send_error', error: errMsg };
  }

  const alertSentAt = new Date(Date.now()).toISOString();
  try {
    if (props && typeof props.setProperty === 'function') {
      props.setProperty(BOUNCE_BREAKER_ALERT_SENT_AT_PROPERTY, alertSentAt);
    }
  } catch (propErr) {
    Logger.log('Warning: could not persist bounce alert timestamp: ' + propErr);
  }
  Logger.log('Sent one-time bounce circuit breaker alert email to ' + recipientEmail + '.');
  return { sent: true, recipient: recipientEmail, alertSentAt: alertSentAt };
}

/**
 * Formats the weekly fallback digest email body grouped by tab (EN / ES / PT),
 * including live bounce circuit breaker status and reset instructions.
 */
function formatWeeklyFallbackDigestBody(collected, circuitBreaker) {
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

  if (circuitBreaker && typeof circuitBreaker === 'object') {
    lines.push('========================================');
    lines.push('BOUNCE CIRCUIT BREAKER STATUS');
    lines.push('========================================');
    lines.push(formatBounceBreakerStatusBlock_(circuitBreaker));
    lines.push('');
  }

  const tabs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES, OUTREACH_TAB_PT];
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

  try {
    refreshFallbackQueueTab_(ss, {
      collected: collected,
      contextLabel: 'weekly fallback digest queue refresh',
    });
  } catch (refreshErr) {
    Logger.log(
      'Weekly fallback digest warning: could not refresh "' +
        FALLBACK_QUEUE_TAB +
        '" tab: ' +
        refreshErr
    );
  }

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

  const remainingQuota = MailApp.getRemainingDailyQuota();
  if (remainingQuota <= 0) {
    Logger.log(
      'Weekly fallback digest skipped: daily Gmail quota exhausted (remaining=' +
        remainingQuota +
        ').'
    );
    return {
      sent: false,
      reason: 'quota_exhausted',
      remainingQuota: remainingQuota,
      recipient: recipientEmail,
      total: collected.total,
      bounced: collected.bouncedCount,
      needsFallback: collected.needsFallbackCount,
    };
  }

  const circuitBreaker = evaluateBounceCircuitBreaker(ss, 0, null, { readOnly: true });
  const subject =
    'Playmaker Weekly Fallback Digest: ' +
    collected.total +
    ' leads (' +
    collected.bouncedCount +
    ' BOUNCED, ' +
    collected.needsFallbackCount +
    ' NEEDS_FALLBACK)';
  const body = formatWeeklyFallbackDigestBody(collected, circuitBreaker);

  try {
    GmailApp.sendEmail(recipientEmail, subject, body);
  } catch (err) {
    const errMsg = err && err.message ? err.message : String(err);
    Logger.log('Weekly fallback digest failed to send to ' + recipientEmail + ': ' + errMsg);
    return {
      sent: false,
      reason: 'send_error',
      error: errMsg,
      recipient: recipientEmail,
      total: collected.total,
      bounced: collected.bouncedCount,
      needsFallback: collected.needsFallbackCount,
    };
  }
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
 * Safely installs a replacement recurring trigger using create-before-delete:
 * 1. Snapshots all project triggers and rejects without deleting anything at >= MAX_PROJECT_TRIGGERS.
 * 2. Snapshots existing triggers matching matchingHandlers.
 * 3. Creates the replacement trigger inside try/catch; preserves existing triggers on error.
 * 4. Deletes only the snapshotted old triggers after .create() succeeds.
 */
function replaceRecurringTrigger_(handlerName, matchingHandlers, createTriggerFn) {
  const existingTriggers = ScriptApp.getProjectTriggers() || [];
  if (existingTriggers.length >= MAX_PROJECT_TRIGGERS) {
    const quotaMsg =
      'Cannot install trigger for ' +
      handlerName +
      ': project already has ' +
      existingTriggers.length +
      '/' +
      MAX_PROJECT_TRIGGERS +
      ' triggers. Delete an unused trigger before retrying.';
    Logger.log(quotaMsg);
    showUiAlertIfAvailable('Trigger Quota Limit Reached', quotaMsg);
    return {
      installed: false,
      handler: handlerName,
      reason: 'trigger_quota_exceeded',
      existingTriggerCount: existingTriggers.length,
      maxProjectTriggers: MAX_PROJECT_TRIGGERS,
      removedExisting: 0,
    };
  }

  const triggersToDelete = [];
  for (let i = 0; i < existingTriggers.length; i++) {
    const trigger = existingTriggers[i];
    if (
      trigger &&
      typeof trigger.getHandlerFunction === 'function' &&
      matchingHandlers.indexOf(trigger.getHandlerFunction()) !== -1
    ) {
      triggersToDelete.push(trigger);
    }
  }

  try {
    createTriggerFn();
  } catch (err) {
    const errMsg = err && err.message ? err.message : String(err);
    Logger.log('Failed to install trigger for ' + handlerName + ': ' + errMsg);
    showUiAlertIfAvailable(
      'Trigger Installation Failed',
      'Could not install trigger for ' +
        handlerName +
        ': ' +
        errMsg +
        '\nExisting triggers were preserved.'
    );
    return {
      installed: false,
      handler: handlerName,
      reason: 'create_error',
      error: errMsg,
      removedExisting: 0,
    };
  }

  let removedExisting = 0;
  for (let i = 0; i < triggersToDelete.length; i++) {
    try {
      ScriptApp.deleteTrigger(triggersToDelete[i]);
      removedExisting++;
    } catch (deleteErr) {
      Logger.log(
        'Warning: failed to delete superseded trigger for ' +
          handlerName +
          ': ' +
          (deleteErr && deleteErr.message ? deleteErr.message : String(deleteErr))
      );
    }
  }

  return {
    installed: true,
    handler: handlerName,
    removedExisting: removedExisting,
  };
}

/**
 * Installs a deduplicated weekly time-driven trigger for sendWeeklyFallbackDigest(),
 * preserving daily monitor/pipeline triggers and all unrelated triggers.
 */
function installWeeklyFallbackDigestTrigger() {
  const result = replaceRecurringTrigger_(
    WEEKLY_FALLBACK_DIGEST_HANDLER,
    [WEEKLY_FALLBACK_DIGEST_HANDLER],
    () => {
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
    }
  );
  if (!result.installed) {
    return result;
  }

  Logger.log(
    'Installed weekly fallback digest trigger for ' +
      WEEKLY_FALLBACK_DIGEST_HANDLER +
      ' (removed ' +
      result.removedExisting +
      ' existing triggers).'
  );
  showUiAlertIfAvailable(
    'Weekly Fallback Digest Trigger Installed',
    'Scheduled ' +
      WEEKLY_FALLBACK_DIGEST_HANDLER +
      ' to run weekly on Mondays at 09:00 with all BOUNCED and NEEDS_FALLBACK leads.'
  );
  return result;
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
  const result = replaceRecurringTrigger_(
    DAILY_PIPELINE_HANDLER,
    DAILY_OUTREACH_TRIGGER_HANDLERS,
    () => {
      ScriptApp.newTrigger(DAILY_PIPELINE_HANDLER).timeBased().everyDays(1).atHour(9).create();
    }
  );
  if (!result.installed) {
    return result;
  }

  Logger.log(
    'Installed daily outreach pipeline trigger for ' +
      DAILY_PIPELINE_HANDLER +
      ' (removed ' +
      result.removedExisting +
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
  return result;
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
  const result = replaceRecurringTrigger_(
    DAILY_MONITOR_HANDLER,
    DAILY_OUTREACH_TRIGGER_HANDLERS,
    () => {
      ScriptApp.newTrigger(DAILY_MONITOR_HANDLER).timeBased().everyDays(1).atHour(8).create();
    }
  );
  if (!result.installed) {
    return result;
  }

  Logger.log(
    'Installed daily outreach monitor trigger for ' +
      DAILY_MONITOR_HANDLER +
      ' (removed ' +
      result.removedExisting +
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
  return result;
}

/**
 * Safely resets ONLY 'ERROR' rows in the active outreach tab back to 'READY',
 * preserving SENT, REPLIED, BOUNCED, FALLBACK_SENT, UNSUBSCRIBED, SKIP, PENDING_REVIEW,
 * NEEDS_FALLBACK, and all timestamps/notes.
 */
function resetErrorsToReady() {
  const ss = getTargetSpreadsheet();
  let sheet = ss.getActiveSheet();
  if (!sheet || ALL_OUTREACH_TABS.indexOf(sheet.getName()) === -1) {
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

  const tabName = sheet.getName();
  return withOutreachExclusiveMutationLock_(
    {
      runner: 'resetErrorsToReady',
      contextLabel: 'reset ERROR rows to READY',
      lockWaitMs: INGEST_LOCK_WAIT_MS,
      throwOnLocked: false,
      showAlert: true,
      lockedLogMessage:
        'resetErrorsToReady skipped: OUTREACH_SEND_LEASE is currently held by an active send run.',
      lockedAlertTitle: 'Reseteo omitido — Envío activo',
      lockedAlertBody:
        'Hay un envío de outreach activo en este momento. Espera a que termine antes de resetear filas ERROR a READY en ' +
        tabName +
        '.',
      lockedResult: {
        reset: 0,
        cancelled: false,
        locked: true,
        skipped: true,
        stoppedReason: 'locked',
      },
    },
    () => {
      const lockedSheet = ss.getSheetByName(tabName) || sheet;
      let resetCount = 0;
      const lastRow = lockedSheet.getLastRow();
      if (lastRow > 1) {
        const statusRange = lockedSheet.getRange(2, 1, lastRow - 1, 1);
        const statusValues = statusRange.getValues();
        const errorRuns = [];
        let currentRun = null;
        for (let i = 0; i < statusValues.length; i++) {
          const current = String(statusValues[i][0] || '')
            .trim()
            .toUpperCase();
          if (current === 'ERROR') {
            const rowIndex = i + 2;
            resetCount++;
            if (currentRun && currentRun.start + currentRun.length === rowIndex) {
              currentRun.length++;
            } else {
              currentRun = { start: rowIndex, length: 1 };
              errorRuns.push(currentRun);
            }
          } else {
            currentRun = null;
          }
        }
        if (resetCount > 0) {
          if (typeof lockedSheet.getRangeList === 'function') {
            const a1Ranges = errorRuns.map((run) =>
              run.length === 1
                ? 'A' + run.start
                : 'A' + run.start + ':A' + (run.start + run.length - 1)
            );
            lockedSheet.getRangeList(a1Ranges).setValue('READY');
          } else {
            for (let r = 0; r < errorRuns.length; r++) {
              const run = errorRuns[r];
              const readyValues = [];
              for (let k = 0; k < run.length; k++) {
                readyValues.push(['READY']);
              }
              lockedSheet.getRange(run.start, 1, run.length, 1).setValues(readyValues);
            }
          }
        }
      }

      Logger.log('resetErrorsToReady complete on ' + tabName + '. Reset: ' + resetCount);
      return { reset: resetCount, cancelled: false };
    }
  );
}

/**
 * Operator recovery helper: acquires OUTREACH_SEND_LEASE so no concurrent send run is active,
 * reconciles any pending sent ledger entries, and runs Gmail-verified recovery for stale
 * SENDING and FOLLOWUP_SENDING rows across outreach tabs. Never resets SENDING directly to READY.
 */
function recoverStaleSendingRows(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const showAlert = opts.showAlert !== false;
  const startTimeMs = Date.now();
  const lockedResult = {
    ledgerReconciled: 0,
    scanned: 0,
    resolvedSent: 0,
    resolvedError: 0,
    resolvedFollowUpStage2: 0,
    resolvedFollowUpRestored: 0,
    unverified: 0,
    errors: 0,
    stoppedReason: 'locked',
  };

  const outcome = withOutreachSendLease_(
    {
      runner: 'recoverStaleSendingRows',
      returnOutcome: true,
      lockedLogMessage:
        'recoverStaleSendingRows skipped: another outreach send run is currently active.',
      showAlert,
      lockedAlertTitle: 'Recuperación SENDING omitida',
      lockedAlertBody:
        'Hay otro envío de outreach activo en este momento. Espera a que termine antes de recuperar filas en SENDING.',
      lockedResult,
    },
    () => {
      const ss = getTargetSpreadsheet();
      const pipelineSnapshot = createOutreachPipelineSnapshot_(ss);
      const tabs =
        Array.isArray(opts.tabs) && opts.tabs.length > 0
          ? opts.tabs
          : [OUTREACH_TAB_EN, OUTREACH_TAB_ES, OUTREACH_TAB_PT];

      const ledgerSummary = withOutreachWriteLock_(
        OUTREACH_SEND_LOCK_WAIT_MS,
        'operator stale-SENDING ledger reconciliation',
        () =>
          reconcilePendingOutreachSentLedger_(ss, {
            startTimeMs,
            pipelineSnapshot,
          }),
        { flush: false }
      );

      const staleSummary = reconcileStaleOutreachClaims_(ss, {
        startTimeMs,
        pipelineSnapshot,
        hasSendLease: true,
        tabs,
      });

      const result = {
        ledgerReconciled: ledgerSummary.reconciled || 0,
        scanned: staleSummary.scanned || 0,
        resolvedSent: staleSummary.resolvedSent || 0,
        resolvedError: staleSummary.resolvedError || 0,
        resolvedFollowUpStage2: staleSummary.resolvedFollowUpStage2 || 0,
        resolvedFollowUpRestored: staleSummary.resolvedFollowUpRestored || 0,
        unverified: staleSummary.unverified || 0,
        errors: (ledgerSummary.errors || 0) + (staleSummary.errors || 0),
        stoppedReason: 'completed',
      };

      Logger.log(
        'recoverStaleSendingRows complete: ledger=' +
          result.ledgerReconciled +
          ', sent=' +
          result.resolvedSent +
          ', error=' +
          result.resolvedError +
          ', followupStage2=' +
          result.resolvedFollowUpStage2 +
          ', followupRestored=' +
          result.resolvedFollowUpRestored +
          ', unverified=' +
          result.unverified
      );

      const alertTitle = showAlert ? 'Recuperación SENDING completada' : null;
      const alertBody = showAlert
        ? 'Entradas del ledger reconciliadas: ' +
          result.ledgerReconciled +
          '\nFilas SENDING promovidas a SENT (verificadas en Gmail): ' +
          result.resolvedSent +
          '\nFilas SENDING marcadas como ERROR (no encontradas en Gmail): ' +
          result.resolvedError +
          '\nSeguimientos finalizados a etapa 2: ' +
          result.resolvedFollowUpStage2 +
          '\nSeguimientos restaurados a etapa 1 (con backoff): ' +
          result.resolvedFollowUpRestored +
          '\nNo verificables / errores: ' +
          (result.unverified + result.errors)
        : null;

      return { result, alertTitle, alertBody };
    }
  );

  if (outcome && outcome.alertTitle && outcome.alertBody) {
    showUiAlertIfAvailable(outcome.alertTitle, outcome.alertBody);
  }
  return outcome ? outcome.result : lockedResult;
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
    const res = withOutreachExclusiveMutationLock_(
      {
        runner: 'setup_es',
        contextLabel: 'setup Spanish outreach tab',
        lockWaitMs: INGEST_LOCK_WAIT_MS,
        throwOnLocked: true,
        lockedLogMessage:
          'setup_es blocked: OUTREACH_SEND_LEASE is currently held by an active send run.',
        lockedErrorMessage:
          'Could not acquire OUTREACH_SEND_LEASE for setup Spanish outreach tab; an outreach send batch is active, retry shortly',
      },
      () => setupSheetTab(OUTREACH_TAB_ES, SPANISH_LEADS, { suppressAlert: true, skipFlush: true })
    );
    return ContentService.createTextOutput(
      JSON.stringify({ status: 'ok', action: 'setup_es', result: res })
    ).setMimeType(ContentService.MimeType.JSON);
  }

  if (action === 'setup_en') {
    const res = withOutreachExclusiveMutationLock_(
      {
        runner: 'setup_en',
        contextLabel: 'setup English outreach tab',
        lockWaitMs: INGEST_LOCK_WAIT_MS,
        throwOnLocked: true,
        lockedLogMessage:
          'setup_en blocked: OUTREACH_SEND_LEASE is currently held by an active send run.',
        lockedErrorMessage:
          'Could not acquire OUTREACH_SEND_LEASE for setup English outreach tab; an outreach send batch is active, retry shortly',
      },
      () => setupSheetTab(OUTREACH_TAB_EN, ENGLISH_LEADS, { suppressAlert: true, skipFlush: true })
    );
    return ContentService.createTextOutput(
      JSON.stringify({ status: 'ok', action: 'setup_en', result: res })
    ).setMimeType(ContentService.MimeType.JSON);
  }

  if (action === 'setup_pt') {
    const res = withOutreachExclusiveMutationLock_(
      {
        runner: 'setup_pt',
        contextLabel: 'setup Portuguese outreach tab',
        lockWaitMs: INGEST_LOCK_WAIT_MS,
        throwOnLocked: true,
        lockedLogMessage:
          'setup_pt blocked: OUTREACH_SEND_LEASE is currently held by an active send run.',
        lockedErrorMessage:
          'Could not acquire OUTREACH_SEND_LEASE for setup Portuguese outreach tab; an outreach send batch is active, retry shortly',
      },
      () =>
        setupSheetTab(OUTREACH_TAB_PT, PORTUGUESE_LEADS, { suppressAlert: true, skipFlush: true })
    );
    return ContentService.createTextOutput(
      JSON.stringify({ status: 'ok', action: 'setup_pt', result: res })
    ).setMimeType(ContentService.MimeType.JSON);
  }

  return ContentService.createTextOutput(
    JSON.stringify({ status: 'unknown_action', action: action })
  ).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Parses a boolean dryRun flag from a doPost JSON payload or query parameter.
 */
function parseDryRunFlag_(payload, e, defaultValue) {
  if (payload && typeof payload.dryRun === 'boolean') {
    return payload.dryRun;
  }
  if (payload && typeof payload.dryRun === 'string') {
    return payload.dryRun.trim().toLowerCase() === 'true';
  }
  if (e && e.parameter && e.parameter.dryRun !== undefined) {
    return String(e.parameter.dryRun).trim().toLowerCase() === 'true';
  }
  return Boolean(defaultValue);
}

/**
 * Produces a compact count-only summary of a collectFallbackLeads / refreshFallbackQueueTab_ result.
 */
function summarizeFallbackQueueResult_(collected, written) {
  const byTabCounts = {};
  if (collected && collected.byTab && typeof collected.byTab === 'object') {
    const tabKeys = Object.keys(collected.byTab);
    for (let i = 0; i < tabKeys.length; i++) {
      const k = tabKeys[i];
      byTabCounts[k] = Array.isArray(collected.byTab[k]) ? collected.byTab[k].length : 0;
    }
  }
  return {
    tabName: FALLBACK_QUEUE_TAB,
    written: Boolean(written),
    total: collected ? Number(collected.total || 0) : 0,
    bouncedCount: collected ? Number(collected.bouncedCount || 0) : 0,
    needsFallbackCount: collected ? Number(collected.needsFallbackCount || 0) : 0,
    byTab: byTabCounts,
  };
}

/**
 * Idempotently reconciles live Footy Feedback outreach sheets in deterministic order under
 * a single ScriptLock (or read-only with zero writes when dryRun is true):
 *   1. repairLegacySpanishOutreachSchema({ dryRun, suppressAlert: true, skipLock: true })
 *   2. setupSheetTab(OUTREACH_TAB_EN, ENGLISH_LEADS, { suppressAlert: true, dryRun, skipFlush: true })
 *   3. setupSheetTab(OUTREACH_TAB_ES, SPANISH_LEADS, { suppressAlert: true, dryRun, skipFlush: true })
 *   4. setupSheetTab(OUTREACH_TAB_PT, PORTUGUESE_LEADS, { suppressAlert: true, dryRun, skipFlush: true })
 *   5. cleanupDirtyProspectRows({ dryRun, skipLock: true })
 *   6. refreshFallbackQueueTab_(ss, { skipLock: true }) (or collectFallbackLeads(ss) on dryRun)
 *   7. refreshOutreachStatusTab_(ss, circuitBreaker, { skipLock: true, diagnostics }) (or buildOutreachStatusSheetRows_ on dryRun)
 *
 * @param {Object=} options { dryRun: boolean (default false) }
 */
function reconcileLiveOutreachSheets(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const dryRun = Boolean(opts.dryRun);

  const summarizeSetupStep = (raw) => ({
    tabName: raw.tabName,
    tabCreated: Boolean(raw.tabCreated),
    totalLeads: Number(raw.totalLeads || 0),
    added: Number(raw.added || 0),
    updated: Number(raw.updated || 0),
    preserved: Number(raw.preserved || 0),
  });

  const runSteps = () => {
    const stepOrder = [];

    stepOrder.push('spanishRepair');
    const spanishRaw = repairLegacySpanishOutreachSchema({
      dryRun: dryRun,
      suppressAlert: true,
      skipLock: true,
    });

    stepOrder.push('englishSetup');
    const englishRaw = setupSheetTab(OUTREACH_TAB_EN, ENGLISH_LEADS, {
      suppressAlert: true,
      dryRun: dryRun,
      skipFlush: true,
    });

    stepOrder.push('spanishSetup');
    const spanishSetupRaw = setupSheetTab(OUTREACH_TAB_ES, SPANISH_LEADS, {
      suppressAlert: true,
      dryRun: dryRun,
      skipFlush: true,
    });

    stepOrder.push('portugueseSetup');
    const portugueseRaw = setupSheetTab(OUTREACH_TAB_PT, PORTUGUESE_LEADS, {
      suppressAlert: true,
      dryRun: dryRun,
      skipFlush: true,
    });

    stepOrder.push('dirtyProspectCleanup');
    const cleanupRaw = cleanupDirtyProspectRows({
      dryRun: dryRun,
      skipLock: true,
    });

    stepOrder.push('fallbackQueueRefresh');
    const ss = getTargetSpreadsheet();
    const fallbackRaw = dryRun
      ? collectFallbackLeads(ss)
      : refreshFallbackQueueTab_(ss, { skipLock: true });

    const steps = {
      spanishRepair: {
        tabName: spanishRaw.tabName,
        found: Boolean(spanishRaw.found),
        headerMigrated: Boolean(spanishRaw.headerMigrated),
        shiftedRows: Array.isArray(spanishRaw.shiftedRows) ? spanishRaw.shiftedRows.length : 0,
        untouchedRows: Array.isArray(spanishRaw.untouchedRows)
          ? spanishRaw.untouchedRows.length
          : 0,
        reconciledDuplicates: Array.isArray(spanishRaw.reconciledDuplicates)
          ? spanishRaw.reconciledDuplicates.length
          : 0,
        totalMutations: Number(spanishRaw.totalMutations || 0),
      },
      englishSetup: summarizeSetupStep(englishRaw),
      spanishSetup: summarizeSetupStep(spanishSetupRaw),
      portugueseSetup: summarizeSetupStep(portugueseRaw),
      dirtyProspectCleanup: {
        scannedRows: Number(cleanupRaw.scannedRows || 0),
        protectedSkipped: Number(cleanupRaw.protectedSkipped || 0),
        repaired: Array.isArray(cleanupRaw.repaired) ? cleanupRaw.repaired.length : 0,
        reclassified: Array.isArray(cleanupRaw.reclassified) ? cleanupRaw.reclassified.length : 0,
        removed: Array.isArray(cleanupRaw.removed) ? cleanupRaw.removed.length : 0,
        unchanged: Number(cleanupRaw.unchanged || 0),
      },
      fallbackQueueRefresh: summarizeFallbackQueueResult_(fallbackRaw, !dryRun),
    };

    const circuitBreaker = evaluateBounceCircuitBreaker(ss, 0, null, { readOnly: true });
    const diagnostics = collectOutreachSendDiagnostics_();

    stepOrder.push('statusTabRefresh');
    let statusRefreshRaw;
    if (dryRun) {
      const previewRows = buildOutreachStatusSheetRows_(circuitBreaker, null, diagnostics);
      statusRefreshRaw = {
        written: false,
        sheetName: OUTREACH_STATUS_TAB,
        rowCount: previewRows.length,
      };
    } else {
      statusRefreshRaw = refreshOutreachStatusTab_(ss, circuitBreaker, {
        skipLock: true,
        diagnostics: diagnostics,
        contextLabel: 'reconcile live outreach sheets status refresh',
      });
    }
    const statusTabRefresh = {
      written: Boolean(statusRefreshRaw && statusRefreshRaw.written),
      sheetName: (statusRefreshRaw && statusRefreshRaw.sheetName) || OUTREACH_STATUS_TAB,
      rowCount: Number((statusRefreshRaw && statusRefreshRaw.rowCount) || 0),
    };
    if (!statusTabRefresh.written && statusRefreshRaw && statusRefreshRaw.reason) {
      statusTabRefresh.reason = statusRefreshRaw.reason;
    }
    steps.statusTabRefresh = statusTabRefresh;

    return {
      dryRun: dryRun,
      stepOrder: stepOrder,
      steps: steps,
      circuitBreaker: circuitBreaker,
      diagnostics: diagnostics,
    };
  };

  if (dryRun) {
    return runSteps();
  }
  return withOutreachExclusiveMutationLock_(
    {
      runner: 'reconcileLiveOutreachSheets',
      contextLabel: 'reconcile live outreach sheets',
      lockWaitMs: INGEST_LOCK_WAIT_MS,
      throwOnLocked: true,
      lockedLogMessage:
        'reconcileLiveOutreachSheets blocked: OUTREACH_SEND_LEASE is currently held by an active send run.',
      lockedErrorMessage:
        'Could not acquire OUTREACH_SEND_LEASE for reconcile live outreach sheets; an outreach send batch is active, retry shortly',
    },
    runSteps
  );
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
      const startTimeMs = Date.now();
      const domain =
        payload.domain !== undefined ? payload.domain : e && e.parameter && e.parameter.domain;
      const rawLang =
        payload.language !== undefined && String(payload.language).trim() !== ''
          ? payload.language
          : payload.locale !== undefined && String(payload.locale).trim() !== ''
            ? payload.locale
            : e &&
                e.parameter &&
                e.parameter.language !== undefined &&
                String(e.parameter.language).trim() !== ''
              ? e.parameter.language
              : e &&
                  e.parameter &&
                  e.parameter.locale !== undefined &&
                  String(e.parameter.locale).trim() !== ''
                ? e.parameter.locale
                : undefined;
      const langOrIsSpanish =
        rawLang !== undefined
          ? resolveOutreachLanguage_(rawLang)
          : payload.isSpanish !== undefined
            ? payload.isSpanish
            : e && e.parameter && e.parameter.isSpanish !== 'false';
      const res = prospectAndAddDomain(domain, langOrIsSpanish, startTimeMs);
      if (res && res.timedOut) {
        return ContentService.createTextOutput(
          JSON.stringify({
            status: 'timeout',
            action: 'prospect_domain',
            timedOut: true,
            reason: res.reason || 'time_limit',
            result: res,
          })
        ).setMimeType(ContentService.MimeType.JSON);
      }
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

    if (action === 'cleanup_dirty_prospects') {
      const dryRun = payload.dryRun !== false;
      const res = cleanupDirtyProspectRows({
        dryRun: dryRun,
        tabNames: Array.isArray(payload.tabNames) ? payload.tabNames : undefined,
      });
      return ContentService.createTextOutput(
        JSON.stringify({
          status: 'ok',
          action: 'cleanup_dirty_prospects',
          result: res,
        })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    if (
      action === 'repair_legacy_spanish_outreach_schema' ||
      action === 'repairLegacySpanishOutreachSchema'
    ) {
      let dryRun = false;
      if (typeof payload.dryRun === 'boolean') {
        dryRun = payload.dryRun;
      } else if (typeof payload.dryRun === 'string') {
        dryRun = payload.dryRun.trim().toLowerCase() === 'true';
      } else if (e && e.parameter && e.parameter.dryRun !== undefined) {
        dryRun = String(e.parameter.dryRun).trim().toLowerCase() === 'true';
      }
      const res = repairLegacySpanishOutreachSchema({
        dryRun: dryRun,
        tabName:
          payload.tabName !== undefined ? payload.tabName : e && e.parameter && e.parameter.tabName,
        suppressAlert: true,
        throwOnLocked: true,
      });
      return ContentService.createTextOutput(
        JSON.stringify({
          status: 'ok',
          action: action,
          result: res,
        })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'reconcile_live_outreach_sheets') {
      const dryRun = parseDryRunFlag_(payload, e, false);
      const res = reconcileLiveOutreachSheets({ dryRun: dryRun });
      return ContentService.createTextOutput(
        JSON.stringify({
          status: 'ok',
          action: 'reconcile_live_outreach_sheets',
          dryRun: res.dryRun,
          stepOrder: res.stepOrder,
          steps: res.steps,
          circuitBreaker: res.circuitBreaker,
          diagnostics: res.diagnostics,
          result: res.steps,
        })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'refresh_fallback_queue') {
      const dryRun = parseDryRunFlag_(payload, e, false);
      const ss = getTargetSpreadsheet();
      const collected = dryRun ? collectFallbackLeads(ss) : refreshFallbackQueueTab_(ss);
      const summary = summarizeFallbackQueueResult_(collected, !dryRun);
      return ContentService.createTextOutput(
        JSON.stringify({
          status: 'ok',
          action: 'refresh_fallback_queue',
          dryRun: dryRun,
          result: summary,
        })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'bounce_circuit_breaker_status') {
      const circuitBreaker = evaluateBounceCircuitBreaker(getTargetSpreadsheet(), 0, null, {
        readOnly: true,
      });
      const leaseRead = readOutreachSendLeaseUnlocked_();
      const sendLeaseActive = Boolean(
        leaseRead.ok && leaseRead.lease && leaseRead.lease.expiresAtMs > Date.now()
      );
      return ContentService.createTextOutput(
        JSON.stringify({
          status: 'ok',
          action: 'bounce_circuit_breaker_status',
          sendLeaseActive: sendLeaseActive,
          circuitBreaker: circuitBreaker,
          result: circuitBreaker,
        })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'clear_bounce_circuit_breaker') {
      const targetTab = payload && payload.tab ? String(payload.tab).trim() : '';
      const targetLang = payload && payload.lang ? String(payload.lang).trim() : '';
      const res = clearBounceCircuitBreakerCooldown({
        showAlert: false,
        throwOnLocked: true,
        tab: targetTab || undefined,
        lang: targetLang || undefined,
      });
      return ContentService.createTextOutput(
        JSON.stringify({
          status: res && res.cleared ? 'ok' : 'error',
          action: 'clear_bounce_circuit_breaker',
          result: res,
        })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === 'get_outreach_health') {
      const health = getOutreachHealthSnapshot_();
      return ContentService.createTextOutput(JSON.stringify(health)).setMimeType(
        ContentService.MimeType.JSON
      );
    }

    return dispatchGetAction(action);
  } catch (err) {
    if (err && (err.code === 'locked' || err.code === 'busy')) {
      return ContentService.createTextOutput(
        JSON.stringify({
          status: 'error',
          code: err.code,
          retryable: true,
          message: err.message,
        })
      ).setMimeType(ContentService.MimeType.JSON);
    }
    return ContentService.createTextOutput(
      JSON.stringify({ status: 'error', message: err.message })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * Multi-layer pre-send blocklist gate: checks primary email hygiene, recipient domain,
 * website/company domain, and consumer-freemail brand-domain bypasses (e.g. footygrid@outlook.com).
 * Returns a non-empty reason string if sending must be blocked, or '' if allowed.
 */
function getPreSendBlockReason_(recipientEmail, company, website) {
  const email = String(recipientEmail || '')
    .trim()
    .toLowerCase();
  if (!email) return 'empty_email';

  if (typeof STRICT_EMAIL_SYNTAX_REGEX !== 'undefined' && !STRICT_EMAIL_SYNTAX_REGEX.test(email)) {
    return 'invalid_email_syntax';
  }
  if (
    typeof KNOWN_HARD_BOUNCED_EMAILS !== 'undefined' &&
    KNOWN_HARD_BOUNCED_EMAILS.indexOf(email) !== -1
  ) {
    return 'blocked_hard_bounced_email';
  }

  const atIdx = email.lastIndexOf('@');
  const localPart = atIdx > 0 ? email.slice(0, atIdx) : '';
  const emailDomain = atIdx > 0 ? email.slice(atIdx + 1) : '';
  if (!emailDomain) return 'invalid_email_domain';

  if (
    typeof BLOCKED_PRIMARY_EMAIL_PREFIXES !== 'undefined' &&
    BLOCKED_PRIMARY_EMAIL_PREFIXES.indexOf(localPart) !== -1
  ) {
    return 'blocked_primary_email';
  }
  if (
    typeof KNOWN_PARKED_DOMAINS !== 'undefined' &&
    KNOWN_PARKED_DOMAINS.indexOf(emailDomain) !== -1
  ) {
    return 'blocked_parked_domain:' + emailDomain;
  }

  if (typeof isBlockedProspectDomain === 'function' && isBlockedProspectDomain(emailDomain)) {
    return 'blocked_recipient_domain:' + emailDomain;
  }

  const websiteHost = extractDomainForAttributionSlug_('', website);
  if (
    websiteHost &&
    typeof isBlockedProspectDomain === 'function' &&
    isBlockedProspectDomain(websiteHost)
  ) {
    return 'blocked_website_domain:' + websiteHost;
  }

  const isFreemail =
    typeof FREEMAIL_DOMAINS !== 'undefined' && FREEMAIL_DOMAINS.indexOf(emailDomain) !== -1;
  if (
    isFreemail &&
    typeof BLOCKED_COMPETITOR_AND_INSTITUTIONAL_DOMAINS !== 'undefined' &&
    typeof stripDomainTld_ === 'function'
  ) {
    const cleanLocal = localPart.replace(/[^a-z0-9]/g, '');
    const cleanCompany = String(company || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    for (let i = 0; i < BLOCKED_COMPETITOR_AND_INSTITUTIONAL_DOMAINS.length; i++) {
      const blockedBase = stripDomainTld_(BLOCKED_COMPETITOR_AND_INSTITUTIONAL_DOMAINS[i]).replace(
        /[^a-z0-9]/g,
        ''
      );
      if (blockedBase.length < 4) continue;
      if (
        (cleanLocal && cleanLocal === blockedBase) ||
        (cleanCompany && cleanCompany === blockedBase)
      ) {
        return 'blocked_freemail_competitor_brand:' + blockedBase;
      }
    }
  }

  return '';
}

/**
 * Collects read-only send-readiness diagnostics (auto-send/follow-up flags, MailApp daily quota,
 * and installed Apps Script project triggers). Degrades safely when MailApp, ScriptApp, or
 * PropertiesService are unavailable in headless or unit-test environments.
 */
function collectOutreachSendDiagnostics_() {
  const autoSendEnabled = getConfiguredBoolProperty(AUTO_SEND_ENABLED_PROPERTY, false);
  const followupEnabled = getConfiguredBoolProperty(FOLLOWUP_ENABLED_PROPERTY, false);

  let remainingDailyQuota = null;
  try {
    if (
      typeof MailApp !== 'undefined' &&
      MailApp &&
      typeof MailApp.getRemainingDailyQuota === 'function'
    ) {
      remainingDailyQuota = MailApp.getRemainingDailyQuota();
    }
  } catch (err) {
    remainingDailyQuota = null;
  }

  const triggerHandlers = [];
  try {
    if (
      typeof ScriptApp !== 'undefined' &&
      ScriptApp &&
      typeof ScriptApp.getProjectTriggers === 'function'
    ) {
      const triggers = ScriptApp.getProjectTriggers() || [];
      for (let i = 0; i < triggers.length; i++) {
        if (triggers[i] && typeof triggers[i].getHandlerFunction === 'function') {
          triggerHandlers.push(String(triggers[i].getHandlerFunction() || ''));
        }
      }
    }
  } catch (err) {}

  return {
    autoSendEnabled: autoSendEnabled,
    followupEnabled: followupEnabled,
    remainingDailyQuota: remainingDailyQuota,
    triggerHandlers: triggerHandlers,
    dailyPipelineTriggerInstalled: triggerHandlers.indexOf(DAILY_PIPELINE_HANDLER) !== -1,
    dailyMonitorTriggerInstalled: triggerHandlers.indexOf(DAILY_MONITOR_HANDLER) !== -1,
  };
}

/**
 * Returns an operational health snapshot for the Outreach Apps Script:
 * bounce circuit breaker state, MailApp remaining quota, per-tab status counts, and triggers.
 */
function getOutreachHealthSnapshot_() {
  const ss = getTargetSpreadsheet();
  const circuitBreaker = evaluateBounceCircuitBreaker(ss, 0, null, { readOnly: true });
  const diagnostics = collectOutreachSendDiagnostics_();

  const tabCounts = {};
  for (let i = 0; i < ALL_OUTREACH_TABS.length; i++) {
    const tabName = ALL_OUTREACH_TABS[i];
    const sh = ss ? ss.getSheetByName(tabName) : null;
    if (!sh) {
      tabCounts[tabName] = { exists: false };
      continue;
    }
    const lastRow = sh.getLastRow();
    const counts = {
      totalRows: Math.max(0, lastRow - 1),
      READY: 0,
      SENT: 0,
      BOUNCED: 0,
      SKIP: 0,
      REPLIED: 0,
      OTHER: 0,
    };
    if (lastRow > 1) {
      const statuses = sh.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let r = 0; r < statuses.length; r++) {
        const st = String(statuses[r][0] || '')
          .trim()
          .toUpperCase();
        if (!st) continue;
        if (Object.prototype.hasOwnProperty.call(counts, st)) {
          counts[st]++;
        } else {
          counts.OTHER++;
        }
      }
    }
    tabCounts[tabName] = counts;
  }

  return {
    status: 'ok',
    ok: true,
    action: 'get_outreach_health',
    timestamp: new Date().toISOString(),
    remainingDailyQuota: diagnostics.remainingDailyQuota,
    autoSendEnabled: diagnostics.autoSendEnabled,
    followupEnabled: diagnostics.followupEnabled,
    circuitBreaker: circuitBreaker,
    tabCounts: tabCounts,
    triggers: {
      count: diagnostics.triggerHandlers.length,
      handlers: diagnostics.triggerHandlers,
      dailyPipelineTriggerInstalled: diagnostics.dailyPipelineTriggerInstalled,
      dailyMonitorTriggerInstalled: diagnostics.dailyMonitorTriggerInstalled,
    },
  };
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
      .split(/[\s/?#]/)[0]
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

  return withOutreachWriteLock_(ATTRIBUTION_SYNC_LOCK_WAIT_MS, 'outreach attribution sync', () => {
    const ss = getTargetSpreadsheet();
    const tabs = [OUTREACH_TAB_EN, OUTREACH_TAB_ES, OUTREACH_TAB_PT];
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
        const dataRowCount = data.length - 1;
        if (dataRowCount > 0) {
          const updatedLandings = new Array(dataRowCount);
          const updatedVisits = new Array(dataRowCount);
          const updatedStarts = new Array(dataRowCount);
          const updatedDownloads = new Array(dataRowCount);
          const updatedLastReferral = new Array(dataRowCount);

          for (let r = 1; r < data.length; r++) {
            const row = data[r];
            const idx = r - 1;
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

            if (metrics) {
              updatedLandings[idx] = metrics.cookieless_landings;
              updatedVisits[idx] = metrics.consented_visits;
              updatedStarts[idx] = metrics.game_starts;
              updatedDownloads[idx] = metrics.press_kit_downloads;
              updatedLastReferral[idx] = sanitizeCellValue(metrics.last_referral_at);

              matchedSlugs[matchedSlug] = true;
              tabUpdated += 1;
              totalUpdatedRows += 1;
            } else {
              updatedLandings[idx] = row[colLandings - 1] !== undefined ? row[colLandings - 1] : '';
              updatedVisits[idx] = row[colVisits - 1] !== undefined ? row[colVisits - 1] : '';
              updatedStarts[idx] = row[colStarts - 1] !== undefined ? row[colStarts - 1] : '';
              updatedDownloads[idx] =
                row[colDownloads - 1] !== undefined ? row[colDownloads - 1] : '';
              updatedLastReferral[idx] =
                row[colLastReferral - 1] !== undefined ? row[colLastReferral - 1] : '';
            }
          }

          if (tabUpdated > 0) {
            const isContiguous =
              colVisits === colLandings + 1 &&
              colStarts === colLandings + 2 &&
              colDownloads === colLandings + 3 &&
              colLastReferral === colLandings + 4;
            if (isContiguous) {
              const block = new Array(dataRowCount);
              for (let i = 0; i < dataRowCount; i++) {
                block[i] = [
                  updatedLandings[i],
                  updatedVisits[i],
                  updatedStarts[i],
                  updatedDownloads[i],
                  updatedLastReferral[i],
                ];
              }
              sheet.getRange(2, colLandings, dataRowCount, 5).setValues(block);
            } else {
              sheet
                .getRange(2, colLandings, dataRowCount, 1)
                .setValues(updatedLandings.map((v) => [v]));
              sheet
                .getRange(2, colVisits, dataRowCount, 1)
                .setValues(updatedVisits.map((v) => [v]));
              sheet
                .getRange(2, colStarts, dataRowCount, 1)
                .setValues(updatedStarts.map((v) => [v]));
              sheet
                .getRange(2, colDownloads, dataRowCount, 1)
                .setValues(updatedDownloads.map((v) => [v]));
              sheet
                .getRange(2, colLastReferral, dataRowCount, 1)
                .setValues(updatedLastReferral.map((v) => [v]));
            }
          }
        }
      }

      tabSummary[tabName] = { exists: true, updatedRows: tabUpdated };
    }

    return {
      updatedRows: totalUpdatedRows,
      matchedPartners: Object.keys(matchedSlugs).length,
      receivedPartners: Object.keys(partnerMap).length,
      tabs: tabSummary,
    };
  });
}

function isCleanupOffTopicDomain_(domain) {
  const normalized = String(domain || '')
    .trim()
    .toLowerCase()
    .replace(/\.+$/, '');
  if (!normalized) return false;
  for (let i = 0; i < CLEANUP_OFF_TOPIC_DOMAINS.length; i++) {
    const blocked = CLEANUP_OFF_TOPIC_DOMAINS[i];
    if (normalized === blocked || normalized.endsWith('.' + blocked)) return true;
  }
  return false;
}

function findBlockedCleanupDomainMatch_(domain, brandDomain) {
  const candidates = [];
  if (domain) candidates.push(domain);
  if (brandDomain && brandDomain !== domain) candidates.push(brandDomain);
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (isCleanupOffTopicDomain_(candidate)) {
      return { domain: candidate, reason: 'off_topic_domain' };
    }
    if (isBlockedProspectDomain(candidate) || isKnownParkedOrRetiredDomain_(candidate)) {
      return { domain: candidate, reason: 'blocked_competitor_or_institution' };
    }
  }
  return null;
}

function fallbackUrlHasDedicatedContactOrSocial_(fallbackUrl, fallbackChannel) {
  const rawUrl = String(fallbackUrl || '').trim();
  const rawChannel = String(fallbackChannel || '').trim();
  if (/\((?:Twitter|LinkedIn|Instagram|YouTube|TikTok|Facebook)\s*:/i.test(rawUrl)) {
    return true;
  }
  if (/\b(?:Twitter|LinkedIn|Instagram|YouTube|TikTok)\b/i.test(rawChannel)) {
    return true;
  }
  const primaryUrl = rawUrl.split(/\s+\(/)[0].trim();
  return hasDedicatedContactFormUrl(primaryUrl);
}

function extractNonFreemailBrandDomain_(email, fallbackUrl) {
  const emailDomain = extractEmailDomain_(email);
  if (emailDomain && !isFreemailDomain_(emailDomain)) {
    return emailDomain;
  }
  const primaryFallback = String(fallbackUrl || '')
    .split(/\s+\(/)[0]
    .trim();
  const fallbackDomain = extractDomainForAttributionSlug_('', primaryFallback);
  if (
    fallbackDomain &&
    !isFreemailDomain_(fallbackDomain) &&
    !isSharedFallbackPlatformDomain_(fallbackDomain)
  ) {
    return fallbackDomain;
  }
  return '';
}

function companyNeedsHygieneRepair_(company, domain, subject) {
  const rawCompany = String(company || '');
  const rawSubject = String(subject || '');
  if (/[\r\n\t]/.test(rawCompany) || /[\r\n\t]/.test(rawSubject)) return true;
  if (rawCompany.length > MAX_COMPANY_NAME_LENGTH) return true;
  if (/[—–|•]/.test(rawCompany)) return true;
  const trimmed = rawCompany.trim();
  if (!trimmed) return true;
  if (isFreemailBrandLabel_(trimmed)) return true;
  if (looksLikeMarketingTagline_(trimmed)) return true;
  const sanitized = sanitizeProspectCompanyName(rawCompany, domain);
  return sanitized !== trimmed;
}

/**
 * Dry-runnable maintenance action that audits and remediates dirty prospect rows across
 * Outreach - English and Outreach - Spanish without touching protected sent history
 * or in-flight rows (SENT, REPLIED, BOUNCED, UNSUBSCRIBED, FALLBACK_SENT, SENDING).
 *
 * @param {Object=} options { dryRun: boolean (default true), tabNames: string[] }
 */
function cleanupDirtyProspectRows(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const dryRun = opts.dryRun !== false;
  const skipLock = opts.skipLock === true;
  const tabNames =
    Array.isArray(opts.tabNames) && opts.tabNames.length > 0
      ? opts.tabNames
      : [OUTREACH_TAB_EN, OUTREACH_TAB_ES, OUTREACH_TAB_PT];

  const execute = () => {
    const ss = getTargetSpreadsheet();
    const report = {
      dryRun: dryRun,
      scannedRows: 0,
      protectedSkipped: 0,
      unchanged: 0,
      repaired: [],
      reclassified: [],
      removed: [],
      tabs: {},
    };

    for (let t = 0; t < tabNames.length; t++) {
      const tabName = tabNames[t];
      const sheet = ss.getSheetByName(tabName);
      if (!sheet || sheet.getLastRow() < 2) {
        report.tabs[tabName] = { exists: Boolean(sheet), scanned: 0 };
        continue;
      }

      const tabLang = getOutreachLanguageForTab_(tabName);
      const curatedLeads =
        tabLang === 'es' ? SPANISH_LEADS : tabLang === 'pt' ? PORTUGUESE_LEADS : ENGLISH_LEADS;
      const curatedCompanySet = new Set();
      for (let c = 0; c < curatedLeads.length; c++) {
        const curatedName = String((curatedLeads[c] && curatedLeads[c].company) || '').trim();
        if (curatedName) curatedCompanySet.add(curatedName);
      }
      const headerToCol = readSheetHeaderIndexMap_(sheet);
      const colStatus = headerToCol['status'] || 1;
      const colCompany = headerToCol['company / entity'] || 2;
      const colCategory = headerToCol['category'] || 3;
      const colEmail = headerToCol['recipient email'] || 4;
      const colFallbackChannel = headerToCol['fallback channel'] || 5;
      const colFallbackUrl = headerToCol['fallback url / handle'] || 6;
      const colSubject = headerToCol['subject'] || 7;
      const colBody = headerToCol['email body'] || 8;
      const colNotes = headerToCol['notes / log'] || 10;

      const lastRow = sheet.getLastRow();
      const lastCol = Math.max(getSheetLastColumnSafe_(sheet), HEADERS.length);
      const rows = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
      const pendingCellUpdates = [];
      const rowsToDelete = [];
      let tabScanned = 0;

      for (let i = 0; i < rows.length; i++) {
        const rowIndex = i + 2;
        const row = rows[i];
        const status = String(row[colStatus - 1] || '')
          .trim()
          .toUpperCase();
        const company = String(row[colCompany - 1] || '');
        const categoryLabel = String(row[colCategory - 1] || '');
        const email = String(row[colEmail - 1] || '').trim();
        const fallbackChannel = String(row[colFallbackChannel - 1] || '').trim();
        const fallbackUrl = String(row[colFallbackUrl - 1] || '').trim();
        const subject = String(row[colSubject - 1] || '');
        const body = String(row[colBody - 1] || '');
        const notes = String(row[colNotes - 1] || '');

        if (!status && !company && !email && !fallbackUrl) continue;
        tabScanned++;
        report.scannedRows++;

        if (PROTECTED_CLEANUP_STATUSES.indexOf(status) !== -1 || status === 'SKIP') {
          report.protectedSkipped++;
          continue;
        }

        const domain = extractDomainForAttributionSlug_(email, fallbackUrl);
        const brandDomain = extractNonFreemailBrandDomain_(email, fallbackUrl);
        const blockedMatch = findBlockedCleanupDomainMatch_(domain, brandDomain);
        if (blockedMatch) {
          report.removed.push({
            tab: tabName,
            rowIndex: rowIndex,
            status: status,
            domain: blockedMatch.domain,
            company: company.replace(/\s+/g, ' ').trim(),
            reason: blockedMatch.reason,
          });
          rowsToDelete.push(rowIndex);
          continue;
        }

        if (!email && status === 'NEEDS_FALLBACK') {
          const hasContact = fallbackUrlHasDedicatedContactOrSocial_(fallbackUrl, fallbackChannel);
          if (!hasContact) {
            report.removed.push({
              tab: tabName,
              rowIndex: rowIndex,
              status: status,
              domain: domain,
              company: company.replace(/\s+/g, ' ').trim(),
              reason: 'no_email_bare_homepage',
            });
            rowsToDelete.push(rowIndex);
            continue;
          }

          const cleanCompany = sanitizeProspectCompanyName(company, brandDomain);
          const category = resolveCategoryFromKey(
            '',
            brandDomain || domain,
            cleanCompany || categoryLabel,
            tabLang
          );
          const pitch = buildDynamicOutreachPitch({
            company: cleanCompany,
            domain: brandDomain || domain || cleanCompany,
            categoryKey: category.key,
            language: tabLang,
          });
          const updatedNotes = notes
            ? notes + ' | Reclassified to PENDING_REVIEW (hygiene cleanup)'
            : 'Reclassified to PENDING_REVIEW (hygiene cleanup)';

          report.reclassified.push({
            tab: tabName,
            rowIndex: rowIndex,
            domain: domain,
            oldStatus: status,
            newStatus: 'PENDING_REVIEW',
            oldCompany: company,
            newCompany: cleanCompany,
          });

          if (!dryRun) {
            pendingCellUpdates.push(
              { rowIndex: rowIndex, col: colStatus, value: 'PENDING_REVIEW' },
              { rowIndex: rowIndex, col: colCompany, value: sanitizeCellValue(cleanCompany) },
              { rowIndex: rowIndex, col: colCategory, value: sanitizeCellValue(category.label) },
              { rowIndex: rowIndex, col: colSubject, value: sanitizeCellValue(pitch.subject) },
              { rowIndex: rowIndex, col: colBody, value: sanitizeCellValue(pitch.body) },
              { rowIndex: rowIndex, col: colNotes, value: sanitizeCellValue(updatedNotes) }
            );
          }
          continue;
        }

        const isCuratedCleanCompany =
          curatedCompanySet.has(company.trim()) &&
          !/[\r\n\t]/.test(company) &&
          !/[\r\n\t]/.test(subject);

        if (!isCuratedCleanCompany && companyNeedsHygieneRepair_(company, brandDomain, subject)) {
          const cleanCompany = sanitizeProspectCompanyName(company, brandDomain);
          const category = resolveCategoryFromKey(
            '',
            brandDomain || domain,
            cleanCompany || categoryLabel,
            tabLang
          );
          const pitch = buildDynamicOutreachPitch({
            company: cleanCompany,
            domain: brandDomain || domain || cleanCompany,
            categoryKey: category.key,
            language: tabLang,
          });

          if (cleanCompany === 'Partner' && status !== 'PENDING_REVIEW') {
            const updatedNotes = notes
              ? notes + ' | Reclassified to PENDING_REVIEW (unusable brand name)'
              : 'Reclassified to PENDING_REVIEW (unusable brand name)';

            report.reclassified.push({
              tab: tabName,
              rowIndex: rowIndex,
              domain: domain,
              oldStatus: status,
              newStatus: 'PENDING_REVIEW',
              oldCompany: company,
              newCompany: cleanCompany,
            });

            if (!dryRun) {
              pendingCellUpdates.push(
                { rowIndex: rowIndex, col: colStatus, value: 'PENDING_REVIEW' },
                { rowIndex: rowIndex, col: colCompany, value: sanitizeCellValue(cleanCompany) },
                { rowIndex: rowIndex, col: colCategory, value: sanitizeCellValue(category.label) },
                { rowIndex: rowIndex, col: colSubject, value: sanitizeCellValue(pitch.subject) },
                { rowIndex: rowIndex, col: colBody, value: sanitizeCellValue(pitch.body) },
                { rowIndex: rowIndex, col: colNotes, value: sanitizeCellValue(updatedNotes) }
              );
            }
            continue;
          }

          const updatedNotes = notes
            ? notes + ' | Repaired brand name & pitch (hygiene cleanup)'
            : 'Repaired brand name & pitch (hygiene cleanup)';

          report.repaired.push({
            tab: tabName,
            rowIndex: rowIndex,
            status: status,
            domain: brandDomain || domain,
            oldCompany: company,
            newCompany: cleanCompany,
            newSubject: pitch.subject,
          });

          if (!dryRun) {
            pendingCellUpdates.push(
              { rowIndex: rowIndex, col: colCompany, value: sanitizeCellValue(cleanCompany) },
              { rowIndex: rowIndex, col: colCategory, value: sanitizeCellValue(category.label) },
              { rowIndex: rowIndex, col: colSubject, value: sanitizeCellValue(pitch.subject) },
              { rowIndex: rowIndex, col: colBody, value: sanitizeCellValue(pitch.body) },
              { rowIndex: rowIndex, col: colNotes, value: sanitizeCellValue(updatedNotes) }
            );
          }
          continue;
        }

        const hasStaleHubCopy = hasStaleOutreachHubCopy_(subject, body);
        const hasLegacyUtm = hasLegacyOutreachUtmMedium_(body);

        if (
          (status === 'READY' && hasStaleHubCopy) ||
          (status === 'PENDING_REVIEW' && hasStaleHubCopy && hasLegacyUtm)
        ) {
          const cleanCompany = company.trim();
          const category = resolveCategoryFromKey(
            '',
            brandDomain || domain,
            cleanCompany || categoryLabel,
            tabLang
          );
          const pitch = buildDynamicOutreachPitch({
            company: cleanCompany,
            domain: brandDomain || domain || cleanCompany,
            categoryKey: category.key,
            language: tabLang,
          });
          const noteSuffix = hasLegacyUtm
            ? 'Refreshed stale hub copy & standardized utm_medium to ' +
              OUTREACH_UTM_MEDIUM +
              ' (hygiene cleanup)'
            : 'Refreshed stale hub copy (hygiene cleanup)';
          const updatedNotes = notes ? notes + ' | ' + noteSuffix : noteSuffix;

          report.repaired.push({
            tab: tabName,
            rowIndex: rowIndex,
            status: status,
            domain: brandDomain || domain,
            oldCompany: company,
            newCompany: cleanCompany,
            newSubject: pitch.subject,
            reason: 'stale_hub_copy',
          });

          if (!dryRun) {
            pendingCellUpdates.push(
              { rowIndex: rowIndex, col: colSubject, value: sanitizeCellValue(pitch.subject) },
              { rowIndex: rowIndex, col: colBody, value: sanitizeCellValue(pitch.body) },
              { rowIndex: rowIndex, col: colNotes, value: sanitizeCellValue(updatedNotes) }
            );
          }
          continue;
        }

        if ((status === 'READY' || status === 'PENDING_REVIEW') && hasLegacyUtm) {
          const updatedBody = rewriteLegacyOutreachUtmMedium_(body);
          if (updatedBody !== body) {
            const noteSuffix =
              'Standardized utm_medium to ' + OUTREACH_UTM_MEDIUM + ' (hygiene cleanup)';
            const updatedNotes = notes ? notes + ' | ' + noteSuffix : noteSuffix;

            report.repaired.push({
              tab: tabName,
              rowIndex: rowIndex,
              status: status,
              domain: brandDomain || domain,
              oldCompany: company,
              newCompany: company.trim(),
              newSubject: subject,
              reason: 'legacy_utm_medium',
            });

            if (!dryRun) {
              pendingCellUpdates.push(
                { rowIndex: rowIndex, col: colBody, value: sanitizeCellValue(updatedBody) },
                { rowIndex: rowIndex, col: colNotes, value: sanitizeCellValue(updatedNotes) }
              );
            }
            continue;
          }
        }

        report.unchanged++;
      }

      if (!dryRun && pendingCellUpdates.length > 0) {
        writeSparseCellUpdatesBatched_(sheet, pendingCellUpdates);
      }

      if (!dryRun && rowsToDelete.length > 0) {
        deleteSheetRowsBatched_(sheet, rowsToDelete);
      }

      report.tabs[tabName] = { exists: true, scanned: tabScanned };
    }

    if (!dryRun) {
      safeSpreadsheetFlush();
    }
    return report;
  };

  if (dryRun || skipLock) {
    return execute();
  }

  return withOutreachExclusiveMutationLock_(
    {
      runner: 'cleanupDirtyProspectRows',
      contextLabel: 'prospect cleanup',
      lockWaitMs: INGEST_LOCK_WAIT_MS,
      throwOnLocked: true,
      flush: false,
      lockedLogMessage:
        'cleanupDirtyProspectRows blocked: OUTREACH_SEND_LEASE is currently held by an active send run.',
      lockedErrorMessage:
        'Could not acquire OUTREACH_SEND_LEASE for prospect cleanup; an outreach send batch is active, retry shortly',
    },
    execute
  );
}

/**
 * Menu wrapper that runs cleanupDirtyProspectRows in dry-run mode and displays a summary.
 */
function runDryRunDirtyProspectCleanup() {
  const report = cleanupDirtyProspectRows({ dryRun: true });
  const msg =
    'Dry-Run Prospect Hygiene Audit\n\n' +
    'Scanned rows: ' +
    report.scannedRows +
    '\nProtected sent history skipped: ' +
    report.protectedSkipped +
    '\nRepaired (dirty brand/subject): ' +
    report.repaired.length +
    '\nReclassified (NEEDS_FALLBACK -> PENDING_REVIEW): ' +
    report.reclassified.length +
    '\nTo remove (competitors / off-topic / bare no-email): ' +
    report.removed.length +
    '\nUnchanged: ' +
    report.unchanged;
  Logger.log(msg);
  showUiAlertIfAvailable('🧹 Prospect Hygiene Dry-Run', msg);
  return report;
}
