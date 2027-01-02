/**
 * Google Apps Script Web App for FootyArcade / Playmaker
 *
 * Instructions:
 * 1. Open your Google Sheet (https://docs.google.com/spreadsheets/d/1ZNJ57i7kVUYrdW4q4S3lRe4NqYUM7-lL4RQtSzX0_8Q).
 * 2. Click "Extensions" -> "Apps Script".
 * 3. Replace all code in the Apps Script editor with this file's code and click "Save".
 * 4. IMPORTANT - AUTHORIZATION (One-Time Step):
 *    - In the toolbar at the top, select the function "authorizeScript" from the dropdown.
 *    - Click "Run" (▶).
 *    - A popup will appear: "Authorization Required" (נדרשת הרשאה).
 *    - Click "Review Permissions" -> Select your Google Account -> Click "Advanced" (מתקדם) -> Click "Go to (unsafe)" -> Click "Allow" (אישור).
 *    - This grants the required 'external_request' permission for UrlFetchApp.
 * 5. (Required) Go to Project Settings (⚙️) -> Script Properties -> Add "GEMINI_API_KEY" with your Gemini key and "ADMIN_API_TOKEN" with a strong random secret for cron/admin routes.
 * 6. Click "Deploy" -> "Manage deployments" -> edit (pencil icon) -> select "New version" -> "Deploy".
 *    Make sure "Execute as" is "Me" and "Who has access" is "Anyone".
 * 7. (ONE-TIME REPAIR FOR TASK #17):
 *    - Select function "repairFeedbackSheet" from the Apps Script editor toolbar and click "Run" (▶).
 *    - This function is intentionally editor-only and is not exposed via HTTP doGet.
 *    - This will auto-migrate headers and unshift any previously corrupted feedback rows!
 * 8. (ONE-TIME SYNTHETIC CI TELEMETRY CLEANUP):
 *    - First select "cleanupSyntheticTestSheetRows" from the Apps Script editor toolbar and click "Run" (▶)
 *      to inspect exact dry-run match counts without modifying any sheet.
 *    - After reviewing the logged counts, select "cleanupSyntheticTestSheetRowsApply" and click "Run" (▶)
 *      to delete historical synthetic oc_err* rows, CI error bursts from Events, and localhost rows from Open_Challenges.
 *    - Both functions are intentionally editor-only and are never exposed via HTTP doGet or doPost.
 * 9. (ONE-TIME EVENTS DUPLICATE COLUMN CLEANUP & CHART REPAIR — TAKE A FULL SPREADSHEET BACKUP FIRST):
 *    - Take a full backup copy of the Footy Feedback spreadsheet (File -> Make a copy) before running apply modes.
 *    - Select "deduplicateEventsSheetColumns" (dry-run) to inspect duplicate column letters, mergeable cells,
 *      conflict counts, and estimated cells reclaimed without mutating the sheet; then run
 *      "deduplicateEventsSheetColumnsApply" to merge and remove duplicate columns right-to-left.
 *    - Select "repairAnalyticsCharts" (dry-run) to inspect [Chart1] missing game modes and [Chart2] missing
 *      7-Day Moving Average formulas / date gaps; then run "repairAnalyticsChartsApply" to apply formula repairs.
 *    - All four maintenance functions are intentionally editor-only and are never exposed via HTTP doGet or doPost.
 */

/**
 * Run this function once from the Apps Script editor toolbar to grant UrlFetchApp permissions!
 */
function authorizeScript() {
  const testUrl = 'https://httpbin.org/get';
  const res = UrlFetchApp.fetch(testUrl);
  Logger.log('UrlFetchApp authorized successfully! Response code: ' + res.getResponseCode());
}

const SUPPORTED_LOCALES_ = ['en', 'es', 'pt'];

function normalizeSupportedLocale_(rawLocale) {
  const code = String(rawLocale || '')
    .trim()
    .toLowerCase()
    .slice(0, 2);
  return SUPPORTED_LOCALES_.indexOf(code) !== -1 ? code : 'en';
}

const CACHE_MAX_BYTES = 95 * 1024; // Safety margin below Apps Script CacheService 100 KB per-key limit
const SHARDED_CACHE_INDEX_THRESHOLD_BYTES = Math.floor(CACHE_MAX_BYTES * 0.7); // Shard index maps above 70% of CACHE_MAX_BYTES
const SHARDED_CACHE_INDEX_MAX_BUCKETS = 32;
const SHARDED_CACHE_INDEX_UPDATE_LOCK_TIMEOUT_MS = 2000;
let shardedCacheIndexVersionSeq_ = 0;
const CACHE_PUT_ALL_MAX_KEYS = 50; // Bounded batch size per CacheService.putAll RPC
const CACHE_PUT_ALL_MAX_BATCH_BYTES = 512 * 1024; // Bounded total serialized bytes per CacheService.putAll RPC
const CACHE_REMOVE_ALL_MAX_KEYS = 100; // Bounded batch size per CacheService.removeAll RPC
const OVERRIDES_CACHE_TTL_SECONDS = 600; // 10 minutes
const OVERRIDES_APPLIED_GRACE_MS = 48 * 60 * 60 * 1000; // 48 hours post-bake deploy grace window
const APPROVED_REVIEWS_CACHE_TTL_SECONDS = 300; // 5 minutes
const SHEET_HEADERS_CACHE_TTL_SECONDS = 21600; // 6 hours (Apps Script CacheService maximum)
const OVERRIDES_CACHE_KEY_ALL = 'overrides_v1_all';
const OVERRIDES_CACHE_KEY_GAME_PREFIX = 'overrides_v1_game_';
const APPROVED_REVIEWS_CACHE_KEY = 'approved_reviews_v1';
const APPROVED_OVERRIDES_CACHE_KEY = 'approved_overrides_v1';
const SHEET_HEADERS_CACHE_KEY_EVENTS = 'sheet_headers_v17_events';
const SHEET_MAINTENANCE_WRITE_FREEZE_CACHE_KEY_SUFFIX = '_maintenance_write_freeze_v1';
const SHEET_MAINTENANCE_WRITE_FREEZE_TTL_SECONDS = 360; // 6-minute bounded safety TTL
const SHEET_MAINTENANCE_WRITE_FREEZE_DRAIN_MS = 1000; // Brief drain pause so in-flight lock-free v4 appends finish
const EVENTS_MAINTENANCE_WRITE_FREEZE_CACHE_KEY = 'events_maintenance_write_freeze_v1';
const EVENTS_MAINTENANCE_WRITE_FREEZE_TTL_SECONDS = SHEET_MAINTENANCE_WRITE_FREEZE_TTL_SECONDS; // Backwards-compatible alias
const SHEET_HEADERS_CACHE_KEY_FEEDBACK = 'sheet_headers_v1_feedback';
const SHEET_HEADERS_CACHE_KEY_VAR_REVIEWS = 'sheet_headers_v1_var_reviews';
const SHEET_SPREADSHEET_ID_CACHE_KEY = 'sheet_spreadsheet_id_v1';
const SHEET_SPREADSHEET_ID_PROP_KEY = 'SHEET_SPREADSHEET_ID';
const SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES = 'sheet_headers_v2_puzzle_overrides';
const SHEET_HEADERS_CACHE_KEY_OUTREACH_REFERRALS = 'sheet_headers_v2_outreach_referrals';
const SHEET_HEADERS_CACHE_KEY_PUZZLE_AUDITS = 'sheet_headers_v1_puzzle_audits';
const SHEET_HEADERS_CACHE_KEY_PUZZLE_REVIEW = 'sheet_headers_v1_puzzle_review';
const SHEET_HEADERS_CACHE_KEY_OPEN_CHALLENGES = 'sheet_headers_v1_open_challenges';
const SHEET_HEADERS_CACHE_KEY_OPEN_CHALLENGE_ENTRIES = 'sheet_headers_v1_open_challenge_entries';
const SHEET_HEADERS_CACHE_KEY_DAILY_LEADERBOARD = 'sheet_headers_v1_daily_leaderboard';
const SHEET_HEADERS_CACHE_KEY_ALLTIME_LEADERBOARD = 'sheet_headers_v1_alltime_leaderboard';
const SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUES = 'sheet_headers_v1_private_leagues';
const SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS = 'sheet_headers_v1_private_league_members';
const PUZZLE_AUDITS_HEADERS = [
  'Timestamp',
  'Target Date',
  'Puzzle Number',
  'Status',
  'Games Audited',
  'Issues Detected',
  'Auto-Fixes Applied',
  'Execution Time (s)',
  'Details / Summary',
];
const PUZZLE_REVIEW_HEADERS = [
  'Timestamp',
  'Target Date',
  'Game ID',
  'Puzzle #',
  'Field / Player',
  'Current Value',
  'Suggested / Correct',
  'Reason / Note',
  'Status (Action)',
  'Applied Date',
];
const OVERRIDE_KEYS_CACHE_KEY = 'override_keys_v1';
const OVERRIDE_KEYS_CACHE_TTL_SECONDS = 300; // 5 minutes (short TTL to prevent stale dedup keys)
const OUTREACH_REFERRALS_SHEET_NAME = 'Outreach_Referrals';
const OUTREACH_ROLLUP_SHEET_NAME = 'Outreach_Attribution_Rollup';
const OUTREACH_ATTRIBUTION_CACHE_KEY = 'outreach_attribution_rollup_v1';
const OUTREACH_ATTRIBUTION_CACHE_TTL_SECONDS = 300; // 5 minutes
const OUTREACH_SCANNER_BURST_WINDOW_MS = 10 * 1000; // 10-second multi-content cross-link burst window
const OUTREACH_SCANNER_POST_SEND_WINDOW_MS = 300 * 1000; // 300-second (5-minute) post-send scanner proximity window
const OUTREACH_PROSPECT_TAB_NAMES = [
  'Outreach - English',
  'Outreach - Spanish',
  'Outreach - Portuguese',
];
const OUTREACH_UTM_MEDIUMS = {
  email: true,
  organic_social: true,
  organic_video: true,
  referral: true,
  social: true,
  outreach_email: true,
  outreach_social_dm: true,
  outreach_web_form: true,
  shorts: true,
  reels: true,
  comment_reply: true,
};
const GENERIC_OUTREACH_UTM_MEDIUMS = {
  email: true,
  organic_social: true,
  organic_video: true,
  referral: true,
};
const OUTREACH_SCOPED_CAMPAIGN_RE = /^(?:partner_outreach_[a-z0-9_]+|[a-z0-9_]+_(?:daily|reply))$/;
const OUTREACH_VISITOR_ATTRIBUTION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // 7-day last-touch window
const OUTREACH_VISITOR_TOUCHPOINTS_MAX_BYTES = 7000; // Stay safely under Apps Script 9 KB property limit

function isSupportedOutreachMedium_(medium) {
  const normalized = String(medium || '')
    .trim()
    .toLowerCase();
  return Object.prototype.hasOwnProperty.call(OUTREACH_UTM_MEDIUMS, normalized);
}

function isSupportedOutreachAttribution_(medium, campaign) {
  const normalizedMedium = String(medium || '')
    .trim()
    .toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(OUTREACH_UTM_MEDIUMS, normalizedMedium)) {
    return false;
  }
  if (Object.prototype.hasOwnProperty.call(GENERIC_OUTREACH_UTM_MEDIUMS, normalizedMedium)) {
    const normalizedCampaign = normalizeOutreachSlug_(campaign);
    return OUTREACH_SCOPED_CAMPAIGN_RE.test(normalizedCampaign);
  }
  return true;
}
const OPEN_CHALLENGES_SHEET_NAME = 'Open_Challenges';
const OPEN_CHALLENGE_ENTRIES_SHEET_NAME = 'Open_Challenge_Entries';
const OPEN_CHALLENGE_CACHE_PREFIX = 'open_challenge_v1_';
const OPEN_CHALLENGE_SERIES_CACHE_PREFIX = 'open_challenge_series_v1_';
const OPEN_CHALLENGE_SERIES_MAX_ROUNDS = 50;
const OPEN_CHALLENGE_CACHE_TTL_SECONDS = 21600; // 6 hours (Apps Script CacheService maximum)
const OPEN_CHALLENGE_NEGATIVE_CACHE_TTL_SECONDS = 60;
const SHEET_INIT_CACHE_KEY_OPEN_CHALLENGES = 'sheet_init_v1_open_challenges';
const SHEET_INIT_CACHE_KEY_OPEN_CHALLENGE_ENTRIES = 'sheet_init_v1_open_challenge_entries';
const SHEET_INIT_CACHE_KEY_DAILY_LEADERBOARD = 'sheet_init_v1_daily_leaderboard';
const SHEET_INIT_CACHE_KEY_ALLTIME_LEADERBOARD = 'sheet_init_v1_alltime_leaderboard';
const SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES = 'sheet_init_v1_private_leagues';
const SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS = 'sheet_init_v1_private_league_members';
const OPEN_CHALLENGE_MAX_ENTRIES = 200;
const OPEN_CHALLENGE_LOCK_TIMEOUT_MS = 10000;
const OPEN_CHALLENGE_ID_MAX_RETRIES = 5;
const OPEN_CHALLENGE_TTL_DAYS = 30;
const OPEN_CHALLENGE_RATE_LIMIT_PREFIX = 'oc_rl_v1_';
const OPEN_CHALLENGE_RATE_LIMIT_WINDOW_SECONDS = 120;
const OPEN_CHALLENGE_RATE_LIMIT_LOCK_TIMEOUT_MS = 3000;
const OPEN_CHALLENGE_RATE_LIMITS = {
  create_open_challenge: { participantMaxPerMin: 10, globalMaxPerMin: 120 },
  submit_open_challenge_entry: { participantMaxPerMin: 15, globalMaxPerMin: 240 },
  get_open_challenge: { participantMaxPerMin: 60, globalMaxPerMin: 600 },
  submit_daily_leaderboard_score: { participantMaxPerMin: 30, globalMaxPerMin: 400 },
  get_daily_leaderboard: { participantMaxPerMin: 60, globalMaxPerMin: 600 },
  get_daily_benchmarks: { participantMaxPerMin: 60, globalMaxPerMin: 600 },
  create_private_league: { participantMaxPerMin: 10, globalMaxPerMin: 120 },
  join_private_league: { participantMaxPerMin: 20, globalMaxPerMin: 240 },
  leave_private_league: { participantMaxPerMin: 20, globalMaxPerMin: 240 },
  create_live_room: { participantMaxPerMin: 15, globalMaxPerMin: 180 },
  join_live_room: { participantMaxPerMin: 20, globalMaxPerMin: 240 },
  submit_live_turn: { participantMaxPerMin: 40, globalMaxPerMin: 480 },
  rematch_live_room: { participantMaxPerMin: 15, globalMaxPerMin: 180 },
  get_live_room: { participantMaxPerMin: 60, globalMaxPerMin: 1200 },
};
const LIVE_ROOM_CACHE_PREFIX = 'live_room_v1_';
const LIVE_ROOM_TTL_SECONDS = 7200; // 2-hour idle expiry
const LIVE_ROOM_LOCK_TIMEOUT_MS = 8000;
const LIVE_ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LIVE_ROOM_CODE_LENGTH = 6;
const LIVE_ROOM_CODE_MAX_RETRIES = 10;
const LIVE_ROOM_MAX_MOVES = 200;
const LIVE_ROOM_HINTS_PER_ROUND = 1;
const LIVE_ROOM_SHOT_CLOCK_OPTIONS = [0, 15, 30, 45];
const LIVE_ROOM_PLAYER_ACCENTS = ['#b76dff', '#4edea3'];
const LIVE_ROOM_SUPPORTED_GAMES = {
  this_and_that: true,
  anyone_but: true,
  passport_fc: true,
  top_transfers: true,
  top_scorers: true,
  more_or_less: true,
  linem_up: true,
  teammates: true,
  player_chain: true,
  transfer_destination: true,
  club_connect: true,
  played_with: true,
  footy_grid: true,
};
const DAILY_LEADERBOARD_SHEET_NAME = 'Daily_Leaderboard_Entries';
const DAILY_LEADERBOARD_CACHE_PREFIX = 'daily_lb_v1_';
const DAILY_LEADERBOARD_CACHE_TTL_SECONDS = 60;
const DAILY_LEADERBOARD_TTL_DAYS = 14;
const DAILY_LEADERBOARD_MAX_RANKED = 50;
const DAILY_LEADERBOARD_WEEKLY_DAYS = 7;
const DAILY_LEADERBOARD_HEADERS = [
  'UTC Date',
  'Participant ID',
  'Player Name',
  'Game ID',
  'Raw Score',
  'Max Score',
  'Normalized Points',
  'Updated At',
];
const ALLTIME_LEADERBOARD_SHEET_NAME = 'AllTime_Leaderboard_Totals';
const ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_PROP_KEY = 'ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_V1';
const ALLTIME_LEADERBOARD_HEADERS = [
  'Participant ID',
  'Player Name',
  'Total Points',
  'Games Completed',
  'Days Played',
  'Last Played UTC Date',
  'Updated At',
  'Last Rolled UTC Date',
];
const PRIVATE_LEAGUES_SHEET_NAME = 'Private_Leagues';
const PRIVATE_LEAGUE_MEMBERS_SHEET_NAME = 'Private_League_Members';
const PRIVATE_LEAGUE_CACHE_PREFIX = 'priv_league_v1_';
const PRIVATE_LEAGUE_NEGATIVE_CACHE_PREFIX = 'priv_league_v1_notfound_';
const PRIVATE_LEAGUE_MEMBER_CACHE_PREFIX = 'priv_league_v1_member_';
const PRIVATE_LEAGUE_ACTIVE_MEMBERS_CACHE_KEY = 'priv_league_v1_active_members';
const PRIVATE_LEAGUE_ACTIVE_MEMBERS_GEN_CACHE_KEY = 'priv_league_v1_active_members_gen';
const PRIVATE_LEAGUE_TOUCHED_CACHE_PREFIX = 'priv_league_v1_touched_';
const PRIVATE_LEAGUE_CACHE_TTL_SECONDS = 60;
const PRIVATE_LEAGUE_NEGATIVE_CACHE_TTL_SECONDS = 60;
const PRIVATE_LEAGUE_MAX_MEMBERS = 50;
const PRIVATE_LEAGUE_MAX_PER_PARTICIPANT = 10;
const PRIVATE_LEAGUE_INACTIVE_TTL_DAYS = 90;
const PRIVATE_LEAGUE_CODE_MAX_RETRIES = 8;
const PRIVATE_LEAGUE_HEADERS = [
  'League Code',
  'League Name',
  'Created By',
  'Created At',
  'Last Active At',
];
const PRIVATE_LEAGUE_MEMBERS_HEADERS = [
  'League Code',
  'Participant ID',
  'Player Name',
  'Joined At',
  'Status',
];
// Keep in sync with GAMES_REGISTRY in src/footy-ui/js/registry.js
const OPEN_CHALLENGE_GAME_RULES = {
  top_transfers: { maxScore: 10, maxLives: 5 },
  transfer_destination: { maxScore: 10, maxLives: 5 },
  top_scorers: { maxScore: 10, maxLives: 6 },
  club_connect: { maxScore: 5, maxLives: 3, lowerIsBetter: true },
  player_chain: { maxScore: 8, maxLives: 5 },
  played_with: { maxScore: 5, maxLives: 5 },
  passport_fc: { maxScore: 6, maxLives: 5 },
  this_and_that: { maxScore: 12, maxLives: 5 },
  anyone_but: { maxScore: 60, maxLives: 5 },
  linem_up: { maxScore: 11, maxLives: 5 },
  teammates: { maxScore: 10, maxLives: 0 },
  more_or_less: { maxScore: 10, maxLives: 5 },
  footy_grid: { maxScore: 9, maxLives: 9 },
  career_flight: { maxScore: 5, maxLives: 5 },
};
const DAILY_LEADERBOARD_MAX_GAMES = Object.keys(OPEN_CHALLENGE_GAME_RULES).length;
const DAILY_LEADERBOARD_MAX_POINTS = DAILY_LEADERBOARD_MAX_GAMES * 100;
const OPEN_CHALLENGE_HEADERS = [
  'Challenge ID',
  'Created At',
  'Game ID',
  'Puzzle Number',
  'League Slug',
  'Creator Name',
  'Creator Participant ID',
  'Puzzle URL',
  'Lang',
  'Match ID',
  'Next Challenge ID',
  'Max Score',
  'Series ID',
  'Parent Challenge ID',
];
const OPEN_CHALLENGE_ENTRIES_HEADERS = [
  'Challenge ID',
  'Participant ID',
  'Player Name',
  'Score',
  'Max Score',
  'Lives',
  'Attempts',
  'Outcome',
  'Solve Time Sec',
  'Rarity Score',
  'Submitted At',
];
const OUTREACH_REFERRALS_HEADERS = [
  'UTC Date',
  'UTM Source',
  'UTM Medium',
  'UTM Campaign',
  'UTM Content',
  'Locale',
  'Path',
  'Landings',
  'Last Updated',
  'First Seen',
];
const OUTREACH_ROLLUP_HEADERS = [
  'UTM Source',
  'UTM Campaign',
  'UTM Content',
  'Cookieless Landings',
  'Filtered Bot Landings',
  'Consented Visits',
  'Game Starts',
  'Press Kit Downloads',
  'Last Referral At',
  'Rollup Updated At',
  'Filtered Events Bots',
];
const DAILY_BENCHMARKS_SHEET_NAME = 'Daily_Puzzle_Benchmarks';
const DAILY_BENCHMARKS_CACHE_PREFIX = 'daily_benchmark_v1_';
const DAILY_BENCHMARKS_CACHE_TTL_SECONDS = 1200; // 20 minutes (covers 15-min rollup + jitter)
const DAILY_BENCHMARKS_CACHE_WARM_RECENT_PER_GAME = 2; // Latest 2 puzzles per game to cover UTC rollover
const DAILY_BENCHMARKS_MIN_SAMPLE = 20;
const DAILY_BENCHMARKS_MAX_PUZZLE_NUM = 100000;
const DAILY_BENCHMARKS_SLOT_PICKS_MAX_CANDIDATES = 25;
const DAILY_BENCHMARKS_SLOT_PICKS_MODES = {
  passport_fc: true,
  anyone_but: true,
  player_chain: true,
  this_and_that: true,
};
const DAILY_BENCHMARKS_HEADERS = [
  'Game ID',
  'Puzzle Number',
  'Sample Count',
  'Win Count',
  'Partial Count',
  'Loss Count',
  'Score Sum',
  'Max Score',
  'Solve Time Sum',
  'Solve Time Count',
  'Score Histogram JSON',
  'Slot Picks JSON',
  'Updated At',
];
const PUZZLE_OVERRIDES_HEADERS = [
  'Timestamp',
  'Game ID',
  'Puzzle Number',
  'Player Name',
  'Stat',
  'Fee Amount',
  'Year',
  'From Club',
  'To Club',
  'Goals',
  'Reason',
  'Status',
  'Puzzle ID',
  'Table Number',
  'Table Numbers',
  'Nationality',
  'Club',
  'Appearances',
  'Step Number',
  'Player ID',
  'Applied Date',
];
const MAX_EXECUTION_MS = 270000; // 4m30s safety ceiling below 6-minute Apps Script execution limit
const BENCHMARK_ROLLUP_EVENTS_WATERMARK_PROP_KEY = 'BENCHMARK_ROLLUP_EVENTS_WATERMARK';
const DAILY_BENCHMARKS_WATERMARK_META_PROP_KEY = 'DAILY_BENCHMARK_ROLLUP_WATERMARK_V1';
const DAILY_BENCHMARKS_WATERMARK_SCHEMA_VERSION = 1;
const OUTREACH_ROLLUP_EVENTS_WATERMARK_PROP_KEY = 'OUTREACH_ROLLUP_EVENTS_WATERMARK';
const OUTREACH_ROLLUP_WATERMARK_META_PROP_KEY = 'OUTREACH_ROLLUP_WATERMARK_V1';
const OUTREACH_ROLLUP_WATERMARK_SCHEMA_VERSION = 5;
const WORKBOOK_CELL_BUDGET_WARN_THRESHOLD = 7000000; // 70% of Google Sheets 10,000,000-cell cap
const EVENTS_RETENTION_TTL_DAYS = 30;
const VAR_REVIEWS_RETENTION_TTL_DAYS = 90;
const FEEDBACK_RETENTION_TTL_DAYS = 180;
const PUZZLE_AUDITS_RETENTION_TTL_DAYS = 90;
const PUZZLE_OVERRIDES_REJECTED_TTL_DAYS = 90;
const PUZZLE_OVERRIDES_APPROVED_TTL_DAYS = 30;
const PUZZLE_REVIEW_REJECTED_TTL_DAYS = 90;
const PUZZLE_REVIEW_APPROVED_TTL_DAYS = 30;
const RETENTION_TTL_PROP_KEYS = {
  events: 'RETENTION_TTL_DAYS_EVENTS',
  varReviews: 'RETENTION_TTL_DAYS_VAR_REVIEWS',
  feedback: 'RETENTION_TTL_DAYS_FEEDBACK',
  puzzleAudits: 'RETENTION_TTL_DAYS_PUZZLE_AUDITS',
  puzzleOverridesRejected: 'RETENTION_TTL_DAYS_PUZZLE_OVERRIDES_REJECTED',
  puzzleOverridesApproved: 'RETENTION_TTL_DAYS_PUZZLE_OVERRIDES_APPROVED',
  puzzleReviewRejected: 'RETENTION_TTL_DAYS_PUZZLE_REVIEW_REJECTED',
  puzzleReviewApproved: 'RETENTION_TTL_DAYS_PUZZLE_REVIEW_APPROVED',
};

/**
 * Shared execution time-budget guard for scheduled triggers.
 * Exits cleanly before the 6-minute Apps Script timeout (default ceiling: 270,000 ms).
 */
function createExecutionTimer_(maxMs, startTimeMs) {
  const budgetMs =
    typeof maxMs === 'number' && Number.isFinite(maxMs) && maxMs > 0 ? maxMs : MAX_EXECUTION_MS;
  const startedAt =
    typeof startTimeMs === 'number' && Number.isFinite(startTimeMs) ? startTimeMs : Date.now();
  return {
    startedAt: startedAt,
    maxMs: budgetMs,
    elapsedMs: function () {
      return Math.max(0, Date.now() - startedAt);
    },
    remainingMs: function () {
      return Math.max(0, budgetMs - (Date.now() - startedAt));
    },
    isExpired: function (reserveMs) {
      const reserve =
        typeof reserveMs === 'number' && Number.isFinite(reserveMs) && reserveMs > 0
          ? reserveMs
          : 0;
      return Date.now() - startedAt >= budgetMs - reserve;
    },
  };
}

function getScriptPropertiesSafe_() {
  try {
    if (
      typeof PropertiesService !== 'undefined' &&
      PropertiesService &&
      typeof PropertiesService.getScriptProperties === 'function'
    ) {
      return PropertiesService.getScriptProperties();
    }
  } catch (_) {}
  return null;
}

/**
 * Reads a persisted 1-based Events row watermark from Script Properties.
 * Returns null when unset or invalid (indicating no prior incremental rollup).
 */
function readEventsWatermark_(propKey) {
  const props = getScriptPropertiesSafe_();
  if (!props || typeof props.getProperty !== 'function') {
    return null;
  }
  try {
    const raw = props.getProperty(propKey);
    if (raw === null || raw === undefined || String(raw).trim() === '') {
      return null;
    }
    const parsed = parseInt(String(raw).trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      return null;
    }
    return parsed;
  } catch (_) {
    return null;
  }
}

/**
 * Persists a 1-based Events row watermark (>= 1) to Script Properties.
 */
function writeEventsWatermark_(propKey, rowIndex) {
  const props = getScriptPropertiesSafe_();
  if (!props || typeof props.setProperty !== 'function') {
    return false;
  }
  const normalized = Math.max(1, Math.floor(Number(rowIndex) || 1));
  try {
    props.setProperty(propKey, String(normalized));
    return true;
  } catch (err) {
    console.warn('Failed to persist Events watermark ' + propKey + ':', err);
    return false;
  }
}

/**
 * Reads a configurable TTL override (in days) from Script Properties, falling back to defaultDays.
 */
function getRetentionTtlDays_(propKey, defaultDays) {
  const props = getScriptPropertiesSafe_();
  if (!props || typeof props.getProperty !== 'function') {
    return defaultDays;
  }
  try {
    const raw = props.getProperty(propKey);
    if (raw === null || raw === undefined || String(raw).trim() === '') {
      return defaultDays;
    }
    const parsed = Number(String(raw).trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  } catch (_) {}
  return defaultDays;
}

/**
 * Persists the active spreadsheet ID in both ScriptCache (6h fast lookup) and
 * ScriptProperties (permanent fallback across cache expiries).
 */
function persistSpreadsheetId_(spreadsheetId) {
  if (typeof spreadsheetId !== 'string') {
    return;
  }
  const trimmedId = spreadsheetId.trim();
  if (!trimmedId) {
    return;
  }
  safeCachePutJson_(
    SHEET_SPREADSHEET_ID_CACHE_KEY,
    { id: trimmedId },
    SHEET_HEADERS_CACHE_TTL_SECONDS
  );
  try {
    if (
      typeof PropertiesService !== 'undefined' &&
      PropertiesService &&
      typeof PropertiesService.getScriptProperties === 'function'
    ) {
      const props = PropertiesService.getScriptProperties();
      if (props && typeof props.setProperty === 'function') {
        const existing =
          typeof props.getProperty === 'function'
            ? props.getProperty(SHEET_SPREADSHEET_ID_PROP_KEY)
            : '';
        if (existing !== trimmedId) {
          props.setProperty(SHEET_SPREADSHEET_ID_PROP_KEY, trimmedId);
        }
      }
    }
  } catch (e) {}
}

/**
 * Resolves the persisted spreadsheet ID from ScriptCache first, falling back to
 * permanent ScriptProperties and repopulating ScriptCache without opening the workbook.
 */
function getPersistedSpreadsheetId_() {
  const cachedSheetMeta = safeCacheGetJson_(SHEET_SPREADSHEET_ID_CACHE_KEY);
  if (cachedSheetMeta && typeof cachedSheetMeta.id === 'string' && cachedSheetMeta.id.trim()) {
    return cachedSheetMeta.id.trim();
  }
  try {
    if (
      typeof PropertiesService !== 'undefined' &&
      PropertiesService &&
      typeof PropertiesService.getScriptProperties === 'function'
    ) {
      const props = PropertiesService.getScriptProperties();
      const propId =
        props && typeof props.getProperty === 'function'
          ? props.getProperty(SHEET_SPREADSHEET_ID_PROP_KEY)
          : '';
      if (typeof propId === 'string' && propId.trim()) {
        const trimmedPropId = propId.trim();
        safeCachePutJson_(
          SHEET_SPREADSHEET_ID_CACHE_KEY,
          { id: trimmedPropId },
          SHEET_HEADERS_CACHE_TTL_SECONDS
        );
        return trimmedPropId;
      }
    }
  } catch (e) {}
  return '';
}

/**
 * Opens the active spreadsheet via SpreadsheetApp and permanently persists its ID
 * so subsequent requests can use Sheets API v4 without loading the workbook.
 */
function getActiveSpreadsheetAndPersistId_() {
  const doc = SpreadsheetApp.getActiveSpreadsheet();
  if (doc && typeof doc.getId === 'function') {
    const activeSpreadsheetId = doc.getId();
    if (activeSpreadsheetId) {
      persistSpreadsheetId_(activeSpreadsheetId);
    }
  }
  return doc;
}

let activeSheetWriteLockDepth_ = 0;

/**
 * Acquires a spreadsheet write lock using LockService.getDocumentLock() first,
 * falling back to LockService.getScriptLock() only when getDocumentLock is missing
 * or returns null (mirroring Puzzle Overrides staging). This keeps slow spreadsheet
 * I/O isolated from short-lived ScriptLock rate limiters (VAR and Giphy).
 */
function acquireSheetWriteLock_(timeoutMs) {
  const waitMs = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 10000;
  let lock = null;
  let hasLockService = false;
  if (typeof LockService !== 'undefined' && LockService) {
    if (typeof LockService.getDocumentLock === 'function') {
      hasLockService = true;
      lock = LockService.getDocumentLock();
    }
    if (!lock && typeof LockService.getScriptLock === 'function') {
      hasLockService = true;
      lock = LockService.getScriptLock();
    }
  }
  if (!hasLockService) {
    return { lock: null, acquired: true, hasLockService: false };
  }
  if (!lock || typeof lock.tryLock !== 'function') {
    return { lock: null, acquired: false, hasLockService: true };
  }
  try {
    const acquired = Boolean(lock.tryLock(waitMs));
    if (acquired) {
      activeSheetWriteLockDepth_++;
    }
    return { lock: lock, acquired: acquired, hasLockService: true };
  } catch (lockErr) {
    console.warn('Sheet write lock acquisition failed:', lockErr);
    return { lock: lock, acquired: false, hasLockService: true };
  }
}

/**
 * Flushes pending SpreadsheetApp mutations immediately when available, swallowing
 * transient flush errors with a warning so lock release never fails or leaks depth.
 */
function safeSpreadsheetFlush_(contextLabel) {
  if (
    typeof SpreadsheetApp !== 'undefined' &&
    SpreadsheetApp &&
    typeof SpreadsheetApp.flush === 'function'
  ) {
    try {
      SpreadsheetApp.flush();
      return true;
    } catch (flushErr) {
      console.warn((contextLabel || 'Sheet write') + ' SpreadsheetApp.flush() failed:', flushErr);
      return false;
    }
  }
  return false;
}

/**
 * Safely releases a lock handle acquired via acquireSheetWriteLock_(), flushing
 * pending SpreadsheetApp writes on the outermost lock release and swallowing
 * release errors with a warning so handler responses never fail after a write.
 */
function releaseSheetWriteLock_(lockHandle, contextLabel) {
  if (
    lockHandle &&
    lockHandle.acquired &&
    lockHandle.lock &&
    typeof lockHandle.lock.releaseLock === 'function'
  ) {
    try {
      if (activeSheetWriteLockDepth_ === 1) {
        safeSpreadsheetFlush_(contextLabel);
      }
    } catch (flushErr) {
      console.warn((contextLabel || 'Sheet write') + ' flush failed:', flushErr);
    }
    try {
      lockHandle.lock.releaseLock();
    } catch (releaseErr) {
      console.warn((contextLabel || 'Sheet write') + ' lock release failed:', releaseErr);
    } finally {
      if (activeSheetWriteLockDepth_ > 0) {
        activeSheetWriteLockDepth_--;
      }
    }
  }
}

/**
 * Computes UTF-8 byte length of a string without relying on Node-only APIs.
 */
function getUtf8ByteLength_(str) {
  if (typeof str !== 'string') {
    return 0;
  }
  if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.newBlob === 'function') {
    try {
      return Utilities.newBlob(str).getBytes().length;
    } catch (e) {}
  }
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

/**
 * Computes a lowercase hex SHA-256 digest of a UTF-8 string.
 * Uses Apps Script Utilities.computeDigest when available, with a deterministic
 * pure-JS FIPS 180-4 SHA-256 fallback for Node unit-test sandboxes.
 */
function computeSha256Hex_(str) {
  const input =
    typeof str === 'string' ? str : String(str === undefined || str === null ? '' : str);
  if (
    typeof Utilities !== 'undefined' &&
    Utilities &&
    typeof Utilities.computeDigest === 'function' &&
    Utilities.DigestAlgorithm &&
    Utilities.DigestAlgorithm.SHA_256 &&
    Utilities.Charset &&
    Utilities.Charset.UTF_8
  ) {
    try {
      const digestBytes = Utilities.computeDigest(
        Utilities.DigestAlgorithm.SHA_256,
        input,
        Utilities.Charset.UTF_8
      );
      let outHex = '';
      for (let d = 0; d < digestBytes.length; d++) {
        const b = digestBytes[d] & 0xff;
        outHex += (b < 16 ? '0' : '') + b.toString(16);
      }
      return outHex;
    } catch (e) {}
  }

  const utf8 = [];
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code < 0x80) {
      utf8.push(code);
    } else if (code < 0x800) {
      utf8.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      i + 1 < input.length &&
      input.charCodeAt(i + 1) >= 0xdc00 &&
      input.charCodeAt(i + 1) <= 0xdfff
    ) {
      const cp = 0x10000 + (((code & 0x3ff) << 10) | (input.charCodeAt(++i) & 0x3ff));
      utf8.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    } else {
      utf8.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }

  const origByteLen = utf8.length;
  utf8.push(0x80);
  while (utf8.length % 64 !== 56) {
    utf8.push(0);
  }
  const bitLenHi = Math.floor(origByteLen / 0x20000000);
  const bitLenLo = (origByteLen << 3) >>> 0;
  utf8.push(
    (bitLenHi >>> 24) & 0xff,
    (bitLenHi >>> 16) & 0xff,
    (bitLenHi >>> 8) & 0xff,
    bitLenHi & 0xff,
    (bitLenLo >>> 24) & 0xff,
    (bitLenLo >>> 16) & 0xff,
    (bitLenLo >>> 8) & 0xff,
    bitLenLo & 0xff
  );

  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const W = new Array(64);

  for (let offset = 0; offset < utf8.length; offset += 64) {
    for (let j = 0; j < 16; j++) {
      const idx = offset + j * 4;
      W[j] =
        ((utf8[idx] << 24) | (utf8[idx + 1] << 16) | (utf8[idx + 2] << 8) | utf8[idx + 3]) >>> 0;
    }
    for (let t = 16; t < 64; t++) {
      const w15 = W[t - 15];
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const w2 = W[t - 2];
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
    }

    let a = H[0];
    let b0 = H[1];
    let c = H[2];
    let d0 = H[3];
    let e0 = H[4];
    let f = H[5];
    let g = H[6];
    let h = H[7];

    for (let r = 0; r < 64; r++) {
      const S1 = ((e0 >>> 6) | (e0 << 26)) ^ ((e0 >>> 11) | (e0 << 21)) ^ ((e0 >>> 25) | (e0 << 7));
      const ch = (e0 & f) ^ (~e0 & g);
      const temp1 = (h + S1 + ch + K[r] + W[r]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b0) ^ (a & c) ^ (b0 & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e0;
      e0 = (d0 + temp1) >>> 0;
      d0 = c;
      c = b0;
      b0 = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b0) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d0) >>> 0;
    H[4] = (H[4] + e0) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  let hex = '';
  for (let m = 0; m < 8; m++) {
    hex += ('00000000' + H[m].toString(16)).slice(-8);
  }
  return hex;
}

/**
 * Safely returns CacheService.getScriptCache() or null if unavailable.
 */
function getScriptCacheSafe_() {
  if (
    typeof CacheService === 'undefined' ||
    !CacheService ||
    typeof CacheService.getScriptCache !== 'function'
  ) {
    return null;
  }
  try {
    return CacheService.getScriptCache();
  } catch (err) {
    console.warn('ScriptCache unavailable:', err);
    return null;
  }
}

/**
 * Safely reads and JSON-parses a key from ScriptCache. Returns null on miss or error.
 */
function safeCacheGetJson_(key) {
  try {
    const cache = getScriptCacheSafe_();
    if (!cache || typeof cache.get !== 'function') {
      return null;
    }
    const raw = cache.get(key);
    if (!raw) {
      return null;
    }
    return JSON.parse(raw);
  } catch (err) {
    console.warn('ScriptCache read failed for ' + key + ':', err);
    return null;
  }
}

/**
 * Safely reads and JSON-parses multiple keys from ScriptCache in a single getAll RPC
 * when available, falling back to cache.get otherwise. Returns a map of key -> parsed
 * value (or null on miss/parse error).
 */
function safeCacheGetAllJson_(keys) {
  const out = {};
  if (!Array.isArray(keys) || keys.length === 0) {
    return out;
  }
  const uniqueKeys = [];
  const seen = Object.create(null);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (typeof key === 'string' && key && !seen[key]) {
      seen[key] = true;
      uniqueKeys.push(key);
      out[key] = null;
    }
  }
  if (uniqueKeys.length === 0) {
    return out;
  }
  const cache = getScriptCacheSafe_();
  if (!cache) {
    return out;
  }
  let rawMap = {};
  if (typeof cache.getAll === 'function') {
    try {
      const res = cache.getAll(uniqueKeys);
      if (res && typeof res === 'object') {
        rawMap = res;
      }
    } catch (err) {
      console.warn('ScriptCache batch read failed:', err);
      return out;
    }
  } else if (typeof cache.get === 'function') {
    for (let i = 0; i < uniqueKeys.length; i++) {
      const key = uniqueKeys[i];
      try {
        rawMap[key] = cache.get(key);
      } catch (err) {
        console.warn('ScriptCache read failed for ' + key + ':', err);
      }
    }
  } else {
    return out;
  }
  for (let i = 0; i < uniqueKeys.length; i++) {
    const key = uniqueKeys[i];
    const raw = rawMap[key];
    if (!raw) {
      out[key] = null;
      continue;
    }
    try {
      out[key] = JSON.parse(raw);
    } catch (err) {
      console.warn('ScriptCache JSON parse failed for ' + key + ':', err);
      out[key] = null;
    }
  }
  return out;
}

/**
 * Safely serializes and writes a JSON value to ScriptCache if within the 95 KB limit.
 * Returns true if written, false if skipped or failed.
 */
function safeCachePutJson_(key, value, ttlSeconds) {
  try {
    const cache = getScriptCacheSafe_();
    if (!cache || typeof cache.put !== 'function') {
      return false;
    }
    const serialized = JSON.stringify(value);
    if (typeof serialized !== 'string') {
      return false;
    }
    const byteLen = getUtf8ByteLength_(serialized);
    if (byteLen > CACHE_MAX_BYTES) {
      console.warn(
        'ScriptCache write skipped for ' +
          key +
          ': payload (' +
          byteLen +
          ' bytes) exceeds CACHE_MAX_BYTES (' +
          CACHE_MAX_BYTES +
          ' bytes).'
      );
      return false;
    }
    cache.put(key, serialized, ttlSeconds);
    return true;
  } catch (err) {
    console.warn('ScriptCache write failed for ' + key + ':', err);
    return false;
  }
}

/**
 * Safely serializes and writes a map of JSON values to ScriptCache in bounded
 * putAll batches, skipping any entry exceeding CACHE_MAX_BYTES and falling back
 * to cache.put when putAll is unavailable. Returns the number of entries written.
 */
function safeCachePutAllJson_(entries, ttlSeconds, maxEntriesPerBatch) {
  if (!entries || typeof entries !== 'object') {
    return 0;
  }
  const cache = getScriptCacheSafe_();
  const hasPutAll = Boolean(cache && typeof cache.putAll === 'function');
  const hasPut = Boolean(cache && typeof cache.put === 'function');
  if (!hasPutAll && !hasPut) {
    return 0;
  }

  const chunkLimit =
    Number.isFinite(Number(maxEntriesPerBatch)) && Number(maxEntriesPerBatch) > 0
      ? Math.floor(Number(maxEntriesPerBatch))
      : CACHE_PUT_ALL_MAX_KEYS;

  const keys = Object.keys(entries);
  let written = 0;
  let chunk = {};
  let chunkCount = 0;
  let chunkBytes = 0;

  const flushChunk = () => {
    if (chunkCount === 0) return;
    if (hasPutAll) {
      try {
        cache.putAll(chunk, ttlSeconds);
        written += chunkCount;
      } catch (err) {
        console.warn('ScriptCache batch write failed:', err);
      }
    } else {
      const chunkKeys = Object.keys(chunk);
      for (let j = 0; j < chunkKeys.length; j++) {
        const k = chunkKeys[j];
        try {
          cache.put(k, chunk[k], ttlSeconds);
          written += 1;
        } catch (err) {
          console.warn('ScriptCache write failed for ' + k + ':', err);
        }
      }
    }
    chunk = {};
    chunkCount = 0;
    chunkBytes = 0;
  };

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    let serialized;
    try {
      serialized = JSON.stringify(entries[key]);
    } catch (err) {
      console.warn('ScriptCache serialization failed for ' + key + ':', err);
      continue;
    }
    if (typeof serialized !== 'string') {
      continue;
    }
    const byteLen = getUtf8ByteLength_(serialized);
    if (byteLen > CACHE_MAX_BYTES) {
      continue;
    }
    if (
      chunkCount >= chunkLimit ||
      (chunkCount > 0 && chunkBytes + byteLen > CACHE_PUT_ALL_MAX_BATCH_BYTES)
    ) {
      flushChunk();
    }
    chunk[key] = serialized;
    chunkCount += 1;
    chunkBytes += byteLen;
  }

  flushChunk();
  return written;
}

/**
 * Computes a deterministic FNV-1a 32-bit hash bucket index in [0, numBuckets - 1].
 */
function hashFnv1aBucket_(value, numBuckets) {
  if (numBuckets <= 1) return 0;
  let hash = 2166136261;
  const s = String(value || '');
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % numBuckets;
}

function getShardedCacheIndexShardKey_(baseKey, version, bucket) {
  return baseKey + '_s_' + version + '_' + bucket;
}

function nextShardedCacheIndexVersion_() {
  shardedCacheIndexVersionSeq_ += 1;
  let randToken = '';
  if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.getUuid === 'function') {
    try {
      randToken = String(Utilities.getUuid() || '')
        .replace(/-/g, '')
        .slice(0, 8);
    } catch (e) {}
  }
  if (!randToken) {
    randToken = Math.floor(Math.random() * 0x100000000)
      .toString(36)
      .padStart(6, '0');
  }
  return (
    Date.now().toString(36) + '_' + shardedCacheIndexVersionSeq_.toString(36) + '_' + randToken
  );
}

function isShardedCacheIndexManifest_(obj) {
  return Boolean(
    obj &&
    typeof obj === 'object' &&
    !Array.isArray(obj) &&
    obj.__sharded === true &&
    typeof obj.v === 'string' &&
    obj.v.length > 0 &&
    Number.isInteger(obj.b) &&
    obj.b >= 2 &&
    obj.b <= SHARDED_CACHE_INDEX_MAX_BUCKETS
  );
}

/**
 * Stores a lookup map in ScriptCache under baseKey. Small maps (<= 70% of CACHE_MAX_BYTES)
 * are stored inline under baseKey for single-read lookups; larger maps are split into
 * versioned FNV-1a hash shards (up to 32 buckets) referenced by a compact manifest under
 * baseKey so deleting baseKey invalidates all shards in O(1).
 */
function putShardedCacheIndex_(baseKey, mapObj, ttlSeconds) {
  if (!baseKey || !mapObj || typeof mapObj !== 'object' || Array.isArray(mapObj)) {
    return false;
  }
  let serialized;
  try {
    serialized = JSON.stringify(mapObj);
  } catch (err) {
    console.warn('Sharded cache index serialization failed for ' + baseKey + ':', err);
    return false;
  }
  if (typeof serialized !== 'string') {
    return false;
  }

  const byteLen = getUtf8ByteLength_(serialized);
  if (byteLen <= SHARDED_CACHE_INDEX_THRESHOLD_BYTES) {
    const ok = safeCachePutJson_(baseKey, mapObj, ttlSeconds);
    if (!ok) {
      safeCacheRemoveKeys_([baseKey]);
    }
    return ok;
  }

  const keys = Object.keys(mapObj);
  let numBuckets = Math.min(
    SHARDED_CACHE_INDEX_MAX_BUCKETS,
    Math.max(2, Math.ceil(byteLen / SHARDED_CACHE_INDEX_THRESHOLD_BYTES))
  );

  while (numBuckets <= SHARDED_CACHE_INDEX_MAX_BUCKETS) {
    const buckets = [];
    for (let b = 0; b < numBuckets; b++) {
      buckets.push({});
    }
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const b = hashFnv1aBucket_(k, numBuckets);
      buckets[b][k] = mapObj[k];
    }

    let overflowed = false;
    for (let b = 0; b < numBuckets; b++) {
      if (getUtf8ByteLength_(JSON.stringify(buckets[b])) > CACHE_MAX_BYTES) {
        overflowed = true;
        break;
      }
    }

    if (overflowed) {
      if (numBuckets >= SHARDED_CACHE_INDEX_MAX_BUCKETS) {
        console.warn(
          'Sharded cache index for ' +
            baseKey +
            ' still exceeds CACHE_MAX_BYTES at max ' +
            SHARDED_CACHE_INDEX_MAX_BUCKETS +
            ' buckets; clearing manifest.'
        );
        safeCacheRemoveKeys_([baseKey]);
        return false;
      }
      numBuckets = Math.min(SHARDED_CACHE_INDEX_MAX_BUCKETS, numBuckets * 2);
      continue;
    }

    const version = nextShardedCacheIndexVersion_();
    const shardEntries = {};
    for (let b = 0; b < numBuckets; b++) {
      shardEntries[getShardedCacheIndexShardKey_(baseKey, version, b)] = buckets[b];
    }
    const written = safeCachePutAllJson_(shardEntries, ttlSeconds);
    if (written !== numBuckets) {
      safeCacheRemoveKeys_([baseKey]);
      return false;
    }

    const manifest = { __sharded: true, v: version, b: numBuckets };
    const manifestOk = safeCachePutJson_(baseKey, manifest, ttlSeconds);
    if (!manifestOk) {
      safeCacheRemoveKeys_([baseKey]);
      return false;
    }
    return true;
  }

  safeCacheRemoveKeys_([baseKey]);
  return false;
}

/**
 * Looks up a single entry from an inline or sharded cache index.
 * Returns { hit: boolean, found: boolean, value: * }.
 * If the manifest or target shard is missing (e.g. LRU eviction), returns { hit: false, ... }
 * so callers rebuild from the sheet instead of treating eviction as a false negative.
 */
function getShardedCacheIndexEntry_(baseKey, entryKey) {
  if (!baseKey || entryKey === undefined || entryKey === null) {
    return { hit: false, found: false, value: undefined };
  }
  const keyStr = String(entryKey);
  const root = safeCacheGetJson_(baseKey);
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    return { hit: false, found: false, value: undefined };
  }

  let targetMap = root;
  if (isShardedCacheIndexManifest_(root)) {
    const bucket = hashFnv1aBucket_(keyStr, root.b);
    const shardKey = getShardedCacheIndexShardKey_(baseKey, root.v, bucket);
    const shard = safeCacheGetJson_(shardKey);
    if (!shard || typeof shard !== 'object' || Array.isArray(shard)) {
      return { hit: false, found: false, value: undefined };
    }
    targetMap = shard;
  }

  if (Object.prototype.hasOwnProperty.call(targetMap, keyStr)) {
    return { hit: true, found: true, value: targetMap[keyStr] };
  }
  return { hit: true, found: false, value: undefined };
}

/**
 * Incrementally updates (or deletes when value === undefined) a single entry in an existing
 * inline or sharded cache index. Promotes inline maps to sharded layout when crossing the
 * threshold, and removes the manifest key if a shard is missing or overflows CACHE_MAX_BYTES
 * so the next request safely rebuilds and re-shards from the sheet.
 */
function updateShardedCacheIndexEntry_(baseKey, entryKey, value, ttlSeconds) {
  if (!baseKey || entryKey === undefined || entryKey === null) {
    return false;
  }
  let acquiredLockHandle = null;
  if (activeSheetWriteLockDepth_ === 0) {
    const lockHandle = acquireSheetWriteLock_(SHARDED_CACHE_INDEX_UPDATE_LOCK_TIMEOUT_MS);
    if (!lockHandle.acquired) {
      safeCacheRemoveKeys_([baseKey]);
      return false;
    }
    if (lockHandle.lock) {
      acquiredLockHandle = lockHandle;
    }
  }
  try {
    const keyStr = String(entryKey);
    const root = safeCacheGetJson_(baseKey);
    if (!root || typeof root !== 'object' || Array.isArray(root)) {
      return false;
    }

    if (isShardedCacheIndexManifest_(root)) {
      const bucket = hashFnv1aBucket_(keyStr, root.b);
      const shardKey = getShardedCacheIndexShardKey_(baseKey, root.v, bucket);
      const shard = safeCacheGetJson_(shardKey);
      if (!shard || typeof shard !== 'object' || Array.isArray(shard)) {
        safeCacheRemoveKeys_([baseKey]);
        return false;
      }
      if (value === undefined) {
        delete shard[keyStr];
      } else {
        shard[keyStr] = value;
      }
      const shardOk = safeCachePutJson_(shardKey, shard, ttlSeconds);
      if (!shardOk) {
        safeCacheRemoveKeys_([baseKey]);
        return false;
      }
      return true;
    }

    if (value === undefined) {
      delete root[keyStr];
    } else {
      root[keyStr] = value;
    }
    let serialized;
    try {
      serialized = JSON.stringify(root);
    } catch (err) {
      console.warn('Sharded cache index update serialization failed for ' + baseKey + ':', err);
      safeCacheRemoveKeys_([baseKey]);
      return false;
    }
    if (getUtf8ByteLength_(serialized) > SHARDED_CACHE_INDEX_THRESHOLD_BYTES) {
      return putShardedCacheIndex_(baseKey, root, ttlSeconds);
    }
    const inlineOk = safeCachePutJson_(baseKey, root, ttlSeconds);
    if (!inlineOk) {
      safeCacheRemoveKeys_([baseKey]);
      return false;
    }
    return true;
  } finally {
    if (acquiredLockHandle) {
      releaseSheetWriteLock_(acquiredLockHandle, 'Sharded Cache Index Update');
    }
  }
}

/**
 * Safely removes one or more keys from ScriptCache.
 */
function safeCacheRemoveKeys_(keys) {
  try {
    const cache = getScriptCacheSafe_();
    if (!cache || !Array.isArray(keys) || keys.length === 0) {
      return;
    }
    const deduped = [];
    const seen = new Set();
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (typeof k === 'string' && k.length > 0 && !seen.has(k)) {
        seen.add(k);
        deduped.push(k);
      }
    }
    if (deduped.length === 0) {
      return;
    }
    if (typeof cache.removeAll === 'function') {
      const chunkSize =
        typeof CACHE_REMOVE_ALL_MAX_KEYS === 'number' && CACHE_REMOVE_ALL_MAX_KEYS > 0
          ? CACHE_REMOVE_ALL_MAX_KEYS
          : 100;
      for (let i = 0; i < deduped.length; i += chunkSize) {
        cache.removeAll(deduped.slice(i, i + chunkSize));
      }
    } else if (typeof cache.remove === 'function') {
      for (let i = 0; i < deduped.length; i++) {
        cache.remove(deduped[i]);
      }
    }
  } catch (err) {
    console.warn('ScriptCache remove failed:', err);
  }
}

/**
 * Builds a normalized per-game cache key for get_overrides.
 * Uses a disjoint namespace from OVERRIDES_CACHE_KEY_ALL and restricts keys to allowlisted game IDs.
 */
function getOverridesPerGameCacheKey_(gameId) {
  const safeGame = String(gameId || '').trim();
  if (!safeGame || typeof VAR_ALLOWED_GAME_IDS !== 'object' || !VAR_ALLOWED_GAME_IDS) {
    return '';
  }
  if (!Object.prototype.hasOwnProperty.call(VAR_ALLOWED_GAME_IDS, safeGame)) {
    return '';
  }
  return OVERRIDES_CACHE_KEY_GAME_PREFIX + safeGame;
}

/**
 * Builds deduplicated get_overrides read-cache keys (global + per-game).
 */
function getOverrideReadCacheKeys_(gameId) {
  const keys = [OVERRIDES_CACHE_KEY_ALL];
  const seen = {};
  seen[OVERRIDES_CACHE_KEY_ALL] = true;

  const specificKey = getOverridesPerGameCacheKey_(gameId);
  if (specificKey && !seen[specificKey]) {
    keys.push(specificKey);
    seen[specificKey] = true;
  }
  if (typeof VAR_ALLOWED_GAME_IDS === 'object' && VAR_ALLOWED_GAME_IDS) {
    for (const gid in VAR_ALLOWED_GAME_IDS) {
      if (Object.prototype.hasOwnProperty.call(VAR_ALLOWED_GAME_IDS, gid)) {
        const gKey = getOverridesPerGameCacheKey_(gid);
        if (gKey && !seen[gKey]) {
          keys.push(gKey);
          seen[gKey] = true;
        }
      }
    }
  }
  return keys;
}

/**
 * Invalidates get_overrides read caches and get_approved_overrides in one batch
 * without deleting OVERRIDE_KEYS_CACHE_KEY (used after override staging updates
 * OVERRIDE_KEYS_CACHE_KEY under lock).
 */
function invalidateOverrideReadCaches_(gameId) {
  const keys = getOverrideReadCacheKeys_(gameId);
  keys.push(APPROVED_OVERRIDES_CACHE_KEY);
  safeCacheRemoveKeys_(keys);
}

/**
 * Invalidates get_overrides cache entries (global and per-game) and dedup keys cache.
 */
function invalidateOverridesCache_(gameId) {
  const keys = getOverrideReadCacheKeys_(gameId);
  keys.push(OVERRIDE_KEYS_CACHE_KEY);
  safeCacheRemoveKeys_(keys);
}

/**
 * Invalidates the get_approved_reviews cache entry.
 */
function invalidateApprovedReviewsCache_() {
  safeCacheRemoveKeys_([APPROVED_REVIEWS_CACHE_KEY]);
}

/**
 * Invalidates the get_approved_overrides cache entry and dedup keys cache.
 */
function invalidateApprovedOverridesCache_() {
  safeCacheRemoveKeys_([APPROVED_OVERRIDES_CACHE_KEY, OVERRIDE_KEYS_CACHE_KEY]);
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
 * Resolves feedback payload into an array matching the sheet's actual header names dynamically.
 */
function buildFeedbackRow(headers, payload, timestamp) {
  return headers.map((header) => {
    const h = (header || '').toString().trim().toLowerCase();
    if (h.includes('back')) {
      return payload.isBackInTime !== undefined && payload.isBackInTime !== null
        ? payload.isBackInTime
        : '';
    }
    if (h.includes('time') || h.includes('date')) {
      return timestamp;
    }
    if (h.includes('visitor')) {
      return payload.visitorId || '';
    }
    if (h.includes('session')) {
      return payload.sessionId || '';
    }
    if (h.includes('category') || h.includes('type')) {
      return payload.category || '';
    }
    if (h.includes('message') || h.includes('feedback') || h.includes('comment')) {
      return payload.message || '';
    }
    if (h.includes('email')) {
      return payload.email || '';
    }
    if (h.includes('url') || h.includes('page')) {
      return payload.url || '';
    }
    if (h.includes('game')) {
      return payload.gameId || '';
    }
    if (h.includes('puzzle id') || h === 'puzzle_id') {
      return payload.puzzleId !== undefined && payload.puzzleId !== null ? payload.puzzleId : '';
    }
    if (h.includes('puzzle')) {
      return payload.puzzleNum !== undefined && payload.puzzleNum !== null ? payload.puzzleNum : '';
    }
    if (h.includes('guess')) {
      return payload.guess || '';
    }
    return '';
  });
}

/**
 * Returns true when a referrer URL points to Playmaker's own domains.
 */
function isInternalReferrer_(referrer) {
  if (!referrer) return false;
  const raw = String(referrer).trim().toLowerCase();
  if (!raw) return false;
  const match = raw.match(/^(?:https?:)?\/\/([^/?#:]+)/);
  const host = match ? match[1] : raw.split('/')[0].split('?')[0].split('#')[0];
  return host === 'playmaker.best' || host === 'www.playmaker.best';
}

const EVENT_TIMESTAMP_MAX_SKEW_MS = 24 * 60 * 60 * 1000;
const OFFLINE_EVENT_TIMESTAMP_MAX_PAST_SKEW_MS = 7 * 24 * 60 * 60 * 1000;
const OFFLINE_TELEMETRY_EVENT_NAMES = {
  offline_fallback_shown: true,
  offline_retry_click: true,
  offline_cached_game_click: true,
};
const ISO_UTC_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/**
 * Validates a client-supplied ISO-8601 UTC timestamp against a +/- 24 hour skew window
 * (or up to 7 days in the past / 24 hours in the future for allowlisted offline telemetry events).
 * Falls back to server ISO timestamp when missing, malformed, rolled-over, or out of window.
 */
function resolveEventTimestamp(rawTimestamp, nowDate, eventName) {
  const now = nowDate instanceof Date ? nowDate : new Date();
  const fallback = now.toISOString();
  if (typeof rawTimestamp !== 'string' || !ISO_UTC_TIMESTAMP_RE.test(rawTimestamp)) {
    return fallback;
  }
  const parsed = new Date(rawTimestamp);
  const parsedMs = parsed.getTime();
  if (isNaN(parsedMs)) {
    return fallback;
  }
  if (parsed.toISOString().slice(0, 19) !== rawTimestamp.slice(0, 19)) {
    return fallback;
  }
  const diffMs = parsedMs - now.getTime();
  const isOfflineEvent =
    typeof eventName === 'string' &&
    Object.prototype.hasOwnProperty.call(OFFLINE_TELEMETRY_EVENT_NAMES, eventName);
  const maxPastMs = isOfflineEvent
    ? OFFLINE_EVENT_TIMESTAMP_MAX_PAST_SKEW_MS
    : EVENT_TIMESTAMP_MAX_SKEW_MS;
  if (diffMs > EVENT_TIMESTAMP_MAX_SKEW_MS || diffMs < -maxPastMs) {
    return fallback;
  }
  return parsed.toISOString();
}

/**
 * Resolves event payload into an array matching the sheet's actual header names dynamically.
 */
function buildEventsRow(headers, payload, timestamp) {
  return headers.map((header) => {
    const h = (header || '').toString().trim().toLowerCase();
    if (h === 'backup source' || h === 'backup_source') {
      return payload.backup_source !== undefined && payload.backup_source !== null
        ? payload.backup_source
        : payload.backupSource !== undefined && payload.backupSource !== null
          ? payload.backupSource
          : '';
    }
    if (h.includes('back')) return payload.isBackInTime !== undefined ? payload.isBackInTime : '';
    if (h === 'solve time sec' || h === 'solve_time_sec') {
      return payload.solve_time_sec !== undefined && payload.solve_time_sec !== null
        ? payload.solve_time_sec
        : payload.solveTimeSec !== undefined && payload.solveTimeSec !== null
          ? payload.solveTimeSec
          : '';
    }
    if (h === 'challenger solve time sec' || h === 'challenger_solve_time_sec') {
      return payload.challenger_solve_time_sec !== undefined &&
        payload.challenger_solve_time_sec !== null
        ? payload.challenger_solve_time_sec
        : payload.challengerSolveTimeSec !== undefined && payload.challengerSolveTimeSec !== null
          ? payload.challengerSolveTimeSec
          : '';
    }
    if (h === 'first visit date' || h === 'first_visit_date') {
      return payload.first_visit_date !== undefined && payload.first_visit_date !== null
        ? payload.first_visit_date
        : payload.firstVisitDate !== undefined && payload.firstVisitDate !== null
          ? payload.firstVisitDate
          : '';
    }
    if (h === 'date key' || h === 'date_key') {
      return payload.date_key !== undefined && payload.date_key !== null ? payload.date_key : '';
    }
    if (h.includes('time') || h.includes('date')) return timestamp;
    if (h.includes('event')) return payload.eventName || '';
    if (h === 'from game' || h === 'from_game') {
      return payload.from_game !== undefined && payload.from_game !== null ? payload.from_game : '';
    }
    if (h === 'to game' || h === 'to_game') {
      return payload.to_game !== undefined && payload.to_game !== null ? payload.to_game : '';
    }
    if (h === 'cached game count' || h === 'cached_game_count') {
      return payload.cached_game_count !== undefined && payload.cached_game_count !== null
        ? payload.cached_game_count
        : payload.cachedGameCount !== undefined && payload.cachedGameCount !== null
          ? payload.cachedGameCount
          : '';
    }
    if (h === 'session games completed' || h === 'session_games_completed') {
      return payload.session_games_completed !== undefined &&
        payload.session_games_completed !== null
        ? payload.session_games_completed
        : payload.sessionGamesCompleted !== undefined && payload.sessionGamesCompleted !== null
          ? payload.sessionGamesCompleted
          : '';
    }
    if (h.includes('game')) return payload.gameId || '';
    if (h.includes('puzzle id') || h === 'puzzle_id' || h === 'puzzle id') {
      return payload.puzzleId !== undefined
        ? payload.puzzleId
        : payload.puzzleNum !== undefined
          ? payload.puzzleNum
          : 0;
    }
    if (
      h.includes('puzzle') ||
      h.includes('puzzle num') ||
      h === 'puzzle number' ||
      h === 'puzzle #'
    ) {
      return payload.puzzleNum !== undefined
        ? payload.puzzleNum
        : payload.puzzleId !== undefined
          ? payload.puzzleId
          : 0;
    }
    if (h.includes('max')) return payload.maxScore !== undefined ? payload.maxScore : '';
    if (h === 'p1 score' || h === 'p1_score') {
      return payload.p1_score !== undefined && payload.p1_score !== null ? payload.p1_score : '';
    }
    if (h === 'p2 score' || h === 'p2_score') {
      return payload.p2_score !== undefined && payload.p2_score !== null ? payload.p2_score : '';
    }
    if (h === 'score') return payload.score !== undefined ? payload.score : '';
    if (h === 'is live rarity' || h === 'is_live_rarity') {
      return payload.is_live_rarity !== undefined && payload.is_live_rarity !== null
        ? payload.is_live_rarity
        : payload.isLiveRarity !== undefined && payload.isLiveRarity !== null
          ? payload.isLiveRarity
          : '';
    }
    if (h === 'lives per player' || h === 'lives_per_player') {
      return payload.lives_per_player !== undefined && payload.lives_per_player !== null
        ? payload.lives_per_player
        : '';
    }
    if (h.includes('live'))
      return payload.lives !== undefined
        ? payload.lives
        : payload.livesLeft !== undefined
          ? payload.livesLeft
          : '';
    if (h === 'won') return payload.won !== undefined ? payload.won : '';
    if (h === 'outcome reason' || h === 'outcome_reason') {
      return payload.outcome_reason !== undefined && payload.outcome_reason !== null
        ? payload.outcome_reason
        : payload.outcomeReason !== undefined && payload.outcomeReason !== null
          ? payload.outcomeReason
          : '';
    }
    if (h === 'outcome' || h.includes('outcome'))
      return payload.outcome !== undefined ? payload.outcome : '';
    if (h === 'source locale' || h === 'source_locale') {
      return payload.source_locale || payload.sourceLocale || '';
    }
    if (h === 'target locale' || h === 'target_locale') {
      return payload.target_locale || payload.targetLocale || '';
    }
    if (h === 'league id' || h === 'league_id') {
      return scrubEventLeagueId_(payload.league_id || payload.leagueId || '');
    }
    if (h === 'share method' || h === 'share_method') {
      return payload.method || payload.shareMethod || payload.share_method || '';
    }
    if (h === 'share channel' || h === 'share_channel') {
      return payload.shareChannel || payload.share_channel || '';
    }
    if (h === 'share surface' || h === 'share_surface') {
      return payload.share_surface || payload.shareSurface || '';
    }
    if (h === 'join surface' || h === 'join_surface') {
      return payload.join_surface || payload.joinSurface || '';
    }
    if (h === 'surface') {
      return payload.surface !== undefined && payload.surface !== null ? payload.surface : '';
    }
    if (h === 'share url' || h === 'share_url') {
      return scrubEventUrl_(payload.shareUrl || payload.share_url || '');
    }
    if (h === 'locale' || h === 'lang' || h.includes('locale') || h.includes('language'))
      return payload.locale || '';
    if (h.includes('correct'))
      return payload.isCorrect !== undefined
        ? payload.isCorrect
        : payload.correct !== undefined
          ? payload.correct
          : '';
    if (h.includes('guess')) return payload.guess !== undefined ? payload.guess : '';
    if (h === 'slot picks' || h === 'slot_picks') {
      const sp =
        payload.slot_picks !== undefined && payload.slot_picks !== null
          ? payload.slot_picks
          : payload.slotPicks !== undefined && payload.slotPicks !== null
            ? payload.slotPicks
            : '';
      if (!sp) return '';
      if (typeof sp === 'string') return sp;
      try {
        return JSON.stringify(sp);
      } catch (_) {
        return '';
      }
    }
    if (h === 'cta slot' || h === 'cta_slot') {
      return payload.cta_slot !== undefined && payload.cta_slot !== null ? payload.cta_slot : '';
    }
    if (h === 'pick rank' || h === 'pick_rank') {
      return payload.pick_rank !== undefined && payload.pick_rank !== null ? payload.pick_rank : '';
    }
    if (h === 'rec reason' || h === 'rec_reason') {
      return payload.rec_reason !== undefined && payload.rec_reason !== null
        ? payload.rec_reason
        : '';
    }
    if (h.includes('step') || h.includes('slot'))
      return payload.step !== undefined
        ? payload.step
        : payload.slot !== undefined
          ? payload.slot
          : '';
    if (h === 'target status' || h === 'target_status') {
      return payload.target_status !== undefined && payload.target_status !== null
        ? payload.target_status
        : '';
    }
    if (h.includes('target')) return payload.target !== undefined ? payload.target : '';
    if (h === 'consent status' || h === 'consent_status') {
      return payload.consent_status !== undefined && payload.consent_status !== null
        ? payload.consent_status
        : '';
    }
    if (h === 'daily completed' || h === 'daily_completed') {
      return payload.daily_completed !== undefined && payload.daily_completed !== null
        ? payload.daily_completed
        : '';
    }
    if (h === 'sort rank' || h === 'sort_rank') {
      return payload.sort_rank !== undefined && payload.sort_rank !== null ? payload.sort_rank : '';
    }
    if (h === 'card status' || h === 'card_status') {
      return payload.card_status !== undefined && payload.card_status !== null
        ? payload.card_status
        : '';
    }
    if (h === 'days ago' || h === 'days_ago') {
      return payload.days_ago !== undefined && payload.days_ago !== null ? payload.days_ago : '';
    }
    if (h === 'streak') {
      return payload.streak !== undefined && payload.streak !== null ? payload.streak : '';
    }
    if (h === 'is returning player' || h === 'is_returning_player') {
      return payload.is_returning_player !== undefined && payload.is_returning_player !== null
        ? payload.is_returning_player
        : '';
    }
    if (h === 'days since last visit' || h === 'days_since_last_visit') {
      return payload.days_since_last_visit !== undefined && payload.days_since_last_visit !== null
        ? payload.days_since_last_visit
        : payload.daysSinceLastVisit !== undefined && payload.daysSinceLastVisit !== null
          ? payload.daysSinceLastVisit
          : '';
    }
    if (h === 'is returning day' || h === 'is_returning_day') {
      return payload.is_returning_day !== undefined && payload.is_returning_day !== null
        ? payload.is_returning_day
        : payload.isReturningDay !== undefined && payload.isReturningDay !== null
          ? payload.isReturningDay
          : '';
    }
    if (h === 'arcade streak' || h === 'arcade_streak') {
      return payload.arcade_streak !== undefined && payload.arcade_streak !== null
        ? payload.arcade_streak
        : payload.arcadeStreak !== undefined && payload.arcadeStreak !== null
          ? payload.arcadeStreak
          : '';
    }
    if (h === 'challenge result' || h === 'challenge_result') {
      return payload.challenge_result !== undefined && payload.challenge_result !== null
        ? payload.challenge_result
        : payload.challengeResult !== undefined && payload.challengeResult !== null
          ? payload.challengeResult
          : '';
    }
    if (h === 'is auto open' || h === 'is_auto_open') {
      return payload.is_auto_open !== undefined && payload.is_auto_open !== null
        ? payload.is_auto_open
        : '';
    }
    if (h === 'duration ms' || h === 'duration_ms') {
      return payload.duration_ms !== undefined && payload.duration_ms !== null
        ? payload.duration_ms
        : '';
    }
    if (h === 'setting') {
      return payload.setting !== undefined && payload.setting !== null ? payload.setting : '';
    }
    if (h === 'value') {
      return payload.value !== undefined && payload.value !== null ? payload.value : '';
    }
    if (h === 'rarity score' || h === 'rarity_score') {
      return payload.rarity_score !== undefined && payload.rarity_score !== null
        ? payload.rarity_score
        : payload.rarityScore !== undefined && payload.rarityScore !== null
          ? payload.rarityScore
          : '';
    }
    if (h === 'rarity tier' || h === 'rarity_tier') {
      return payload.rarity_tier !== undefined && payload.rarity_tier !== null
        ? payload.rarity_tier
        : payload.rarityTier !== undefined && payload.rarityTier !== null
          ? payload.rarityTier
          : '';
    }
    if (h === 'rarest pick' || h === 'rarest_pick') {
      return payload.rarest_pick !== undefined && payload.rarest_pick !== null
        ? payload.rarest_pick
        : payload.rarestPick !== undefined && payload.rarestPick !== null
          ? payload.rarestPick
          : '';
    }
    if (h === 'display mode' || h === 'display_mode') {
      return payload.display_mode !== undefined && payload.display_mode !== null
        ? payload.display_mode
        : payload.displayMode !== undefined && payload.displayMode !== null
          ? payload.displayMode
          : '';
    }
    if (h === 'league pack' || h === 'league_pack') {
      return payload.league_pack !== undefined && payload.league_pack !== null
        ? payload.league_pack
        : '';
    }
    if (h === 'winner') {
      return payload.winner !== undefined && payload.winner !== null ? payload.winner : '';
    }
    if (h === 'reason') {
      return payload.reason !== undefined && payload.reason !== null ? payload.reason : '';
    }
    if (h === 'round number' || h === 'round_number') {
      return payload.round_number !== undefined && payload.round_number !== null
        ? payload.round_number
        : '';
    }
    if (h === 'is replay' || h === 'is_replay') {
      return payload.is_replay !== undefined && payload.is_replay !== null
        ? payload.is_replay
        : payload.isReplay !== undefined && payload.isReplay !== null
          ? payload.isReplay
          : '';
    }
    if (h === 'tie breaker' || h === 'tie_breaker') {
      return payload.tie_breaker !== undefined && payload.tie_breaker !== null
        ? payload.tie_breaker
        : payload.tieBreaker !== undefined && payload.tieBreaker !== null
          ? payload.tieBreaker
          : '';
    }
    if (h === 'challenger rarity' || h === 'challenger_rarity') {
      return payload.challenger_rarity !== undefined && payload.challenger_rarity !== null
        ? payload.challenger_rarity
        : payload.challengerRarity !== undefined && payload.challengerRarity !== null
          ? payload.challengerRarity
          : '';
    }
    if (h === 'platform') {
      return payload.platform !== undefined && payload.platform !== null ? payload.platform : '';
    }
    if (h === 'install method' || h === 'install_method') {
      return payload.install_method !== undefined && payload.install_method !== null
        ? payload.install_method
        : payload.installMethod !== undefined && payload.installMethod !== null
          ? payload.installMethod
          : '';
    }
    if (h === 'challenge id' || h === 'challenge_id') {
      return payload.challenge_id !== undefined && payload.challenge_id !== null
        ? payload.challenge_id
        : payload.challengeId !== undefined && payload.challengeId !== null
          ? payload.challengeId
          : '';
    }
    if (h === 'parent challenge id' || h === 'parent_challenge_id') {
      return payload.parent_challenge_id !== undefined && payload.parent_challenge_id !== null
        ? payload.parent_challenge_id
        : payload.parentChallengeId !== undefined && payload.parentChallengeId !== null
          ? payload.parentChallengeId
          : '';
    }
    if (h === 'retry after sec' || h === 'retry_after_sec') {
      return payload.retry_after_sec !== undefined && payload.retry_after_sec !== null
        ? payload.retry_after_sec
        : payload.retryAfterSec !== undefined && payload.retryAfterSec !== null
          ? payload.retryAfterSec
          : '';
    }
    if (h === 'retry count' || h === 'retry_count') {
      return payload.retry_count !== undefined && payload.retry_count !== null
        ? payload.retry_count
        : payload.retryCount !== undefined && payload.retryCount !== null
          ? payload.retryCount
          : '';
    }
    if (h === 'entry source' || h === 'entry_source') {
      return payload.entry_source !== undefined && payload.entry_source !== null
        ? payload.entry_source
        : payload.entrySource !== undefined && payload.entrySource !== null
          ? payload.entrySource
          : '';
    }
    if (h === 'ios browser' || h === 'ios_browser') {
      return payload.ios_browser !== undefined && payload.ios_browser !== null
        ? payload.ios_browser
        : payload.iosBrowser !== undefined && payload.iosBrowser !== null
          ? payload.iosBrowser
          : '';
    }
    if (h === 'shot clock seconds' || h === 'shot_clock_seconds') {
      return payload.shot_clock_seconds !== undefined && payload.shot_clock_seconds !== null
        ? payload.shot_clock_seconds
        : payload.shotClockSeconds !== undefined && payload.shotClockSeconds !== null
          ? payload.shotClockSeconds
          : '';
    }
    if (h === 'question count' || h === 'question_count') {
      return payload.question_count !== undefined && payload.question_count !== null
        ? payload.question_count
        : '';
    }
    if (h === 'cached count' || h === 'cached_count') {
      return payload.cached_count !== undefined && payload.cached_count !== null
        ? payload.cached_count
        : '';
    }
    if (h === 'total count' || h === 'total_count') {
      return payload.total_count !== undefined && payload.total_count !== null
        ? payload.total_count
        : '';
    }
    if (h === 'ready') {
      return payload.ready !== undefined && payload.ready !== null ? payload.ready : '';
    }
    if (h === 'trigger source' || h === 'trigger_source') {
      return payload.trigger_source !== undefined && payload.trigger_source !== null
        ? payload.trigger_source
        : '';
    }
    if (h === 'streak freezes remaining' || h === 'streak_freezes_remaining') {
      return payload.streak_freezes_remaining !== undefined &&
        payload.streak_freezes_remaining !== null
        ? payload.streak_freezes_remaining
        : payload.streakFreezesRemaining !== undefined && payload.streakFreezesRemaining !== null
          ? payload.streakFreezesRemaining
          : '';
    }
    if (h.includes('detail') || h.includes('extra')) {
      return scrubEventExtraDetails_(payload.extraDetails || '');
    }
    if (h.includes('utm medium') || h === 'utm_medium' || h === 'medium') {
      return payload.utmMedium || payload.utm_medium || '';
    }
    if (h.includes('utm campaign') || h === 'utm_campaign' || h === 'campaign') {
      return payload.utmCampaign || payload.utm_campaign || '';
    }
    if (h.includes('utm content') || h === 'utm_content' || h === 'content') {
      return payload.utmContent || payload.utm_content || '';
    }
    if (h.includes('utm term') || h === 'utm_term' || h === 'term') {
      return payload.utmTerm || payload.utm_term || '';
    }
    if (h.includes('source') || h.includes('traffic') || h.includes('referrer')) {
      const explicitSource = payload.urlSource || payload.source || payload.trafficSource || '';
      if (explicitSource) return explicitSource;
      if (payload.referrer && !isInternalReferrer_(payload.referrer)) {
        return payload.referrer;
      }
      return '';
    }
    if (h.includes('visitor')) return payload.visitorId || '';
    if (h.includes('session')) return payload.sessionId || '';
    if (h === 'url' || h.includes('page')) return scrubEventUrl_(payload.url || '');
    return '';
  });
}

const PUBLIC_EVENT_URL_LEAGUE_SLUGS_ = {
  'premier-league': true,
  'la-liga': true,
  'champions-league': true,
  'europa-league': true,
  'serie-a': true,
  bundesliga: true,
  'ligue-1': true,
  'world-cup': true,
  mundial: true,
  'copa-do-mundo': true,
  brasileirao: true,
  'copa-libertadores': true,
};

const EVENT_URL_STRIP_KEYS_ = {
  c: true,
  fbclid: true,
  gclid: true,
  ttclid: true,
  twclid: true,
  msclkid: true,
};

function scrubEventLeagueId_(rawLeagueId) {
  if (!rawLeagueId || typeof rawLeagueId !== 'string') return '';
  const trimmed = rawLeagueId.trim();
  if (!trimmed) return '';
  const norm = trimmed.toLowerCase();
  if (PUBLIC_EVENT_URL_LEAGUE_SLUGS_[norm]) return trimmed;
  if (/^[a-z0-9]{6}$/i.test(norm)) return '';
  return trimmed;
}

function scrubEventExtraDetails_(rawDetails) {
  if (!rawDetails || typeof rawDetails !== 'string') return '';
  if (!/league_code\s*:/i.test(rawDetails)) return rawDetails;
  return rawDetails
    .split('|')
    .map((part) => part.trim())
    .filter((part) => part && !/^league_code\s*:/i.test(part))
    .join(' | ');
}

function decodeUrlParamToken_(rawToken) {
  let decoded = rawToken;
  try {
    decoded = decodeURIComponent(rawToken.replace(/\+/g, ' '));
  } catch (_) {}
  return String(decoded || '')
    .trim()
    .toLowerCase();
}

function scrubLeagueParamSegment_(segment) {
  if (!segment) return '';
  const kept = [];
  const parts = segment.split('&');
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    const rawKey = eqIdx >= 0 ? part.slice(0, eqIdx) : part;
    const normKey = decodeUrlParamToken_(rawKey);
    if (EVENT_URL_STRIP_KEYS_[normKey]) {
      continue;
    }
    if (normKey === 'league') {
      const rawVal = eqIdx >= 0 ? part.slice(eqIdx + 1) : '';
      const normVal = decodeUrlParamToken_(rawVal);
      if (!PUBLIC_EVENT_URL_LEAGUE_SLUGS_[normVal]) {
        continue;
      }
    }
    kept.push(part);
  }
  return kept.join('&');
}

function scrubEventUrl_(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const hashIdx = rawUrl.indexOf('#');
  let baseAndQuery = hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
  let hashPart = hashIdx >= 0 ? rawUrl.slice(hashIdx + 1) : '';

  const qIdx = baseAndQuery.indexOf('?');
  let base = qIdx >= 0 ? baseAndQuery.slice(0, qIdx) : baseAndQuery;
  const queryPart = qIdx >= 0 ? baseAndQuery.slice(qIdx + 1) : '';
  base = base.replace(/\/index\.html$/i, '/');
  if (qIdx >= 0) {
    const cleanedQuery = scrubLeagueParamSegment_(queryPart);
    baseAndQuery = cleanedQuery ? base + '?' + cleanedQuery : base;
  } else {
    baseAndQuery = base;
  }

  if (hashPart) {
    const hashParts = hashPart.split('&');
    let hasChallengeHash = false;
    let shouldScrubHash = false;
    for (let i = 0; i < hashParts.length; i++) {
      const part = hashParts[i];
      if (!part) continue;
      const eqIdx = part.indexOf('=');
      const normKey = decodeUrlParamToken_(eqIdx >= 0 ? part.slice(0, eqIdx) : part);
      if (normKey === 'c') {
        hasChallengeHash = true;
        break;
      }
      if (normKey === 'league' || EVENT_URL_STRIP_KEYS_[normKey]) {
        shouldScrubHash = true;
      }
    }
    if (hasChallengeHash) {
      hashPart = '';
    } else if (shouldScrubHash) {
      hashPart = scrubLeagueParamSegment_(hashPart);
    }
  }

  return hashPart ? baseAndQuery + '#' + hashPart : baseAndQuery;
}

/**
 * Normalizes a single sheet header cell value to trimmed lowercase text.
 */
function normalizeHeaderName_(header) {
  return (header || '').toString().trim().toLowerCase();
}

/**
 * Normalizes an array of sheet header cell values to trimmed lowercase strings.
 */
function normalizeHeaderRow_(headers) {
  return headers.map(normalizeHeaderName_);
}

/**
 * Applies standard header styling (bold, dark background, given font color) to a range.
 */
function styleHeaderRange_(range, fontColor) {
  if (!range || !fontColor || typeof range.setFontWeight !== 'function') {
    return range;
  }
  return range.setFontWeight('bold').setBackground('#1c1b1b').setFontColor(fontColor);
}

/**
 * Replaces a summary sheet's contents in place without calling clearContents():
 * 1. Writes the header row and all sanitized data rows in a single setValues() call at row 1, col 1.
 * 2. Trims only excess trailing rows when previousLastRow exceeds the new row count.
 * 3. Styles row 1 via styleHeaderRange_() only when inserting a new sheet or when row 1 headers
 *    do not match the expected headers.
 */
function replaceSummarySheetTable_(doc, sheetName, headers, dataRows, headerFontColor) {
  if (!doc || !sheetName || !Array.isArray(headers) || headers.length === 0) {
    return null;
  }

  let summarySheet = doc.getSheetByName(sheetName);
  let isNewSheet = false;
  if (!summarySheet) {
    summarySheet = doc.insertSheet(sheetName);
    isNewSheet = true;
  }

  const numCols = headers.length;
  const previousLastRow =
    typeof summarySheet.getLastRow === 'function' ? summarySheet.getLastRow() : 0;

  let needsHeaderStyling = isNewSheet || previousLastRow < 1;
  if (!needsHeaderStyling) {
    const existingHeaderGrid = summarySheet.getRange(1, 1, 1, numCols).getValues();
    const existingHeaders =
      Array.isArray(existingHeaderGrid) && Array.isArray(existingHeaderGrid[0])
        ? existingHeaderGrid[0]
        : [];
    for (let c = 0; c < numCols; c++) {
      const existingCell = existingHeaders[c] !== undefined ? String(existingHeaders[c]) : '';
      if (existingCell !== String(headers[c])) {
        needsHeaderStyling = true;
        break;
      }
    }
  }

  const allRows = [sanitizeRow(headers.slice())];
  if (Array.isArray(dataRows) && dataRows.length > 0) {
    for (let i = 0; i < dataRows.length; i++) {
      allRows.push(sanitizeRow(dataRows[i]));
    }
  }

  summarySheet.getRange(1, 1, allRows.length, numCols).setValues(allRows);

  const excessRows = previousLastRow - allRows.length;
  if (excessRows > 0) {
    if (typeof summarySheet.deleteRows === 'function') {
      summarySheet.deleteRows(allRows.length + 1, excessRows);
    } else if (typeof summarySheet.getRange === 'function') {
      const trailingRange = summarySheet.getRange(allRows.length + 1, 1, excessRows, numCols);
      if (typeof trailingRange.clearContent === 'function') {
        trailingRange.clearContent();
      }
    }
  }

  if (needsHeaderStyling && headerFontColor) {
    styleHeaderRange_(summarySheet.getRange(1, 1, 1, numCols), headerFontColor);
  }

  return summarySheet;
}

/**
 * Evaluates whether a single normalized header name matches a declarative column spec.
 */
function matchesHeaderSpec_(h, spec) {
  if (spec.match) {
    return spec.match(h);
  }
  if (spec.excludeExact && spec.excludeExact.includes(h)) {
    return false;
  }
  if (spec.excludeIncludes) {
    for (let i = 0; i < spec.excludeIncludes.length; i++) {
      if (h.includes(spec.excludeIncludes[i])) {
        return false;
      }
    }
  }
  if (spec.exact && spec.exact.includes(h)) {
    return true;
  }
  if (spec.includes) {
    for (let j = 0; j < spec.includes.length; j++) {
      if (h.includes(spec.includes[j])) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns true when any normalized header in the row satisfies the given column spec.
 */
function hasExpectedHeader_(normHeaders, spec) {
  return normHeaders.some((h) => {
    return matchesHeaderSpec_(h, spec);
  });
}

/**
 * Returns true when a header array satisfies all required column specs for the given sheet config.
 */
function hasValidSheetHeaders_(headers, config) {
  if (!Array.isArray(headers)) {
    return false;
  }
  if (typeof config.minCachedLength === 'number') {
    return headers.length >= config.minCachedLength;
  }
  if (headers.length === 0) {
    return false;
  }
  const norm = normalizeHeaderRow_(headers);
  return config.expectedCols.every((col) => {
    return hasExpectedHeader_(norm, col);
  });
}

/**
 * Shared header initialization, caching, and non-destructive column migration helper
 * for array-returning sheet header guards (Events, Feedback, VAR Reviews).
 *
 * Fast-paths cache hits without acquiring LockService. When missing headers must be
 * written, acquires acquireSheetWriteLock_ (unless caller already holds the lock via
 * options.lockHeld or activeSheetWriteLockDepth_), re-reads CacheService and Row 1
 * inside the lock, appends each missing column at most once, and releases only a lock
 * acquired by this call.
 *
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {Object} config
 * @param {(boolean|{lockHeld?: boolean, lockTimeoutMs?: number})=} options
 */
function ensureSheetHeaders_(sheet, config, options) {
  const cachedHeaders = safeCacheGetJson_(config.cacheKey);
  if (hasValidSheetHeaders_(cachedHeaders, config)) {
    return cachedHeaders.slice();
  }

  const callerHoldsLock =
    options === true ||
    Boolean(options && typeof options === 'object' && options.lockHeld) ||
    activeSheetWriteLockDepth_ > 0;
  const lockTimeoutMs =
    options &&
    typeof options === 'object' &&
    typeof options.lockTimeoutMs === 'number' &&
    options.lockTimeoutMs > 0
      ? options.lockTimeoutMs
      : 10000;

  // Unlocked read check: if Row 1 already contains all expected headers, cache & return without locking.
  if (!callerHoldsLock) {
    const initialLastCol = sheet.getLastColumn();
    if (initialLastCol > 0) {
      const existingHeaders = sheet.getRange(1, 1, 1, initialLastCol).getValues()[0];
      const existingNorm = normalizeHeaderRow_(existingHeaders);
      let hasMissing = false;
      for (let i = 0; i < config.expectedCols.length; i++) {
        if (!hasExpectedHeader_(existingNorm, config.expectedCols[i])) {
          hasMissing = true;
          break;
        }
      }
      if (!hasMissing) {
        safeCachePutJson_(config.cacheKey, existingHeaders, SHEET_HEADERS_CACHE_TTL_SECONDS);
        return existingHeaders;
      }
    }
  }

  let lockHandle = null;
  if (!callerHoldsLock) {
    lockHandle = acquireSheetWriteLock_(lockTimeoutMs);
    if (!lockHandle.acquired) {
      throw new Error('Could not acquire sheet write lock for header initialization');
    }
  }

  try {
    // Re-check CacheService inside the lock in case a concurrent writer already migrated headers.
    if (!callerHoldsLock) {
      const lockedCachedHeaders = safeCacheGetJson_(config.cacheKey);
      if (hasValidSheetHeaders_(lockedCachedHeaders, config)) {
        return lockedCachedHeaders.slice();
      }
    }

    const lastCol = sheet.getLastColumn();
    if (lastCol === 0) {
      const initialHeaders = config.defaultHeaders.slice();
      if (typeof sheet.appendRow === 'function') {
        sheet.appendRow(initialHeaders);
      } else {
        sheet.getRange(1, 1, 1, initialHeaders.length).setValues([initialHeaders]);
      }
      styleHeaderRange_(sheet.getRange(1, 1, 1, initialHeaders.length), config.fontColor);
      safeCachePutJson_(config.cacheKey, initialHeaders, SHEET_HEADERS_CACHE_TTL_SECONDS);
      return initialHeaders;
    }

    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    const norm = normalizeHeaderRow_(headers);

    for (let i = 0; i < config.expectedCols.length; i++) {
      if (!hasExpectedHeader_(norm, config.expectedCols[i])) {
        const nextCol = Math.max(sheet.getLastColumn(), headers.length) + 1;
        const singleCell = sheet.getRange(1, nextCol);
        if (singleCell && typeof singleCell.setValue === 'function') {
          singleCell.setValue(config.expectedCols[i].name);
          styleHeaderRange_(singleCell, config.fontColor);
        } else {
          const targetRange = sheet.getRange(1, nextCol, 1, 1);
          if (targetRange && typeof targetRange.setValues === 'function') {
            targetRange.setValues([[config.expectedCols[i].name]]);
          }
          styleHeaderRange_(targetRange, config.fontColor);
        }
        headers.push(config.expectedCols[i].name);
        norm.push(normalizeHeaderName_(config.expectedCols[i].name));
      }
    }

    safeCachePutJson_(config.cacheKey, headers, SHEET_HEADERS_CACHE_TTL_SECONDS);
    return headers;
  } finally {
    if (lockHandle) {
      releaseSheetWriteLock_(lockHandle, 'Sheet headers');
    }
  }
}

const RETURN_HEADER_CONFIG_SENTINEL_ = {};
let cachedEventsSheetHeaderConfig_ = null;

/**
 * Returns the shared Events sheet header schema (cache key, defaultHeaders, expectedCols)
 * used by both ensureEventsHeaders() and the Sheets v4 fast-path append helper.
 */
function getEventsSheetHeaderConfig_() {
  if (!cachedEventsSheetHeaderConfig_) {
    cachedEventsSheetHeaderConfig_ = ensureEventsHeaders(RETURN_HEADER_CONFIG_SENTINEL_);
  }
  return cachedEventsSheetHeaderConfig_;
}

/**
 * Ensures Events sheet headers include all standard and extended event columns without shifting data.
 */
function ensureEventsHeaders(sheet, options) {
  const config = {
    cacheKey: SHEET_HEADERS_CACHE_KEY_EVENTS,
    fontColor: '#ffffff',
    defaultHeaders: [
      'Timestamp',
      'Event Name',
      'Game ID',
      'Puzzle Number',
      'Puzzle ID',
      'Score',
      'Max Score',
      'Lives Left',
      'Won',
      'Outcome',
      'Locale',
      'Is Back In Time',
      'Is Correct',
      'Guess',
      'Step',
      'Target',
      'Extra Details',
      'URL',
      'Visitor ID',
      'Session ID',
      'URL Source',
      'Consent Status',
      'From Game',
      'To Game',
      'Daily Completed',
      'Target Status',
      'Sort Rank',
      'Card Status',
      'Days Ago',
      'Streak',
      'Is Returning Player',
      'UTM Medium',
      'UTM Campaign',
      'Share Method',
      'Share Channel',
      'Share Surface',
      'Share URL',
      'Source Locale',
      'Target Locale',
      'Challenge Result',
      'League ID',
      'Is Auto Open',
      'Duration Ms',
      'Setting',
      'Value',
      'UTM Content',
      'UTM Term',
      'Rarity Score',
      'Rarity Tier',
      'Rarest Pick',
      'Display Mode',
      'League Pack',
      'Lives Per Player',
      'Winner',
      'P1 Score',
      'P2 Score',
      'Reason',
      'Round Number',
      'Solve Time Sec',
      'Challenger Solve Time Sec',
      'Is Replay',
      'Tie Breaker',
      'Challenger Rarity',
      'Outcome Reason',
      'Platform',
      'Install Method',
      'Cached Game Count',
      'Challenge ID',
      'Entry Source',
      'Shot Clock Seconds',
      'First Visit Date',
      'Days Since Last Visit',
      'Is Returning Day',
      'Arcade Streak',
      'Session Games Completed',
      'Question Count',
      'Cached Count',
      'Total Count',
      'Ready',
      'Date Key',
      'Trigger Source',
      'Surface',
      'Slot Picks',
      'Streak Freezes Remaining',
      'Backup Source',
      'Is Live Rarity',
      'Parent Challenge ID',
      'Retry After Sec',
      'Retry Count',
      'CTA Slot',
      'Pick Rank',
      'iOS Browser',
      'Join Surface',
      'Rec Reason',
    ],
    expectedCols: [
      { name: 'Puzzle ID', exact: ['puzzle_id'], includes: ['puzzle id'] },
      {
        name: 'Outcome',
        includes: ['outcome'],
        excludeExact: ['outcome reason', 'outcome_reason'],
      },
      {
        name: 'Locale',
        exact: ['lang'],
        includes: ['locale', 'language'],
        excludeExact: ['source locale', 'source_locale', 'target locale', 'target_locale'],
      },
      {
        name: 'Is Back In Time',
        includes: ['back'],
        excludeExact: ['backup source', 'backup_source'],
      },
      { name: 'Is Correct', includes: ['correct'] },
      { name: 'Guess', includes: ['guess'] },
      {
        name: 'Step',
        includes: ['step', 'slot'],
        excludeExact: ['slot picks', 'slot_picks', 'cta slot', 'cta_slot'],
      },
      {
        name: 'Target',
        includes: ['target'],
        excludeExact: ['target status', 'target_status', 'target locale', 'target_locale'],
      },
      { name: 'Visitor ID', includes: ['visitor'] },
      {
        name: 'Session ID',
        includes: ['session'],
        excludeExact: ['session games completed', 'session_games_completed'],
      },
      {
        name: 'URL Source',
        includes: ['source', 'traffic', 'referrer'],
        excludeExact: [
          'source locale',
          'source_locale',
          'entry source',
          'entry_source',
          'trigger source',
          'trigger_source',
          'backup source',
          'backup_source',
        ],
      },
      { name: 'Consent Status', exact: ['consent status', 'consent_status'] },
      { name: 'From Game', exact: ['from game', 'from_game'] },
      { name: 'To Game', exact: ['to game', 'to_game'] },
      { name: 'Daily Completed', exact: ['daily completed', 'daily_completed'] },
      { name: 'Target Status', exact: ['target status', 'target_status'] },
      { name: 'Sort Rank', exact: ['sort rank', 'sort_rank'] },
      { name: 'Card Status', exact: ['card status', 'card_status'] },
      { name: 'Days Ago', exact: ['days ago', 'days_ago'] },
      { name: 'Streak', exact: ['streak'] },
      { name: 'Is Returning Player', exact: ['is returning player', 'is_returning_player'] },
      { name: 'UTM Medium', exact: ['utm_medium', 'medium'], includes: ['utm medium'] },
      { name: 'UTM Campaign', exact: ['utm_campaign', 'campaign'], includes: ['utm campaign'] },
      { name: 'Share Method', exact: ['share method', 'share_method'] },
      { name: 'Share Channel', exact: ['share channel', 'share_channel'] },
      { name: 'Share Surface', exact: ['share surface', 'share_surface'] },
      { name: 'Share URL', exact: ['share url', 'share_url'] },
      { name: 'Source Locale', exact: ['source locale', 'source_locale'] },
      { name: 'Target Locale', exact: ['target locale', 'target_locale'] },
      { name: 'Challenge Result', exact: ['challenge result', 'challenge_result'] },
      { name: 'League ID', exact: ['league id', 'league_id'] },
      { name: 'Is Auto Open', exact: ['is auto open', 'is_auto_open'] },
      { name: 'Duration Ms', exact: ['duration ms', 'duration_ms'] },
      { name: 'Setting', exact: ['setting'] },
      { name: 'Value', exact: ['value'] },
      { name: 'UTM Content', exact: ['utm_content', 'content'], includes: ['utm content'] },
      { name: 'UTM Term', exact: ['utm_term', 'term'], includes: ['utm term'] },
      { name: 'Rarity Score', exact: ['rarity score', 'rarity_score'] },
      { name: 'Rarity Tier', exact: ['rarity tier', 'rarity_tier'] },
      { name: 'Rarest Pick', exact: ['rarest pick', 'rarest_pick'] },
      { name: 'Display Mode', exact: ['display mode', 'display_mode'] },
      { name: 'League Pack', exact: ['league pack', 'league_pack'] },
      { name: 'Lives Per Player', exact: ['lives per player', 'lives_per_player'] },
      { name: 'Winner', exact: ['winner'] },
      { name: 'P1 Score', exact: ['p1 score', 'p1_score'] },
      { name: 'P2 Score', exact: ['p2 score', 'p2_score'] },
      { name: 'Reason', exact: ['reason'] },
      { name: 'Round Number', exact: ['round number', 'round_number'] },
      { name: 'Solve Time Sec', exact: ['solve time sec', 'solve_time_sec'] },
      {
        name: 'Challenger Solve Time Sec',
        exact: ['challenger solve time sec', 'challenger_solve_time_sec'],
      },
      { name: 'Is Replay', exact: ['is replay', 'is_replay'] },
      { name: 'Tie Breaker', exact: ['tie breaker', 'tie_breaker'] },
      { name: 'Challenger Rarity', exact: ['challenger rarity', 'challenger_rarity'] },
      { name: 'Outcome Reason', exact: ['outcome reason', 'outcome_reason'] },
      { name: 'Platform', exact: ['platform'] },
      { name: 'Install Method', exact: ['install method', 'install_method'] },
      { name: 'Cached Game Count', exact: ['cached game count', 'cached_game_count'] },
      { name: 'Challenge ID', exact: ['challenge id', 'challenge_id'] },
      { name: 'Entry Source', exact: ['entry source', 'entry_source'] },
      { name: 'Shot Clock Seconds', exact: ['shot clock seconds', 'shot_clock_seconds'] },
      { name: 'First Visit Date', exact: ['first visit date', 'first_visit_date'] },
      { name: 'Days Since Last Visit', exact: ['days since last visit', 'days_since_last_visit'] },
      { name: 'Is Returning Day', exact: ['is returning day', 'is_returning_day'] },
      { name: 'Arcade Streak', exact: ['arcade streak', 'arcade_streak'] },
      {
        name: 'Session Games Completed',
        exact: ['session games completed', 'session_games_completed'],
      },
      { name: 'Question Count', exact: ['question count', 'question_count'] },
      { name: 'Cached Count', exact: ['cached count', 'cached_count'] },
      { name: 'Total Count', exact: ['total count', 'total_count'] },
      { name: 'Ready', exact: ['ready'] },
      { name: 'Date Key', exact: ['date key', 'date_key'] },
      { name: 'Trigger Source', exact: ['trigger source', 'trigger_source'] },
      { name: 'Surface', exact: ['surface'] },
      { name: 'Slot Picks', exact: ['slot picks', 'slot_picks'] },
      {
        name: 'Streak Freezes Remaining',
        exact: ['streak freezes remaining', 'streak_freezes_remaining'],
      },
      { name: 'Backup Source', exact: ['backup source', 'backup_source'] },
      { name: 'Is Live Rarity', exact: ['is live rarity', 'is_live_rarity'] },
      { name: 'Parent Challenge ID', exact: ['parent challenge id', 'parent_challenge_id'] },
      { name: 'Retry After Sec', exact: ['retry after sec', 'retry_after_sec'] },
      { name: 'Retry Count', exact: ['retry count', 'retry_count'] },
      { name: 'CTA Slot', exact: ['cta slot', 'cta_slot'] },
      { name: 'Pick Rank', exact: ['pick rank', 'pick_rank'] },
      { name: 'iOS Browser', exact: ['ios browser', 'ios_browser'] },
      { name: 'Join Surface', exact: ['join surface', 'join_surface'] },
      { name: 'Rec Reason', exact: ['rec reason', 'rec_reason'] },
    ],
  };
  if (sheet === RETURN_HEADER_CONFIG_SENTINEL_) {
    return config;
  }
  return ensureSheetHeaders_(sheet, config, options);
}

const FEEDBACK_SHEET_HEADER_CONFIG_ = {
  cacheKey: SHEET_HEADERS_CACHE_KEY_FEEDBACK,
  fontColor: '#ffffff',
  defaultHeaders: [
    'Timestamp',
    'Category',
    'Message',
    'Email',
    'Visitor ID',
    'Session ID',
    'URL',
    'Game ID',
    'Puzzle Number',
    'Puzzle ID',
    'Back in Time',
    'Disputed Guess',
  ],
  expectedCols: [
    { name: 'Visitor ID', includes: ['visitor'] },
    { name: 'Session ID', includes: ['session'] },
    { name: 'Game ID', includes: ['game'] },
    {
      name: 'Puzzle Number',
      includes: ['puzzle'],
      excludeIncludes: ['puzzle id'],
      excludeExact: ['puzzle_id'],
    },
    { name: 'Puzzle ID', exact: ['puzzle_id'], includes: ['puzzle id'] },
    { name: 'Back in Time', includes: ['back'] },
    { name: 'Disputed Guess', includes: ['guess'] },
  ],
};

/**
 * Ensures Feedback sheet headers include Visitor ID, Session ID, and puzzle metadata columns without shifting data.
 */
function ensureFeedbackHeaders(sheet, options) {
  return ensureSheetHeaders_(sheet, FEEDBACK_SHEET_HEADER_CONFIG_, options);
}

/**
 * Ensures VAR Reviews sheet headers include all standard and debugging columns without shifting existing data.
 */
function ensureVarReviewsHeaders(sheet, options) {
  return ensureSheetHeaders_(
    sheet,
    {
      cacheKey: SHEET_HEADERS_CACHE_KEY_VAR_REVIEWS,
      fontColor: '#39ff14',
      minCachedLength: 24,
      defaultHeaders: [
        'Timestamp',
        'Visitor ID',
        'Session ID',
        'Game ID',
        'Puzzle Number',
        'Puzzle ID',
        'Theme',
        'Guessed Player',
        'Decision',
        'Reason',
        'Stat',
        'Fee Amount',
        'Year',
        'From Club',
        'To Club',
        'Goals',
        'Appearances',
        'Nationality',
        'Model Used',
        'Prompt Sent to AI',
        'Full AI Response (Raw JSON)',
        'Full Request Payload',
        'Error / Exception Details',
        'URL',
      ],
      expectedCols: [
        { name: 'Timestamp', includes: ['time', 'date'] },
        { name: 'Visitor ID', includes: ['visitor'] },
        { name: 'Session ID', includes: ['session'] },
        { name: 'Game ID', includes: ['game'] },
        {
          name: 'Puzzle Number',
          match(h) {
            return (h.includes('puzzle') && !h.includes('id')) || h.includes('puzzle num');
          },
        },
        { name: 'Puzzle ID', exact: ['puzzle_id'], includes: ['puzzle id'] },
        { name: 'Theme', includes: ['theme'] },
        { name: 'Guessed Player', includes: ['guess', 'player'] },
        { name: 'Decision', includes: ['decision', 'status'] },
        { name: 'Reason', includes: ['reason', 'explanation'] },
        { name: 'Stat', includes: ['stat'], excludeIncludes: ['status'] },
        { name: 'Fee Amount', includes: ['fee'] },
        { name: 'Year', exact: ['year'] },
        { name: 'From Club', includes: ['from'] },
        { name: 'To Club', exact: ['to', 'to_club'], includes: ['to club'] },
        { name: 'Goals', includes: ['goal'] },
        { name: 'Appearances', includes: ['app'] },
        { name: 'Nationality', includes: ['nation'] },
        { name: 'Model Used', includes: ['model'] },
        { name: 'Prompt Sent to AI', includes: ['prompt'] },
        { name: 'Full AI Response (Raw JSON)', includes: ['response', 'raw'] },
        { name: 'Full Request Payload', includes: ['payload', 'request'] },
        { name: 'Error / Exception Details', includes: ['error', 'exception'] },
        { name: 'URL', exact: ['url'], includes: ['page'] },
      ],
    },
    options
  );
}

/**
 * Maps VAR review details dynamically to sheet headers.
 */
function buildVarReviewsRow(headers, data) {
  return headers.map((header) => {
    const h = (header || '').toString().trim().toLowerCase();
    if (h.includes('time') || h.includes('date')) return data.timestamp || '';
    if (h.includes('visitor')) return data.visitorId || '';
    if (h.includes('session')) return data.sessionId || '';
    if (h.includes('game')) return data.gameId || '';
    if (h.includes('puzzle id') || h === 'puzzle_id' || h === 'puzzle id')
      return data.puzzleId !== undefined
        ? data.puzzleId
        : data.puzzleNum !== undefined
          ? data.puzzleNum
          : 0;
    if (
      h.includes('puzzle') ||
      h.includes('puzzle num') ||
      h === 'puzzle number' ||
      h === 'puzzle #'
    )
      return data.puzzleNum !== undefined
        ? data.puzzleNum
        : data.puzzleId !== undefined
          ? data.puzzleId
          : 0;
    if (h.includes('theme')) return data.theme || '';
    if (h.includes('guess') || h.includes('player')) return data.guess || '';
    if (h.includes('decision') || h.includes('status')) return data.decision || '';
    if (h.includes('reason') || h.includes('explanation')) return data.reason || '';
    if (h === 'stat' || (h.includes('stat') && !h.includes('status'))) return data.stat || '';
    if (h.includes('fee')) return data.fee_amount || 0;
    if (h === 'year') return data.year || '';
    if (h.includes('prompt')) return data.prompt || '';
    if (h.includes('from')) return data.from_club || '';
    if (h.includes('to club') || h === 'to_club' || h === 'to') return data.to_club || '';
    if (h.includes('goal')) return data.goals || 0;
    if (h.includes('app')) return data.appearances || '';
    if (h.includes('nation')) return data.nationality || '';
    if (h.includes('model')) return data.modelUsed || '';
    if (h.includes('response') || h.includes('raw')) return data.rawResponse || '';
    if (h.includes('payload') || h.includes('request')) return data.requestPayload || '';
    if (h.includes('error') || h.includes('exception')) return data.errorDetails || '';
    if (h === 'url' || h.includes('page')) return data.url || '';
    return '';
  });
}

/**
 * Constant-time string comparison over character codes to avoid timing side channels.
 */
function constantTimeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  const lenA = a.length;
  const lenB = b.length;
  const maxLen = Math.max(lenA, lenB);
  let diff = lenA ^ lenB;
  for (let i = 0; i < maxLen; i++) {
    const codeA = i < lenA ? a.charCodeAt(i) : 0;
    const codeB = i < lenB ? b.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0;
}

/**
 * Verifies a caller-supplied adminToken against Script Properties ADMIN_API_TOKEN.
 * Fails closed whenever ADMIN_API_TOKEN is unset/empty or providedToken is invalid.
 */
function isValidAdminToken(providedToken) {
  if (typeof providedToken !== 'string') {
    return false;
  }
  const trimmedProvided = providedToken.trim();
  if (!trimmedProvided) {
    return false;
  }
  const expectedToken = (
    PropertiesService.getScriptProperties().getProperty('ADMIN_API_TOKEN') || ''
  ).trim();
  if (!expectedToken) {
    return false;
  }
  return constantTimeEquals(trimmedProvided, expectedToken);
}

/**
 * Serializes a payload object as a JSON ContentService TextOutput.
 */
function jsonResponse_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}

/**
 * Builds a standardized structured error envelope for Apps Script JSON responses.
 */
function buildErrorEnvelope_(code, message, retryable, extraFields) {
  const envelope = {
    status: 'error',
    code: String(code || 'internal_error'),
    retryable: Boolean(retryable),
    message: String(message || 'Internal error'),
  };
  if (extraFields && typeof extraFields === 'object') {
    const keys = Object.keys(extraFields);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k !== 'status' && k !== 'code' && k !== 'retryable' && k !== 'message') {
        envelope[k] = extraFields[k];
      }
    }
  }
  return envelope;
}

/**
 * Returns a JSON ContentService TextOutput formatted with the standard error envelope.
 */
function errorResponse_(code, message, retryable, extraFields) {
  return jsonResponse_(buildErrorEnvelope_(code, message, retryable, extraFields));
}

/**
 * Returns a retryable lock_timeout error response envelope.
 */
function lockTimeoutResponse_(message, extraFields) {
  return errorResponse_('lock_timeout', message || 'Server busy, please retry', true, extraFields);
}

/**
 * Safely collects configured Script Properties secrets plus any request-level secrets
 * for log and error redaction.
 */
function getConfiguredSecretsForRedaction_(extraSecrets) {
  const secrets = [];
  if (Array.isArray(extraSecrets)) {
    for (let i = 0; i < extraSecrets.length; i++) {
      const val = extraSecrets[i];
      if (typeof val === 'string' && val.trim().length > 0) {
        secrets.push(val.trim());
      }
    }
  }
  try {
    const props = PropertiesService.getScriptProperties();
    if (props && typeof props.getProperty === 'function') {
      const propNames = [
        'ADMIN_API_TOKEN',
        'OUTREACH_API_TOKEN',
        'GEMINI_API_KEY',
        'GIPHY_API_KEY',
      ];
      for (let i = 0; i < propNames.length; i++) {
        const val = (props.getProperty(propNames[i]) || '').trim();
        if (val) {
          secrets.push(val);
        }
      }
    }
  } catch (_) {
    // Ignore PropertiesService errors during error redaction
  }
  return secrets;
}

/**
 * Returns a standard JSON unauthorized response without touching any sheet.
 */
function buildUnauthorizedResponse() {
  return jsonResponse_({
    status: 'error',
    message: 'Unauthorized',
  });
}

const VAR_ALLOWED_GAME_IDS = {
  top_transfers: true,
  transfer_destination: true,
  top_scorers: true,
  club_connect: true,
  player_chain: true,
  passport_fc: true,
  this_and_that: true,
  anyone_but: true,
};

const VAR_MAX_GUESS_LENGTH = 100;
const VAR_MAX_THEME_LENGTH = 200;
const VAR_MAX_CONTEXT_LENGTH = 600;
const VAR_MAX_CONSECUTIVE_GROUNDED_429 = 2;
const VAR_ZERO_LIMIT_QUOTA_RE = /limit:\s*0\b/i;
const VAR_RPM_QUOTA_RE =
  /(?:per[\s_-]*minute|\brpm\b|requests_per_minute|minute_per_project|minute_per_model)/i;
const VAR_DAILY_QUOTA_RE =
  /(?:per[\s_-]*day|\bdaily\b|\brpd\b|requests_per_day|day_per_project|day_per_model)/i;
const VAR_SEARCH_GROUNDING_UNAVAILABLE_RE =
  /(?:google[\s_-]*search|search[\s_-]*grounding|grounding)[^\n]*(?:quota|limit|unavailable|not\s+supported|disabled|billing|permission)/i;
const VAR_GROUNDING_TOOL_BAD_REQUEST_RE =
  /(?:google[\s_-]*search|search[\s_-]*grounding|grounding|\btools\b)/i;
const VAR_GROUNDING_COOLDOWN_TTL_SECONDS = 3600;
const VAR_GROUNDING_TRANSIENT_COOLDOWN_TTL_SECONDS = 300;
const VAR_BILLING_OUTAGE_COOLDOWN_TTL_SECONDS = 300;
const VAR_BILLING_EXHAUSTION_RE =
  /(?:prepayment\s+credits?\s+(?:are\s+)?(?:depleted|exhausted)|billing\s+(?:account\s+)?(?:is\s+)?(?:disabled|suspended|depleted|exhausted|not\s+active)|credits?\s+(?:are\s+)?(?:depleted|exhausted))/i;
const VAR_DEADLINE_MS = 22000;
const VAR_RETRY_BASE_DELAY_MS = 500;
const VAR_RETRY_MAX_DELAY_MS = 4000;
const VAR_RETRY_JITTER_MS = 250;
const VAR_MIN_REMAINING_FOR_NEXT_ATTEMPT_MS = 3000;
const VAR_LOG_MAX_RAW_RESPONSE_CHARS = 8000;
const VAR_LOG_MAX_REQUEST_PAYLOAD_CHARS = 4000;
const VAR_RATE_LIMIT_WINDOW_SEC = 60;
const VAR_VISITOR_MAX_PER_WINDOW = 5;
const VAR_ANON_POOL_MAX_PER_WINDOW = 20;
const VAR_GLOBAL_MAX_PER_WINDOW = 30;
const VAR_GLOBAL_MAX_PER_DAY = 300;
const VAR_RATE_LIMIT_LOCK_TIMEOUT_MS = 3000;
const VAR_DAILY_RL_TTL_SECONDS = 21600; // 6 hours (Apps Script CacheService maximum)
const VAR_DAILY_RL_PROP_KEY = 'VAR_DAILY_RL_STATE';
const VAR_RULING_CACHE_TTL_SECONDS = 21600; // 6 hours (Apps Script CacheService maximum)

/**
 * Validates VAR appeal payload fields against strict allowlists and length bounds.
 */
function validateVarPayload(payload) {
  const gameId = typeof payload.gameId === 'string' ? payload.gameId.trim() : '';
  if (!gameId || !Object.prototype.hasOwnProperty.call(VAR_ALLOWED_GAME_IDS, gameId)) {
    return 'Invalid or unsupported gameId';
  }
  if (typeof payload.guess !== 'string') {
    return 'Missing or invalid guess';
  }
  const sanitizedGuess = sanitizeVarText(payload.guess);
  if (!sanitizedGuess) {
    return 'Missing or invalid guess';
  }
  if (sanitizedGuess.length > VAR_MAX_GUESS_LENGTH) {
    return 'Guess exceeds maximum length of ' + VAR_MAX_GUESS_LENGTH + ' characters';
  }
  if (payload.theme !== undefined && payload.theme !== null) {
    if (typeof payload.theme !== 'string') {
      return 'Invalid theme';
    }
    if (payload.theme.length > VAR_MAX_THEME_LENGTH) {
      return 'Theme exceeds maximum length of ' + VAR_MAX_THEME_LENGTH + ' characters';
    }
  }
  if (payload.context !== undefined && payload.context !== null) {
    if (typeof payload.context !== 'string') {
      return 'Invalid context';
    }
    if (payload.context.length > VAR_MAX_CONTEXT_LENGTH) {
      return 'Context exceeds maximum length of ' + VAR_MAX_CONTEXT_LENGTH + ' characters';
    }
  }
  return null;
}

/**
 * Strictly parses a non-negative integer string from cache/properties.
 * Returns 0 for null/undefined/empty string, or NaN for invalid/negative values.
 */
function parseNonNegativeIntStrict_(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return 0;
  }
  const str = String(raw);
  if (!/^\d+$/.test(str)) {
    return NaN;
  }
  const parsed = parseInt(str, 10);
  if (isNaN(parsed) || parsed < 0) {
    return NaN;
  }
  return parsed;
}

/**
 * Normalizes a VAR guess string for deterministic CacheService deduplication keys.
 */
function normalizeVarGuessForCache_(guess) {
  let str = String(guess || '').replace(/[øØłŁßẞđĐðÐıİæÆœŒþÞ]/g, (ch) => {
    return VAR_NON_DECOMPOSING_LATIN_MAP_[ch] || ch;
  });
  if (typeof str.normalize === 'function') {
    str = str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, '_');
}

/**
 * Normalizes a VAR prompt field (theme or context) for deterministic cache key hashing.
 */
function normalizeVarPromptFieldForCache_(value) {
  if (value === undefined || value === null) {
    return '';
  }
  return String(value).trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Normalizes a requested VAR locale ('en', 'es', 'pt') from payload.lang / payload.locale,
 * supporting regional tags such as 'es-ES' or 'pt-BR' and defaulting safely to 'en'.
 */
function normalizeVarLocale_(rawLocale) {
  if (typeof rawLocale !== 'string') {
    return 'en';
  }
  const primary = rawLocale.trim().toLowerCase().replace(/_/g, '-').split('-')[0];
  if (primary === 'es' || primary === 'pt') {
    return primary;
  }
  return 'en';
}

const VAR_REASON_TEMPLATES_ = {
  service_unavailable: {
    en: 'VAR review service is temporarily unavailable. Please try again shortly.',
    es: 'El servicio de revisión del VAR no está disponible temporalmente. Inténtalo de nuevo en unos instantes.',
    pt: 'O serviço de revisão do VAR está temporariamente indisponível. Tente novamente em breve.',
  },
  rate_limit_window: {
    en: 'Too many VAR appeals in a short period. Please wait a minute and try again.',
    es: 'Demasiadas apelaciones al VAR en poco tiempo. Espera un minuto e inténtalo de nuevo.',
    pt: 'Muitos recursos ao VAR em um curto período. Aguarde um minuto e tente novamente.',
  },
  rate_limit_daily: {
    en: 'Daily VAR review limit reached. Please try again tomorrow.',
    es: 'Se alcanzó el límite diario de revisiones del VAR. Inténtalo de nuevo mañana.',
    pt: 'Limite diário de revisões do VAR atingido. Tente novamente amanhã.',
  },
  var_incomplete: {
    en: 'VAR check could not be completed.',
    es: 'No se pudo completar la revisión del VAR.',
    pt: 'Não foi possível concluir a revisão do VAR.',
  },
  missing_api_key: {
    en: 'VAR review service error: GEMINI_API_KEY is not configured in Script Properties.',
    es: 'Error del servicio de revisión del VAR: GEMINI_API_KEY no está configurada en Script Properties.',
    pt: 'Erro no serviço de revisão do VAR: GEMINI_API_KEY não está configurada em Script Properties.',
  },
  default_accepted: {
    en: 'Appeal accepted after VAR review!',
    es: '¡Apelación aceptada tras la revisión del VAR!',
    pt: 'Recurso aceito após revisão do VAR!',
  },
  default_rejected: {
    en: 'The VAR challenge was rejected and the on-pitch ruling stands.',
    es: 'La apelación al VAR fue rechazada y se mantiene la decisión en el campo.',
    pt: 'O recurso ao VAR foi rejeitado e a decisão de campo foi mantida.',
  },
  tt_no_cutoff: {
    en: 'Unable to verify transfer cutoff threshold from puzzle context.',
    es: 'No se pudo verificar el monto mínimo de traspaso desde el contexto del reto.',
    pt: 'Não foi possível verificar o valor mínimo de transferência a partir do contexto do desafio.',
  },
  tt_no_mode: {
    en: 'Unable to verify top transfers puzzle mode (club or nationality) from context.',
    es: 'No se pudo verificar el modo del reto de traspasos (club o nacionalidad) desde el contexto.',
    pt: 'Não foi possível verificar o modo do desafio de transferências (clube ou nacionalidade) a partir do contexto.',
  },
  tt_no_fee: {
    en: 'Unable to verify an official transfer fee for {guess}.',
    es: 'No se pudo verificar una cifra oficial de traspaso para {guess}.',
    pt: 'Não foi possível verificar um valor oficial de transferência para {guess}.',
  },
  tt_fee_ceiling: {
    en: 'Transfer fee of {fee} for {guess} exceeds the maximum valid transfer fee ceiling (€250M).',
    es: 'La cifra de traspaso de {fee} para {guess} supera el límite máximo válido (€250M).',
    pt: 'O valor de transferência de {fee} para {guess} excede o teto máximo válido (€250M).',
  },
  tt_fee_below_cutoff: {
    en: 'Transfer fee of {fee} for {guess} is below the 10th-place cutoff fee of {cutoff}.',
    es: 'La cifra de traspaso de {fee} para {guess} está por debajo del corte del 10.º puesto ({cutoff}).',
    pt: 'O valor de transferência de {fee} para {guess} está abaixo do corte do 10.º lugar ({cutoff}).',
  },
  tt_missing_clubs: {
    en: 'Unable to verify both selling and buying clubs for {guess}.',
    es: 'No se pudieron verificar tanto el club vendedor como el club comprador de {guess}.',
    pt: 'Não foi possível verificar tanto o clube vendedor quanto o clube comprador de {guess}.',
  },
  tt_self_transfer: {
    en: 'Self-transfer between {fromClub} and {toClub} is not valid.',
    es: 'Un traspaso dentro del mismo club entre {fromClub} y {toClub} no es válido.',
    pt: 'Uma transferência dentro do mesmo clube entre {fromClub} e {toClub} não é válida.',
  },
  tt_dest_mismatch: {
    en: 'Transfer destination club does not match {theme} (club mode requires an incoming signing).',
    es: 'El club de destino no coincide con {theme} (el modo club requiere un fichaje entrante).',
    pt: 'O clube de destino não corresponde a {theme} (o modo clube exige uma contratação de chegada).',
  },
  tt_nat_mismatch: {
    en: 'VAR could not verify that {guess} represents {theme} internationally.',
    es: 'El VAR no pudo verificar que {guess} represente internacionalmente a {theme}.',
    pt: 'O VAR não pôde verificar que {guess} representa {theme} internacionalmente.',
  },
  tt_outgoing_invalid: {
    en: 'Outgoing transfers from {theme} are not valid in club mode.',
    es: 'Las salidas desde {theme} no son válidas en el modo club.',
    pt: 'Transferências de saída do {theme} não são válidas no modo clube.',
  },
  tt_contradictory_clubs: {
    en: 'VAR detected contradictory transfer clubs in the ruling for {guess}.',
    es: 'El VAR detectó clubes de traspaso contradictorios en el dictamen para {guess}.',
    pt: 'O VAR detectou clubes de transferência contraditórios na decisão para {guess}.',
  },
  ts_no_cutoff: {
    en: 'Unable to verify goalscorer cutoff threshold from puzzle context.',
    es: 'No se pudo verificar el mínimo de goles desde el contexto del reto.',
    pt: 'Não foi possível verificar o mínimo de gols a partir do contexto do desafio.',
  },
  ts_no_goals: {
    en: 'Unable to verify a valid goal tally for {guess}.',
    es: 'No se pudo verificar una cifra válida de goles para {guess}.',
    pt: 'Não foi possível verificar uma marca válida de gols para {guess}.',
  },
  ts_ucl_ceiling: {
    en: '{goals} goals exceeds the single-season Champions League record (17 goals).',
    es: '{goals} goles superan el récord de una sola temporada de la Champions League (17 goles).',
    pt: '{goals} gols superam o recorde de uma única temporada da Champions League (17 gols).',
  },
  ts_goals_below_cutoff: {
    en: '{guess} scored {goals} goals, which is below the 10th-place cutoff of {cutoff} goals.',
    es: '{guess} anotó {goals} goles, por debajo del corte del 10.º puesto de {cutoff} goles.',
    pt: '{guess} marcou {goals} gols, abaixo do corte do 10.º lugar de {cutoff} gols.',
  },
  ts_club_mismatch: {
    en: 'VAR could not verify that {guess} scored those goals for {club}.',
    es: 'El VAR no pudo verificar que {guess} anotara esos goles con {club}.',
    pt: 'O VAR não pôde verificar que {guess} marcou esses gols pelo {club}.',
  },
  ts_excluded_comp: {
    en: '{comp} goals do not count for club-span Top Scorers (only domestic top-flight leagues and UEFA main-tournament goals qualify).',
    es: 'Los goles en {comp} no cuentan para Máximos Goleadores por etapa en club (solo cuentan las ligas nacionales de primera división y la fase principal de las competiciones UEFA).',
    pt: 'Gols na {comp} não contam para Artilheiros por período no clube (apenas ligas nacionais da primeira divisão e a fase principal das competições UEFA qualificam).',
  },
  ts_all_comp: {
    en: 'All-competition goal totals do not qualify for club-span Top Scorers (only domestic top-flight leagues and UEFA main-tournament goals count).',
    es: 'Los totales en todas las competiciones no cuentan para Máximos Goleadores por etapa en club (solo cuentan las ligas nacionales de primera división y la fase principal de las competiciones UEFA).',
    pt: 'Totais em todas as competições não qualificam para Artilheiros por período no clube (apenas ligas nacionais da primeira divisão e a fase principal das competições UEFA contam).',
  },
  ts_invalid_window: {
    en: 'Unable to verify valid puzzle year window.',
    es: 'No se pudo verificar un rango de años válido para el reto.',
    pt: 'Não foi possível verificar uma janela de anos válida para o desafio.',
  },
  ts_missing_year: {
    en: 'VAR response is missing a verifiable scoring year within {startY}–{endY}.',
    es: 'A la respuesta del VAR le falta un año goleador verificable dentro de {startY}–{endY}.',
    pt: 'A resposta do VAR não traz um ano verificável de gols entre {startY}–{endY}.',
  },
  ts_year_outside: {
    en: 'Reported scoring year ({year}) falls outside the {startY}–{endY} window.',
    es: 'El año goleador indicado ({year}) queda fuera del período {startY}–{endY}.',
    pt: 'O ano de gols informado ({year}) fica fora da janela {startY}–{endY}.',
  },
  ts_ungrounded_missing_evidence: {
    en: 'Ungrounded VAR response is missing qualifying competition and in-window season evidence for {startY}–{endY}.',
    es: 'La respuesta del VAR sin búsqueda carece de evidencia de competición válida y temporadas dentro de {startY}–{endY}.',
    pt: 'A resposta do VAR sem busca não apresenta evidência de competição válida e temporadas dentro de {startY}–{endY}.',
  },
  ts_full_career: {
    en: 'Cited full-career total lacks an explicit post-{startY} subtotal in qualifying competitions.',
    es: 'El total de toda la carrera citado carece de un subtotal explícito posterior a {startY} en competiciones válidas.',
    pt: 'O total de carreira citado não traz um subtotal explícito pós-{startY} em competições válidas.',
  },
  ts_span_outside: {
    en: 'Cited scoring span ({spStart}–{spEnd}) falls outside the {startY}–{endY} window.',
    es: 'El período goleador citado ({spStart}–{spEnd}) queda fuera de la ventana {startY}–{endY}.',
    pt: 'O período de gols citado ({spStart}–{spEnd}) fica fora da janela {startY}–{endY}.',
  },
  ts_span_before: {
    en: 'Cited career span ({spStart}–{spEnd}) begins before {startY} without an explicit in-window subtotal.',
    es: 'La etapa citada ({spStart}–{spEnd}) comienza antes de {startY} sin un subtotal explícito dentro del período.',
    pt: 'O período citado ({spStart}–{spEnd}) começa antes de {startY} sem um subtotal explícito dentro da janela.',
  },
  ts_span_beyond: {
    en: 'Cited scoring span ({spStart}–{spEnd}) extends beyond {endY}.',
    es: 'El período goleador citado ({spStart}–{spEnd}) se extiende más allá de {endY}.',
    pt: 'O período de gols citado ({spStart}–{spEnd}) vai além de {endY}.',
  },
  ts_pre_start_tenure: {
    en: 'Cited pre-{startY} tenure ({earliest}) without an explicit post-{startY} subtotal or per-season split.',
    es: 'Se citó una etapa anterior a {startY} ({earliest}) sin un subtotal explícito posterior a {startY} ni desglose por temporada.',
    pt: 'Foi citado um período anterior a {startY} ({earliest}) sem um subtotal explícito pós-{startY} ou divisão por temporada.',
  },
  ts_ungrounded_no_comp: {
    en: 'Ungrounded VAR response must explicitly cite qualifying domestic top-flight or UEFA competitions.',
    es: 'La respuesta del VAR sin búsqueda debe citar explícitamente ligas nacionales de primera división o competiciones UEFA válidas.',
    pt: 'A resposta do VAR sem busca deve citar explicitamente ligas nacionais da primeira divisão ou competições UEFA válidas.',
  },
  ts_ungrounded_no_span: {
    en: 'Ungrounded VAR response must include an explicit post-{startY} span or per-season split within {startY}–{endY}.',
    es: 'La respuesta del VAR sin búsqueda debe incluir un período explícito posterior a {startY} o desglose por temporada dentro de {startY}–{endY}.',
    pt: 'A resposta do VAR sem busca deve incluir um período explícito pós-{startY} ou divisão por temporada dentro de {startY}–{endY}.',
  },
  ts_span_fallback: {
    en: 'VAR could not verify that {guess} scored those goals within {startY}–{endY}.',
    es: 'El VAR no pudo verificar que {guess} anotara esos goles entre {startY} y {endY}.',
    pt: 'O VAR não pôde verificar que {guess} marcou esses gols entre {startY} e {endY}.',
  },
  ab_excluded_player: {
    en: '{guess} is the excluded player for this puzzle and cannot be accepted.',
    es: '{guess} es el jugador excluido de este reto y no puede ser aceptado.',
    pt: '{guess} é o jogador excluído deste desafio e não pode ser aceito.',
  },
  ab_invalid_table: {
    en: 'VAR could not verify a valid qualifying table (1-3) for {guess}.',
    es: 'El VAR no pudo verificar una tabla válida (1-3) para {guess}.',
    pt: 'O VAR não pôde verificar uma tabela válida (1-3) para {guess}.',
  },
  pf_mismatch: {
    en: 'VAR could not verify both the required club and nationality for {guess}.',
    es: 'El VAR no pudo verificar tanto el club como la nacionalidad requeridos para {guess}.',
    pt: 'O VAR não pôde verificar tanto o clube quanto a nacionalidade exigidos para {guess}.',
  },
  pc_mismatch: {
    en: 'VAR could not verify all required club and nationality appearances for {guess}.',
    es: 'El VAR no pudo verificar todas las apariciones requeridas en clubes y selección para {guess}.',
    pt: 'O VAR não pôde verificar todas as passagens exigidas por clubes e seleção para {guess}.',
  },
  cc_need_5_players: {
    en: 'VAR requires all 5 puzzle players to verify a Club Connect appeal.',
    es: 'El VAR requiere los 5 jugadores del reto para verificar una apelación de Club Connect.',
    pt: 'O VAR exige todos os 5 jogadores do desafio para verificar um recurso de Club Connect.',
  },
  cc_club_mismatch: {
    en: 'VAR could not verify that {guess} matches all 5 puzzle players.',
    es: 'El VAR no pudo verificar que {guess} coincida con los 5 jugadores del reto.',
    pt: 'O VAR não pôde verificar que {guess} corresponde aos 5 jogadores do desafio.',
  },
  cc_not_all_verified: {
    en: 'Not all 5 puzzle players could be verified for {guess}.',
    es: 'No se pudieron verificar los 5 jugadores del reto para {guess}.',
    pt: 'Não foi possível verificar todos os 5 jogadores do desafio para {guess}.',
  },
  td_club_mismatch: {
    en: 'VAR could not verify the transfer from {guess} to {destClub}.',
    es: 'El VAR no pudo verificar el traspaso de {guess} a {destClub}.',
    pt: 'O VAR não pôde verificar a transferência de {guess} para {destClub}.',
  },
  td_self_transfer: {
    en: 'Self-transfers within the same club are not valid in Transfer Destination.',
    es: 'Los traspasos dentro del mismo club no son válidos en Destino de Traspaso.',
    pt: 'Transferências dentro do mesmo clube não são válidas em Destino da Transferência.',
  },
  td_year_mismatch: {
    en: 'VAR could not verify that the transfer occurred in {year}.',
    es: 'El VAR no pudo verificar que el traspaso ocurriera en {year}.',
    pt: 'O VAR não pôde verificar que a transferência ocorreu em {year}.',
  },
  td_loan_or_free: {
    en: 'Only paid permanent senior transfers qualify in Transfer Destination (loans and free transfers are excluded).',
    es: 'Solo cuentan traspasos definitivos con coste del primer equipo en Destino de Traspaso (se excluyen cesiones y fichajes libres).',
    pt: 'Apenas transferências definitivas pagas no profissional qualificam em Destino da Transferência (empréstimos e transferências livres são excluídos).',
  },
  tat_missing_evidence: {
    en: 'VAR could not verify factual career evidence for both statements.',
    es: 'El VAR no pudo verificar evidencia factual de carrera para ambas afirmaciones.',
    pt: 'O VAR não pôde verificar evidências factuais de carreira para ambas as afirmações.',
  },
};

/**
 * Formats a deterministic VAR guard/error/fallback reason in the requested locale ('en', 'es', 'pt').
 */
function formatVarReason_(locale, code, params) {
  const loc = normalizeVarLocale_(locale);
  const entry = VAR_REASON_TEMPLATES_[code];
  if (!entry) {
    return '';
  }
  let template = entry[loc] || entry.en || '';
  if (params && typeof params === 'object') {
    for (const key in params) {
      if (Object.prototype.hasOwnProperty.call(params, key)) {
        const val = params[key] !== undefined && params[key] !== null ? String(params[key]) : '';
        template = template.split('{' + key + '}').join(val);
      }
    }
  }
  return template;
}

/**
 * Sets both localized varResult.reason and canonical English varResult.reason_en from a reason code.
 */
function setVarGuardReason_(varResult, locale, code, params) {
  varResult.reason = formatVarReason_(locale, code, params);
  varResult.reason_en = formatVarReason_('en', code, params);
}

/**
 * Builds a CacheService key for deduplicating repeated VAR appeals on the same
 * (locale, gameId, puzzleId, normalizedGuess, normalizedTheme, normalizedContext).
 * Binds locale, theme, and context via a truncated SHA-256 digest of a JSON-serialized
 * tuple so differing prompt inputs or locales never collide in shared ScriptCache while
 * staying safely below Apps Script's 250-character key limit.
 * Returns null if gameId is empty, puzzleId is absent/zero, or guess is empty.
 */
function buildVarRulingCacheKey_(gameId, puzzleId, guess, theme, context, structuredOpts, locale) {
  const varLocale = normalizeVarLocale_(
    locale !== undefined
      ? locale
      : structuredOpts && typeof structuredOpts === 'object'
        ? structuredOpts.locale
        : 'en'
  );
  const cleanGameId =
    typeof gameId === 'string'
      ? gameId
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, '')
          .slice(0, 32)
      : '';
  if (!cleanGameId) {
    return null;
  }
  if (puzzleId === undefined || puzzleId === null) {
    return null;
  }
  const puzzleKey = String(puzzleId)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 48);
  if (!puzzleKey || puzzleKey === '0') {
    return null;
  }
  const normGuess = normalizeVarGuessForCache_(guess).slice(0, 100);
  if (!normGuess) {
    return null;
  }
  const promptFields = [
    varLocale,
    normalizeVarPromptFieldForCache_(theme),
    normalizeVarPromptFieldForCache_(context),
  ];
  if (structuredOpts && typeof structuredOpts === 'object') {
    let hasStructured = false;
    const sPlayers = Array.isArray(structuredOpts.players) ? structuredOpts.players : [];
    const sClubs = Array.isArray(structuredOpts.clubs) ? structuredOpts.clubs : [];
    const sDest = structuredOpts.destination_club
      ? normalizeVarPromptFieldForCache_(structuredOpts.destination_club)
      : '';
    const sYear = structuredOpts.transfer_year
      ? normalizeVarPromptFieldForCache_(structuredOpts.transfer_year)
      : '';
    const sRevealed =
      typeof structuredOpts.revealedCount === 'number' && structuredOpts.revealedCount > 0
        ? structuredOpts.revealedCount
        : 0;
    const sCutoffFee =
      typeof structuredOpts.cutoff_fee === 'number' &&
      Number.isFinite(structuredOpts.cutoff_fee) &&
      structuredOpts.cutoff_fee > 0
        ? Math.round(structuredOpts.cutoff_fee)
        : 0;
    if (
      sPlayers.length > 0 ||
      sClubs.length > 0 ||
      sDest ||
      sYear ||
      sRevealed > 0 ||
      sCutoffFee > 0
    ) {
      hasStructured = true;
    }
    if (hasStructured) {
      promptFields.push(
        sPlayers.map(normalizeVarPromptFieldForCache_),
        sRevealed,
        sClubs.map(normalizeVarPromptFieldForCache_),
        sDest,
        sYear
      );
      if (sCutoffFee > 0) {
        promptFields.push(sCutoffFee);
      }
    }
  }
  const canonicalPromptInput = JSON.stringify(promptFields);
  const promptHash = computeSha256Hex_(canonicalPromptInput).slice(0, 32);
  return (
    'var_ruling_v3_' +
    varLocale +
    '_' +
    cleanGameId +
    '_' +
    puzzleKey +
    '_' +
    normGuess +
    '_' +
    promptHash
  );
}

/**
 * Atomically enforces per-visitor, anonymous-pool, global per-minute, and global
 * UTC-daily rate limits for VAR checks under LockService.getScriptLock().
 * Persists the daily counter in Script Properties alongside ScriptCache so
 * 6-hour CacheService TTL/eviction cannot reset the daily budget.
 * Fails closed ({ allowed: false, scope: 'error', retryAfterSec: 0 }) if
 * LockService or CacheService is unavailable, lock acquisition times out,
 * counters are corrupted, or any exception occurs.
 * Returns { allowed: boolean, scope?: string, retryAfterSec?: number }.
 */
function checkAndIncrementVarRateLimit(visitorId, sessionId, varClientToken) {
  let lock = null;
  let lockAcquired = false;
  try {
    if (
      typeof CacheService === 'undefined' ||
      !CacheService ||
      typeof CacheService.getScriptCache !== 'function'
    ) {
      return { allowed: false, scope: 'error', retryAfterSec: 0 };
    }
    if (
      typeof LockService === 'undefined' ||
      !LockService ||
      typeof LockService.getScriptLock !== 'function'
    ) {
      return { allowed: false, scope: 'error', retryAfterSec: 0 };
    }

    const cache = CacheService.getScriptCache();
    const canReadCache = Boolean(
      cache && (typeof cache.getAll === 'function' || typeof cache.get === 'function')
    );
    const canWriteCache = Boolean(cache && typeof cache.put === 'function');
    if (!canReadCache || !canWriteCache) {
      return { allowed: false, scope: 'error', retryAfterSec: 0 };
    }

    const nowMs = Date.now();
    const windowMs = VAR_RATE_LIMIT_WINDOW_SEC * 1000;
    const bucket = Math.floor(nowMs / windowMs);
    const retryAfterSec = Math.max(1, Math.ceil(((bucket + 1) * windowMs - nowMs) / 1000));
    const utcDay = new Date(nowMs).toISOString().slice(0, 10);
    const cleanVisitor =
      typeof visitorId === 'string'
        ? visitorId
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 64)
        : '';
    const cleanSession =
      typeof sessionId === 'string'
        ? sessionId
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 64)
        : '';
    const cleanToken =
      typeof varClientToken === 'string'
        ? varClientToken
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 64)
        : '';
    const isAnonymous = !cleanVisitor && !cleanSession;
    const actorKey = cleanVisitor || cleanSession || (cleanToken ? 'anon_' + cleanToken : 'anon');

    const visitorCacheKey = 'var_rl_v_' + bucket + '_' + actorKey;
    const anonPoolCacheKey = 'var_rl_anon_pool_' + bucket;
    const globalCacheKey = 'var_rl_g_' + bucket;
    const dailyCacheKey = 'var_rl_d_' + utcDay;
    const readKeys = isAnonymous
      ? [visitorCacheKey, anonPoolCacheKey, globalCacheKey, dailyCacheKey]
      : [visitorCacheKey, globalCacheKey, dailyCacheKey];

    lock = LockService.getScriptLock();
    if (
      !lock ||
      typeof lock.tryLock !== 'function' ||
      !lock.tryLock(VAR_RATE_LIMIT_LOCK_TIMEOUT_MS)
    ) {
      return { allowed: false, scope: 'error', retryAfterSec: 0 };
    }
    lockAcquired = true;

    let cachedValues;
    if (typeof cache.getAll === 'function') {
      cachedValues = cache.getAll(readKeys);
      if (!cachedValues || typeof cachedValues !== 'object') {
        return { allowed: false, scope: 'error', retryAfterSec: 0 };
      }
    } else {
      cachedValues = {};
      for (let i = 0; i < readKeys.length; i++) {
        cachedValues[readKeys[i]] = cache.get(readKeys[i]);
      }
    }

    const visitorCount = parseNonNegativeIntStrict_(cachedValues[visitorCacheKey]);
    const anonPoolCount = isAnonymous
      ? parseNonNegativeIntStrict_(cachedValues[anonPoolCacheKey])
      : 0;
    const globalCount = parseNonNegativeIntStrict_(cachedValues[globalCacheKey]);
    const cacheDailyCount = parseNonNegativeIntStrict_(cachedValues[dailyCacheKey]);

    if (
      isNaN(visitorCount) ||
      isNaN(anonPoolCount) ||
      isNaN(globalCount) ||
      isNaN(cacheDailyCount)
    ) {
      return { allowed: false, scope: 'error', retryAfterSec: 0 };
    }

    let dailyCap = VAR_GLOBAL_MAX_PER_DAY;
    let propDailyCount = 0;
    let scriptProps = null;
    if (
      typeof PropertiesService !== 'undefined' &&
      PropertiesService &&
      typeof PropertiesService.getScriptProperties === 'function'
    ) {
      scriptProps = PropertiesService.getScriptProperties();
      if (scriptProps) {
        let configuredDailyCap = null;
        let rawDailyProp = null;
        if (typeof scriptProps.getProperties === 'function') {
          const allProps = scriptProps.getProperties();
          if (!allProps || typeof allProps !== 'object') {
            return { allowed: false, scope: 'error', retryAfterSec: 0 };
          }
          configuredDailyCap = Object.prototype.hasOwnProperty.call(
            allProps,
            'VAR_GLOBAL_MAX_PER_DAY'
          )
            ? allProps.VAR_GLOBAL_MAX_PER_DAY
            : null;
          rawDailyProp = Object.prototype.hasOwnProperty.call(allProps, VAR_DAILY_RL_PROP_KEY)
            ? allProps[VAR_DAILY_RL_PROP_KEY]
            : null;
        } else if (typeof scriptProps.getProperty === 'function') {
          configuredDailyCap = scriptProps.getProperty('VAR_GLOBAL_MAX_PER_DAY');
          rawDailyProp = scriptProps.getProperty(VAR_DAILY_RL_PROP_KEY);
        }

        if (
          configuredDailyCap !== null &&
          configuredDailyCap !== undefined &&
          String(configuredDailyCap).trim() !== ''
        ) {
          const parsedCap = parseNonNegativeIntStrict_(String(configuredDailyCap).trim());
          if (!isNaN(parsedCap) && parsedCap > 0) {
            dailyCap = parsedCap;
          }
        }
        if (rawDailyProp !== null && rawDailyProp !== undefined && rawDailyProp !== '') {
          const parsedDailyProp = JSON.parse(rawDailyProp);
          if (!parsedDailyProp || typeof parsedDailyProp !== 'object') {
            return { allowed: false, scope: 'error', retryAfterSec: 0 };
          }
          if (parsedDailyProp.day === utcDay) {
            const parsedPropCount = parseNonNegativeIntStrict_(parsedDailyProp.count);
            if (isNaN(parsedPropCount)) {
              return { allowed: false, scope: 'error', retryAfterSec: 0 };
            }
            propDailyCount = parsedPropCount;
          }
        }
      }
    }

    const dailyCount = Math.max(cacheDailyCount, propDailyCount);

    if (visitorCount >= VAR_VISITOR_MAX_PER_WINDOW) {
      return { allowed: false, scope: 'visitor', retryAfterSec: retryAfterSec };
    }
    if (isAnonymous && anonPoolCount >= VAR_ANON_POOL_MAX_PER_WINDOW) {
      return { allowed: false, scope: 'anon_pool', retryAfterSec: retryAfterSec };
    }
    if (globalCount >= VAR_GLOBAL_MAX_PER_WINDOW) {
      return { allowed: false, scope: 'global', retryAfterSec: retryAfterSec };
    }
    if (dailyCount >= dailyCap) {
      return { allowed: false, scope: 'daily', retryAfterSec: 0 };
    }

    const ttl = VAR_RATE_LIMIT_WINDOW_SEC + 5;
    const nextDailyCount = dailyCount + 1;
    const minuteCounters = {};
    minuteCounters[visitorCacheKey] = String(visitorCount + 1);
    if (isAnonymous) {
      minuteCounters[anonPoolCacheKey] = String(anonPoolCount + 1);
    }
    minuteCounters[globalCacheKey] = String(globalCount + 1);

    if (typeof cache.putAll === 'function') {
      cache.putAll(minuteCounters, ttl);
    } else {
      cache.put(visitorCacheKey, String(visitorCount + 1), ttl);
      if (isAnonymous) {
        cache.put(anonPoolCacheKey, String(anonPoolCount + 1), ttl);
      }
      cache.put(globalCacheKey, String(globalCount + 1), ttl);
    }
    cache.put(dailyCacheKey, String(nextDailyCount), VAR_DAILY_RL_TTL_SECONDS);

    if (scriptProps && typeof scriptProps.setProperty === 'function') {
      scriptProps.setProperty(
        VAR_DAILY_RL_PROP_KEY,
        JSON.stringify({
          day: utcDay,
          count: nextDailyCount,
        })
      );
    }

    return { allowed: true };
  } catch (rlErr) {
    console.warn('VAR rate limit failed closed:', rlErr);
    return { allowed: false, scope: 'error', retryAfterSec: 0 };
  } finally {
    if (lock && lockAcquired) {
      try {
        lock.releaseLock();
      } catch (releaseErr) {
        console.warn('VAR rate limit lock release failed:', releaseErr);
      }
    }
  }
}

const ANALYTICS_BATCH_MAX_EVENTS = 50;
const ANALYTICS_BATCH_LOCK_TIMEOUT_MS = 10000;
const SYNTHETIC_TEST_OC_ID_RE_ = /^oc_err[a-z0-9_-]*$/i;
const SYNTHETIC_TEST_OC_URL_RE_ = /(?:[?&])oc=oc_err[a-z0-9_-]*(?:&|#|$)/i;
const LOCALHOST_URL_RE_ =
  /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|::1)(?::\d+)?(?:\/|$|\?|#)/i;

function isSyntheticTestAnalyticsUrl_(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  const lower = rawUrl.toLowerCase();
  if (SYNTHETIC_TEST_OC_URL_RE_.test(lower)) return true;
  if (lower.includes('%')) {
    try {
      const decoded = decodeURIComponent(lower);
      if (SYNTHETIC_TEST_OC_URL_RE_.test(decoded)) return true;
    } catch (_) {
      // Ignore malformed URI sequences
    }
  }
  return false;
}

function isSyntheticTestPayload_(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  if (
    payload.isTest === true ||
    payload.testMode === true ||
    payload.disableWebhookDispatch === true ||
    payload.synthetic === true
  ) {
    return true;
  }
  const directChallengeIds = [payload.challengeId, payload.challenge_id, payload.id];
  for (let i = 0; i < directChallengeIds.length; i++) {
    const cid = directChallengeIds[i];
    if (typeof cid === 'string' && SYNTHETIC_TEST_OC_ID_RE_.test(cid.trim())) {
      return true;
    }
  }
  if (payload.params && typeof payload.params === 'object' && !Array.isArray(payload.params)) {
    const p = payload.params;
    if (
      p.isTest === true ||
      p.testMode === true ||
      p.disableWebhookDispatch === true ||
      p.synthetic === true
    ) {
      return true;
    }
    const paramChallengeIds = [p.challengeId, p.challenge_id];
    for (let j = 0; j < paramChallengeIds.length; j++) {
      const pcid = paramChallengeIds[j];
      if (typeof pcid === 'string' && SYNTHETIC_TEST_OC_ID_RE_.test(pcid.trim())) {
        return true;
      }
    }
  }
  return false;
}

function isValidProductionAnalyticsUrl_(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  const lower = rawUrl.toLowerCase();
  return (
    lower.includes('playmaker.best') &&
    !lower.includes('/templates/') &&
    !lower.includes('_template.html') &&
    !isSyntheticTestAnalyticsUrl_(lower)
  );
}

/**
 * Normalizes a sheet name into a safe lowercase key segment for ScriptCache
 * per-sheet maintenance write-freeze flags.
 */
function normalizeMaintenanceWriteFreezeSheetKey_(sheetName) {
  const normalized = String(sheetName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return normalized || 'unknown';
}

/**
 * Returns the ScriptCache key used to store the maintenance write-freeze flag
 * for a given sheet tab. Preserves the legacy key for 'Events'.
 */
function getSheetMaintenanceWriteFreezeCacheKey_(sheetName) {
  const normalized = normalizeMaintenanceWriteFreezeSheetKey_(sheetName);
  if (normalized === 'events') {
    return EVENTS_MAINTENANCE_WRITE_FREEZE_CACHE_KEY;
  }
  return normalized + SHEET_MAINTENANCE_WRITE_FREEZE_CACHE_KEY_SUFFIX;
}

/**
 * Sets a bounded ScriptCache maintenance write-freeze flag for the target sheet so
 * lock-free Sheets v4 appends fall back to the locked SpreadsheetApp path while
 * in-place maintenance (retention pruning, compaction, or cleanup) is running.
 */
function setSheetMaintenanceWriteFreeze_(sheetName, reason, ttlSeconds, nowMsOverride) {
  if (!sheetName) {
    return false;
  }
  const ttl =
    typeof ttlSeconds === 'number' && Number.isFinite(ttlSeconds) && ttlSeconds > 0
      ? Math.min(Math.floor(ttlSeconds), SHEET_MAINTENANCE_WRITE_FREEZE_TTL_SECONDS)
      : SHEET_MAINTENANCE_WRITE_FREEZE_TTL_SECONDS;
  const nowMs =
    typeof nowMsOverride === 'number' && Number.isFinite(nowMsOverride)
      ? nowMsOverride
      : Date.now();
  return safeCachePutJson_(
    getSheetMaintenanceWriteFreezeCacheKey_(sheetName),
    {
      active: true,
      sheetName: String(sheetName),
      reason: String(reason || 'maintenance'),
      startedAtMs: nowMs,
      expiresAtMs: nowMs + ttl * 1000,
    },
    ttl
  );
}

/**
 * Clears the per-sheet maintenance write-freeze flag from ScriptCache.
 */
function clearSheetMaintenanceWriteFreeze_(sheetName) {
  if (!sheetName) {
    return;
  }
  safeCacheRemoveKeys_([getSheetMaintenanceWriteFreezeCacheKey_(sheetName)]);
}

/**
 * Returns true when a non-expired maintenance write-freeze flag is active for sheetName.
 */
function isSheetMaintenanceWriteFreezeActive_(sheetName) {
  if (!sheetName) {
    return false;
  }
  const freeze = safeCacheGetJson_(getSheetMaintenanceWriteFreezeCacheKey_(sheetName));
  if (!freeze || typeof freeze !== 'object' || freeze.active !== true) {
    return false;
  }
  if (
    typeof freeze.expiresAtMs === 'number' &&
    Number.isFinite(freeze.expiresAtMs) &&
    Date.now() >= freeze.expiresAtMs
  ) {
    return false;
  }
  return true;
}

/**
 * Runs a maintenance callback while holding an active per-sheet ScriptCache
 * write-freeze (bounded 360s TTL), waiting a short configurable drain delay so
 * in-flight lock-free Sheets v4 appends settle before snapshot reads, flushing
 * SpreadsheetApp via safeSpreadsheetFlush_, and always clearing the freeze in
 * finally before DocumentLock is released.
 *
 * @param {string} sheetName
 * @param {Function} workFn
 * @param {{
 *   reason?: string,
 *   ttlSeconds?: number,
 *   drainMs?: number,
 *   sleepFn?: Function,
 *   timer?: { isExpired?: Function, remainingMs?: Function },
 *   flushLabel?: string
 * }=} options
 */
function withSheetMaintenanceWriteFreeze_(sheetName, workFn, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const reason = opts.reason || 'sheet_maintenance';
  const ttlSeconds = opts.ttlSeconds;
  const drainMs =
    typeof opts.drainMs === 'number' && Number.isFinite(opts.drainMs) && opts.drainMs >= 0
      ? Math.floor(opts.drainMs)
      : SHEET_MAINTENANCE_WRITE_FREEZE_DRAIN_MS;
  const sleepFn =
    typeof opts.sleepFn === 'function'
      ? opts.sleepFn
      : typeof Utilities !== 'undefined' && Utilities && typeof Utilities.sleep === 'function'
        ? (ms) => Utilities.sleep(ms)
        : null;
  const flushLabel = opts.flushLabel || String(sheetName || 'Sheet') + ' maintenance';

  const freezeNowMs = Date.now();
  setSheetMaintenanceWriteFreeze_(sheetName, reason, ttlSeconds, freezeNowMs);
  try {
    let effectiveDrainMs = drainMs;
    if (opts.timer) {
      if (
        typeof opts.timer.startedAt === 'number' &&
        typeof opts.timer.maxMs === 'number' &&
        Number.isFinite(opts.timer.startedAt) &&
        Number.isFinite(opts.timer.maxMs)
      ) {
        const remaining = Math.max(0, opts.timer.maxMs - (freezeNowMs - opts.timer.startedAt));
        effectiveDrainMs = Math.min(effectiveDrainMs, Math.floor(remaining));
      } else if (typeof opts.timer.isExpired === 'function' && opts.timer.isExpired()) {
        effectiveDrainMs = 0;
      }
    }
    if (effectiveDrainMs > 0 && sleepFn) {
      sleepFn(effectiveDrainMs);
    }
    return workFn();
  } finally {
    try {
      safeSpreadsheetFlush_(flushLabel);
    } finally {
      clearSheetMaintenanceWriteFreeze_(sheetName);
    }
  }
}

/**
 * Backwards-compatible Events-specific maintenance write-freeze aliases.
 */
function setEventsMaintenanceWriteFreeze_(reason, ttlSeconds) {
  return setSheetMaintenanceWriteFreeze_('Events', reason, ttlSeconds);
}

function clearEventsMaintenanceWriteFreeze_() {
  return clearSheetMaintenanceWriteFreeze_('Events');
}

function isEventsMaintenanceWriteFreezeActive_() {
  return isSheetMaintenanceWriteFreezeActive_('Events');
}

/**
 * Shared lock-free Sheets API v4 append helper with cold-cache Row 1 header warming
 * and schema validation against headerConfig.expectedCols.
 * Returns { ok: true, written } on success, or { ok: false, written: 0 } so callers
 * can fall back to SpreadsheetApp + ensure*Headers() without dropping rows.
 */
function tryAppendRowsViaSheetsV4_(sheetName, headerConfig, buildRowsFn, logLabel) {
  if (isSheetMaintenanceWriteFreezeActive_(sheetName)) {
    return { ok: false, written: 0 };
  }
  if (!hasSheetsValuesMethod_('append')) {
    return { ok: false, written: 0 };
  }
  const persistedSpreadsheetId = getPersistedSpreadsheetId_();
  if (!persistedSpreadsheetId) {
    return { ok: false, written: 0 };
  }

  let headers = safeCacheGetJson_(headerConfig.cacheKey);
  if (!hasValidSheetHeaders_(headers, headerConfig)) {
    headers = null;
    if (hasSheetsValuesMethod_('get')) {
      try {
        const headerRes = Sheets.Spreadsheets.Values.get(
          persistedSpreadsheetId,
          "'" + sheetName + "'!1:1"
        );
        const fetchedHeaders =
          headerRes && Array.isArray(headerRes.values) && Array.isArray(headerRes.values[0])
            ? headerRes.values[0]
            : null;
        if (hasValidSheetHeaders_(fetchedHeaders, headerConfig)) {
          headers = fetchedHeaders;
          safeCachePutJson_(headerConfig.cacheKey, headers, SHEET_HEADERS_CACHE_TTL_SECONDS);
        }
      } catch (sheetsHeaderErr) {
        console.warn(
          'Sheets v4 header fetch failed for ' + sheetName + '; falling back to SpreadsheetApp:',
          sheetsHeaderErr
        );
        return { ok: false, written: 0 };
      }
    }
  }

  if (!hasValidSheetHeaders_(headers, headerConfig)) {
    return { ok: false, written: 0 };
  }

  try {
    const rows = buildRowsFn(headers);
    if (!Array.isArray(rows) || rows.length === 0) {
      return { ok: false, written: 0 };
    }
    Sheets.Spreadsheets.Values.append(
      { values: rows },
      persistedSpreadsheetId,
      "'" + sheetName + "'!A1",
      { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' }
    );
    return { ok: true, written: rows.length };
  } catch (sheetsFastErr) {
    console.warn(
      'Sheets v4 ' +
        (logLabel || 'fast append') +
        ' failed for ' +
        sheetName +
        '; falling back to SpreadsheetApp:',
      sheetsFastErr
    );
    return { ok: false, written: 0 };
  }
}

function handleAnalyticsBatch_(payload) {
  if (!Array.isArray(payload.events)) {
    return jsonResponse_({ status: 'error', message: 'Invalid analytics_batch payload' });
  }

  if (isSyntheticTestPayload_(payload)) {
    return jsonResponse_({ status: 'ignored', written: 0, reason: 'Synthetic test traffic' });
  }

  const cappedEvents = payload.events.slice(0, ANALYTICS_BATCH_MAX_EVENTS);
  const validEvents = [];
  for (let i = 0; i < cappedEvents.length; i++) {
    const item = cappedEvents[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if (isSyntheticTestPayload_(item)) continue;
    if (!isValidProductionAnalyticsUrl_(item.url)) continue;
    validEvents.push(item);
  }

  if (validEvents.length === 0) {
    return jsonResponse_({ status: 'ignored', written: 0, reason: 'No valid production events' });
  }

  const now = new Date();
  const fastResult = tryAppendRowsViaSheetsV4_(
    'Events',
    getEventsSheetHeaderConfig_(),
    (eventHeaders) =>
      validEvents.map((item) => {
        const eventTimestamp = resolveEventTimestamp(item.timestamp, now, item.eventName);
        return sanitizeRow(buildEventsRow(eventHeaders, item, eventTimestamp));
      }),
    'fast batch append'
  );
  if (fastResult.ok) {
    return jsonResponse_({ status: 'success', written: fastResult.written });
  }

  const lockHandle = acquireSheetWriteLock_(ANALYTICS_BATCH_LOCK_TIMEOUT_MS);
  if (!lockHandle.acquired) {
    return jsonResponse_({
      status: 'error',
      code: 'lock_timeout',
      retryable: true,
      message: 'Document lock timeout',
    });
  }
  try {
    const doc = getActiveSpreadsheetAndPersistId_();
    let sheet = doc.getSheetByName('Events');
    if (!sheet) {
      sheet = doc.insertSheet('Events');
    }
    const eventHeaders = ensureEventsHeaders(sheet, { lockHeld: true });
    const rows = validEvents.map((item) => {
      const eventTimestamp = resolveEventTimestamp(item.timestamp, now, item.eventName);
      return sanitizeRow(buildEventsRow(eventHeaders, item, eventTimestamp));
    });
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, rows.length, eventHeaders.length).setValues(rows);
    return jsonResponse_({ status: 'success', written: rows.length });
  } finally {
    releaseSheetWriteLock_(lockHandle, 'Analytics batch');
  }
}

function doPost(e) {
  const requestSecrets = [];
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ status: 'error', message: 'No payload provided' });
    }

    // Parse incoming payload
    const payload = JSON.parse(e.postData.contents);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return jsonResponse_({ status: 'error', message: 'Invalid payload' });
    }
    if (typeof payload.adminToken === 'string' && payload.adminToken.trim()) {
      requestSecrets.push(payload.adminToken.trim());
    }
    if (typeof payload.token === 'string' && payload.token.trim()) {
      requestSecrets.push(payload.token.trim());
    }
    const type = payload.type || 'feedback';
    const url = typeof payload.url === 'string' ? payload.url.toLowerCase() : '';

    // ── 1. VAR Review Appeal Request ─────────────────────────────
    if (type === 'var_check') {
      return handleVarCheck(payload);
    }

    // ── 1b. Daily Puzzle Verification Cron Audit Report (Admin Auth Required) ──
    if (type === 'puzzle_audit') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return handlePuzzleAudit(payload);
    }

    // ── 1c. Mark an Approved Puzzle Review Row as Applied (Admin Auth Required) ──
    if (type === 'mark_review_applied') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return handleMarkReviewApplied(payload);
    }

    // ── 1d. Fetch Approved Puzzle Reviews via POST body (Admin Auth Required) ──
    if (type === 'get_approved_reviews') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return handleGetApprovedReviews();
    }

    // ── 1e. Fetch Approved Puzzle Overrides via POST body (Admin Auth Required) ──
    if (type === 'get_approved_overrides') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return handleGetApprovedOverrides();
    }

    // ── 1f. Mark an Approved Puzzle Override Row as Applied (Admin Auth Required) ──
    if (type === 'mark_override_applied') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return handleMarkOverrideApplied(payload);
    }

    // ── 1g. Fetch Outreach Attribution Rollup (Admin Auth Required) ──
    if (type === 'get_outreach_attribution') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return handleGetOutreachAttribution(payload);
    }

    // ── 1h. Trigger Outreach Attribution Rollup & Optional Sync (Admin Auth Required) ──
    if (type === 'run_outreach_attribution_rollup') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      const rollupResult = runOutreachAttributionRollup();
      if (rollupResult && rollupResult.skipped && rollupResult.reason === 'lock_timeout') {
        return lockTimeoutResponse_('Server busy, please retry', { rollup: rollupResult });
      }
      return jsonResponse_({
        status: 'success',
        rollup: rollupResult,
      });
    }

    // ── 1h2. Prune Expired Open Challenges (Admin Auth Required) ──
    if (type === 'prune_open_challenges') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      const pruneResult = pruneExpiredOpenChallenges();
      if (pruneResult && pruneResult.skipped && pruneResult.reason === 'lock_timeout') {
        return lockTimeoutResponse_('Server busy, please retry', { prune: pruneResult });
      }
      return jsonResponse_({
        status: 'success',
        prune: pruneResult,
      });
    }

    // ── 1h3. Prune Expired Daily Leaderboard Entries (Admin Auth Required) ──
    if (type === 'prune_daily_leaderboard') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      const pruneResult = pruneExpiredDailyLeaderboardEntries();
      if (pruneResult && pruneResult.skipped && pruneResult.reason === 'lock_timeout') {
        return lockTimeoutResponse_('Server busy, please retry', { prune: pruneResult });
      }
      return jsonResponse_({
        status: 'success',
        prune: pruneResult,
      });
    }

    // ── 1h4. Admin Health & Diagnostics Snapshot (Admin Auth Required) ──
    if (type === 'diagnostics' || type === 'health_diagnostics') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return jsonResponse_(handleAdminDiagnostics_());
    }

    // ── 1h5. Idempotent Recurring Trigger Installer (Admin Auth Required) ──
    if (type === 'ensure_triggers') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return jsonResponse_(handleEnsureTriggers_());
    }

    // ── 1h6. Admin Sheet Maintenance Runner (Admin Auth Required, defaults dryRun=true) ──
    if (type === 'run_maintenance') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return jsonResponse_(handleRunMaintenance_(payload));
    }

    // ── 1i. Batched Analytics Events ─────────────────────────────
    if (type === 'analytics_batch' || payload.action === 'analytics_batch') {
      return handleAnalyticsBatch_(payload);
    }

    // ── 2. Guard for general feedback/events & Open Challenge writes ──
    // Reject explicit synthetic/test payloads and non-production/template URLs
    if (isSyntheticTestPayload_(payload)) {
      return jsonResponse_({ status: 'ignored', reason: 'Synthetic test traffic' });
    }
    if (type === 'event') {
      if (!isValidProductionAnalyticsUrl_(payload.url)) {
        return jsonResponse_({ status: 'ignored', reason: 'Non-production or template URL' });
      }
    } else if (url && !isValidProductionAnalyticsUrl_(payload.url)) {
      return jsonResponse_({ status: 'ignored', reason: 'Non-production or template URL' });
    }

    // ── 2a. Open Challenge Create & Entry Submission ─────────────
    if (type === 'create_open_challenge') {
      return handleCreateOpenChallenge_(payload);
    }
    if (type === 'submit_open_challenge_entry') {
      return handleSubmitOpenChallengeEntry_(payload);
    }

    // ── 2a2. Global Daily & Weekly Leaderboard Score Submission ─
    if (type === 'submit_daily_leaderboard_score') {
      return handleSubmitDailyLeaderboardScore_(payload);
    }

    // ── 2a3. Invite-Code Private Friend Leagues ─────────────────
    if (type === 'create_private_league') {
      return handleCreatePrivateLeague_(payload);
    }
    if (type === 'join_private_league') {
      return handleJoinPrivateLeague_(payload);
    }
    if (type === 'leave_private_league') {
      return handleLeavePrivateLeague_(payload);
    }

    // ── 2a4. Invite-Code Live 1v1 Rooms ─────────────────────────
    if (type === 'create_live_room') {
      return handleCreateLiveRoom_(payload);
    }
    if (type === 'join_live_room') {
      return handleJoinLiveRoom_(payload);
    }
    if (type === 'submit_live_turn') {
      return handleSubmitLiveTurn_(payload);
    }
    if (type === 'rematch_live_room') {
      return handleRematchLiveRoom_(payload);
    }

    // ── 2b. Cookieless Outreach Referral Aggregate Counter ───────
    if (type === 'outreach_referral') {
      return handleOutreachReferral(payload);
    }

    const now = new Date();
    const timestamp = now.toISOString();
    const sheetName = type === 'feedback' ? 'Feedback' : 'Events';
    const headerConfig =
      type === 'feedback' ? FEEDBACK_SHEET_HEADER_CONFIG_ : getEventsSheetHeaderConfig_();

    const fastResult = tryAppendRowsViaSheetsV4_(
      sheetName,
      headerConfig,
      (headers) => {
        const fastRow =
          type === 'feedback'
            ? buildFeedbackRow(headers, payload, timestamp)
            : buildEventsRow(
                headers,
                payload,
                resolveEventTimestamp(payload.timestamp, now, payload.eventName)
              );
        return [sanitizeRow(fastRow)];
      },
      'fast append'
    );
    if (fastResult.ok) {
      return jsonResponse_({ status: 'success' });
    }

    const lockHandle = acquireSheetWriteLock_(ANALYTICS_BATCH_LOCK_TIMEOUT_MS);
    if (!lockHandle.acquired) {
      return jsonResponse_({
        status: 'error',
        code: 'lock_timeout',
        retryable: true,
        message: 'Document lock timeout',
      });
    }
    try {
      const doc = getActiveSpreadsheetAndPersistId_();
      let sheet = doc.getSheetByName(sheetName);

      if (type === 'feedback') {
        if (!sheet) {
          sheet = doc.insertSheet(sheetName);
        }
        const feedbackHeaders = ensureFeedbackHeaders(sheet, { lockHeld: true });
        const feedbackRow = buildFeedbackRow(feedbackHeaders, payload, timestamp);
        sheet.appendRow(sanitizeRow(feedbackRow));
      } else {
        if (!sheet) {
          sheet = doc.insertSheet(sheetName);
        }
        const eventHeaders = ensureEventsHeaders(sheet, { lockHeld: true });
        const eventTimestamp = resolveEventTimestamp(payload.timestamp, now, payload.eventName);
        const eventRow = buildEventsRow(eventHeaders, payload, eventTimestamp);
        sheet.appendRow(sanitizeRow(eventRow));
      }
    } finally {
      releaseSheetWriteLock_(lockHandle, type === 'feedback' ? 'Feedback' : 'Analytics event');
    }

    return jsonResponse_({ status: 'success' });
  } catch (err) {
    const secrets = getConfiguredSecretsForRedaction_(requestSecrets);
    const safeErrMsg = redactSensitiveText(err ? err.toString() : 'Unknown error', secrets);
    const safeErrDetail = redactSensitiveText(err && err.stack ? err.stack : safeErrMsg, secrets);
    console.error('[doPost] Uncaught error:', safeErrDetail);
    return errorResponse_('internal_error', safeErrMsg, false);
  }
}

/**
 * Redacts sensitive API keys and credential query parameters from log/error text.
 */
function redactSensitiveText(text, secrets) {
  if (text === null || text === undefined) return '';
  let sanitized = String(text);
  sanitized = sanitized.replace(/([?&](?:api_)?key=)[^&#\s"'<>]+/gi, '$1[REDACTED]');
  sanitized = sanitized.replace(/([?&](?:admin)?token=)[^&#\s"'<>]+/gi, '$1[REDACTED]');
  if (Array.isArray(secrets)) {
    for (let i = 0; i < secrets.length; i++) {
      const secret = secrets[i];
      if (typeof secret === 'string' && secret.length > 0) {
        sanitized = sanitized.split(secret).join('[REDACTED]');
        const encodedSecret = encodeURIComponent(secret);
        if (encodedSecret && encodedSecret !== secret) {
          sanitized = sanitized.split(encodedSecret).join('[REDACTED]');
        }
      }
    }
  }
  return sanitized;
}

/**
 * Strips HTML tags, angle brackets, and ASCII control characters from VAR text
 * while preserving legitimate accents, apostrophes, hyphens, and punctuation.
 */
function sanitizeVarText(value, maxLen) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  // Strip script/style blocks and HTML tags
  str = str.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '');
  str = str.replace(/<[^>]*>/g, '');
  // Strip any remaining angle brackets
  str = str.replace(/[<>]/g, '');
  // Replace whitespace control chars with spaces and drop remaining ASCII control chars
  // eslint-disable-next-line no-control-regex
  str = str.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001F\u007F]/g, '');
  str = str.replace(/\s{2,}/g, ' ').trim();
  if (typeof maxLen === 'number' && maxLen > 0 && str.length > maxLen) {
    str = str.substring(0, maxLen).trim();
  }
  return str;
}

/**
 * Truncates oversized log strings before writing to Google Sheets while preserving readability.
 */
function truncateLogText_(text, maxChars) {
  if (text === null || text === undefined) return '';
  const str = String(text);
  if (typeof maxChars !== 'number' || maxChars <= 0 || str.length <= maxChars) {
    return str;
  }
  const suffix = '...[TRUNCATED]';
  if (maxChars <= suffix.length) {
    return str.substring(0, maxChars);
  }
  return str.substring(0, maxChars - suffix.length) + suffix;
}

/**
 * Converts a 0-based column index to A1 column letters (0 -> 'A', 7 -> 'H', 26 -> 'AA').
 */
function colIndexToLetter_(colIndex) {
  let n = Math.max(0, Number(colIndex) || 0) + 1;
  let letter = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

/**
 * Fetches and validates cached Row 1 headers (and optional init keys) for multiple sheets
 * in a single ScriptCache getAll call. Returns an array aligned with specs (header array or null).
 */
function getCachedSheetHeadersBatchForV4_(specs) {
  if (!Array.isArray(specs) || specs.length === 0) {
    return [];
  }
  const keys = [];
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    if (!spec || !spec.config || !spec.config.cacheKey) {
      continue;
    }
    if (spec.initCacheKey) {
      keys.push(spec.initCacheKey);
    }
    keys.push(spec.config.cacheKey);
  }
  const cached = keys.length > 0 ? safeCacheGetAllJson_(keys) : {};
  const results = [];
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    if (!spec || !spec.config || !spec.config.cacheKey) {
      results.push(null);
      continue;
    }
    if (spec.initCacheKey && !cached[spec.initCacheKey]) {
      results.push(null);
      continue;
    }
    const cachedHeaders = cached[spec.config.cacheKey];
    results.push(hasValidSheetHeaders_(cachedHeaders, spec.config) ? cachedHeaders.slice() : null);
  }
  return results;
}

/**
 * Returns the cached header array for a Sheets v4 fast path when the sheet's init key (if any)
 * is warm and the cached Row 1 headers pass validation. Returns null on cold start, expiry, or
 * invalid cached headers so callers fall back to SpreadsheetApp header ensures.
 */
function getCachedSheetHeadersForV4_(config, initCacheKey) {
  if (!config || !config.cacheKey) {
    return null;
  }
  return getCachedSheetHeadersBatchForV4_([{ config: config, initCacheKey: initCacheKey }])[0];
}

/**
 * Builds or updates a sheet row matching live headers using headerMap while preserving values
 * in any extra human-added columns present in existingRow.
 */
function buildRowFromHeaderMap_(headers, headerMap, fieldValues, existingRow) {
  const width = Math.max(
    Array.isArray(headers) ? headers.length : 0,
    Array.isArray(existingRow) ? existingRow.length : 0
  );
  const row = [];
  for (let i = 0; i < width; i++) {
    row.push(
      Array.isArray(existingRow) && i < existingRow.length && existingRow[i] !== undefined
        ? existingRow[i]
        : ''
    );
  }
  const keys = Object.keys(fieldValues);
  for (let k = 0; k < keys.length; k++) {
    const key = keys[k];
    const idx = headerMap[key];
    if (idx !== undefined && idx >= 0) {
      while (row.length <= idx) {
        row.push('');
      }
      row[idx] = fieldValues[key] !== undefined ? fieldValues[key] : '';
    }
  }
  return row;
}

/**
 * Resolves a 0-based column index from headerMap by normalized key, falling back to defaultIdx.
 */
function resolveHeaderIdx_(headerMap, key, defaultIdx) {
  if (headerMap && Object.prototype.hasOwnProperty.call(headerMap, key)) {
    return headerMap[key];
  }
  return defaultIdx;
}

/**
 * Builds a lowercase header-name -> 0-based column index map from a sheet header row.
 */
function buildHeaderIndexMap_(headerRow) {
  const map = {};
  if (!Array.isArray(headerRow)) return map;
  for (let i = 0; i < headerRow.length; i++) {
    const key = (headerRow[i] || '').toString().trim().toLowerCase();
    if (key && !Object.prototype.hasOwnProperty.call(map, key)) {
      map[key] = i;
    }
  }
  return map;
}

/**
 * Parses a table_numbers value (array, JSON array string, or comma-separated string)
 * into a sorted, deduplicated array of positive integers.
 */
function parseTableNumbersList_(rawVal, fallbackTableNum) {
  const nums = [];
  const seen = {};
  const addNum = (v) => {
    const n = parseInt(v, 10);
    if (n > 0 && !seen[n]) {
      seen[n] = true;
      nums.push(n);
    }
  };
  if (Array.isArray(rawVal)) {
    for (let i = 0; i < rawVal.length; i++) {
      addNum(rawVal[i]);
    }
  } else if (typeof rawVal === 'string') {
    const trimmed = rawVal.trim();
    if (trimmed) {
      if (trimmed.charAt(0) === '[') {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            for (let j = 0; j < parsed.length; j++) {
              addNum(parsed[j]);
            }
          }
        } catch (e) {}
      } else {
        const parts = trimmed.split(',');
        for (let k = 0; k < parts.length; k++) {
          addNum(parts[k]);
        }
      }
    }
  } else if (typeof rawVal === 'number') {
    addNum(rawVal);
  }
  if (nums.length === 0 && fallbackTableNum) {
    addNum(fallbackTableNum);
  }
  nums.sort((a, b) => {
    return a - b;
  });
  return nums;
}

/**
 * Resolves the canonical string puzzleId (falling back to string puzzleNum when puzzleId is absent/0).
 */
function normalizeOverridePuzzleId_(puzzleId, puzzleNum) {
  const pidStr = puzzleId !== undefined && puzzleId !== null ? String(puzzleId).trim() : '';
  if (pidStr && pidStr !== '0') {
    return pidStr;
  }
  const pnumStr = puzzleNum !== undefined && puzzleNum !== null ? String(puzzleNum).trim() : '';
  if (pnumStr && pnumStr !== '0') {
    return pnumStr;
  }
  return '';
}

/**
 * Builds a normalized target scope key for Puzzle Overrides deduplication
 * using step_number, or sorted table_numbers/table_number (anyone_but only).
 */
function buildOverrideScopeKey_(stepNumber, tableNumbers, tableNumber, gameId) {
  const stepNum = parseInt(stepNumber, 10) || 0;
  if (stepNum > 0) {
    return 'step:' + stepNum;
  }
  const normalizedGameId = gameId !== undefined && gameId !== null ? String(gameId).trim() : '';
  if (normalizedGameId && normalizedGameId !== 'anyone_but') {
    return '';
  }
  const tables = parseTableNumbersList_(tableNumbers, tableNumber);
  if (tables.length > 0) {
    return 'tables:' + tables.join(',');
  }
  return '';
}

/**
 * Builds a normalized deduplication key for Puzzle Overrides rows:
 * gameId|puzzleId|guessLower|scopeKey.
 */
function buildOverrideDedupKey_(gameId, puzzleId, guess, scopeOrOpts) {
  const normalizedGameId = String(gameId || '').trim();
  let scopeKey = '';
  if (typeof scopeOrOpts === 'string') {
    scopeKey = scopeOrOpts.trim();
    if (
      normalizedGameId &&
      normalizedGameId !== 'anyone_but' &&
      scopeKey.indexOf('tables:') === 0
    ) {
      scopeKey = '';
    }
  } else if (scopeOrOpts && typeof scopeOrOpts === 'object') {
    scopeKey = buildOverrideScopeKey_(
      scopeOrOpts.step_number !== undefined ? scopeOrOpts.step_number : scopeOrOpts.stepNumber,
      scopeOrOpts.table_numbers !== undefined
        ? scopeOrOpts.table_numbers
        : scopeOrOpts.tableNumbers,
      scopeOrOpts.table_number !== undefined ? scopeOrOpts.table_number : scopeOrOpts.tableNumber,
      normalizedGameId
    );
  }
  return (
    normalizedGameId +
    '|' +
    String(puzzleId === undefined || puzzleId === null ? '' : puzzleId).trim() +
    '|' +
    String(guess || '')
      .trim()
      .toLowerCase() +
    '|' +
    scopeKey
  );
}

/**
 * Parses a Top Scorers puzzle theme into its active mode:
 * - 'club_span': multi-season club scorers matching '<Club> (<YYYY>-<YYYY>)' (ASCII hyphen, en-dash, or em-dash)
 * - 'european_competition': single-season UEFA / European cup competition
 * - 'domestic_league': single-season domestic league competition
 * - 'competition': fallback single-season competition
 */
function parseTopScorersTheme_(theme) {
  const raw = String(theme || '').trim();
  const clubSpanMatch = raw.match(/^(.+?)\s*\(\s*(\d{4})\s*[-–—]\s*(\d{4})\s*\)$/);
  if (clubSpanMatch) {
    return {
      mode: 'club_span',
      club: clubSpanMatch[1].trim(),
      startYear: clubSpanMatch[2],
      endYear: clubSpanMatch[3],
      competition: '',
      raw: raw,
    };
  }
  if (
    /\b(?:uefa|champions\s*league|europa\s*league|conference\s*league|ucl|uel|uecl)\b/i.test(raw)
  ) {
    return {
      mode: 'european_competition',
      club: '',
      startYear: '',
      endYear: '',
      competition: raw,
      raw: raw,
    };
  }
  if (
    /\b(?:premier\s*league|la\s*liga|serie\s*a|bundesliga|ligue\s*1|eredivisie|primeira\s*liga|liga\s*portugal|scottish\s*premiership|super\s*lig|süper\s*lig|mls|major\s*league\s*soccer|brasileirão|brasileirao|championship|pro\s*league)\b/i.test(
      raw
    )
  ) {
    return {
      mode: 'domestic_league',
      club: '',
      startYear: '',
      endYear: '',
      competition: raw,
      raw: raw,
    };
  }
  return {
    mode: 'competition',
    club: '',
    startYear: '',
    endYear: '',
    competition: raw,
    raw: raw,
  };
}

/**
 * Returns the game-specific VAR verification criteria block scoped to the active gameId.
 */
function getVarGameCriteria_(gameId, theme, guess) {
  const parsedTopScorers = gameId === 'top_scorers' ? parseTopScorersTheme_(theme) : null;
  let topScorersCriteria;
  if (parsedTopScorers && parsedTopScorers.mode === 'club_span') {
    const yearRange = parsedTopScorers.startYear + '–' + parsedTopScorers.endYear;
    topScorersCriteria =
      "- For 'top_scorers' (Club Multi-Season Mode — " +
      parsedTopScorers.club +
      ' ' +
      yearRange +
      '):\n' +
      '   * The guessed player (' +
      guess +
      ") MUST have scored senior professional goals FOR the exact target club '" +
      parsedTopScorers.club +
      "' during the " +
      yearRange +
      ' span (official club aliases/name variants are accepted).\n' +
      "   * Qualifying competitions ONLY: the club's domestic top-flight league (Big-5 top-flight leagues: Premier League, La Liga, Serie A, Bundesliga, Ligue 1; or other national first divisions such as Belgian Pro League, Eredivisie, Primeira Liga, Scottish Premiership, Süper Lig) plus UEFA Champions League, UEFA Europa League, and UEFA Conference League main tournaments. Strictly EXCLUDE second-tier leagues (Championship, 2. Bundesliga, Segunda Division, Serie B, Ligue 2, etc.), lower divisions, and domestic cups (FA Cup, EFL Cup/League Cup, DFB-Pokal, Copa del Rey, Coppa Italia, Coupe de France, etc.).\n" +
      "   * The 'goals' field MUST be the player's qualifying goals scored specifically for '" +
      parsedTopScorers.club +
      "' within " +
      yearRange +
      " in those qualifying competitions ONLY (do NOT include goals scored in excluded competitions, for other clubs, or outside that year range). In 'reason', you MUST list the qualifying competitions counted. If the player joined '" +
      parsedTopScorers.club +
      "' before " +
      parsedTopScorers.startYear +
      ', you MUST subtract all pre-' +
      parsedTopScorers.startYear +
      ' seasons with explicit per-season or subtraction figures and NEVER use their full club career total; if exact per-season splits cannot be verified, you MUST return accepted=false.\n' +
      "   * You MUST return 'club' matching '" +
      parsedTopScorers.club +
      "' and 'year' within " +
      yearRange +
      " (e.g. '" +
      parsedTopScorers.startYear +
      '-' +
      parsedTopScorers.endYear +
      "' or an in-window year). If their qualifying goals for '" +
      parsedTopScorers.club +
      "' equal or exceed the 10th-place cutoff, set accepted=true, otherwise accepted=false.";
  } else if (parsedTopScorers && parsedTopScorers.mode === 'domestic_league') {
    topScorersCriteria =
      "- For 'top_scorers' (Domestic League Single-Season Mode):\n" +
      '   * The guessed player (' +
      guess +
      ") MUST have scored goals in the EXACT domestic league and season specified in '" +
      theme +
      "'.\n" +
      "   * The 'goals' field MUST be strictly the goals scored ONLY in that domestic league and season (NEVER domestic cup, European competition, or all-competition totals). If their league goals equal or exceed the 10th-place cutoff, set accepted=true, otherwise accepted=false.";
  } else {
    topScorersCriteria =
      "- For 'top_scorers':\n" +
      '   * The guessed player (' +
      guess +
      ") MUST have scored goals in the EXACT competition and season specified in '" +
      theme +
      "'.\n" +
      "   * The 'goals' field MUST be strictly the goals scored ONLY in that competition and season (NEVER domestic league or all-competition totals). If their goals equal or exceed the 10th-place cutoff, set accepted=true, otherwise accepted=false.";
  }

  const criteriaByGame = {
    top_transfers:
      "- For 'top_transfers':\n" +
      "   * Mode Check: Determine if the theme is a Club (e.g. 'Real Madrid', 'Arsenal', 'Wolverhampton Wanderers') or a Nationality (e.g. 'Ivory Coast', 'Brazil', 'France').\n" +
      '   * If Club Mode: The puzzle is strictly for RECORD SIGNINGS / INCOMING ARRIVALS to that club. The guessed player (' +
      guess +
      ") MUST have completed a senior professional transfer TO that club (the target club MUST be the buying club / 'to_club') with an official fee meeting or exceeding the cutoff fee. If the incoming fee is below the cutoff (e.g. €17.5M < €23.0M cutoff), or if it is an outgoing sale/departure FROM the club, set accepted=false. Outgoing sales/departures FROM the club (where the target club was the selling club / 'from_club') are STRICTLY INVALID and MUST be rejected with accepted=false. Return exact 'from_club', 'to_club', 'year', and 'fee_amount'.\n" +
      '   * If Nationality Mode: The guessed player (' +
      guess +
      ") MUST be an official international representative of that country in senior football AND must have had a senior club-to-club transfer with an official fee meeting or exceeding the cutoff fee. If the fee is below the cutoff, set accepted=false. Return the exact selling club ('from_club'), buying club ('to_club'), 'year', 'fee_amount', and 'nationality'. If the player is NOT of that nationality or their record transfer fee is below the cutoff, set accepted=false.",
    top_scorers: topScorersCriteria,
    player_chain:
      "- For 'player_chain':\n" +
      "   * IGNORE 'Target Player' in the theme — it is only the puzzle label. The guessed player (" +
      guess +
      ') does NOT need to be a teammate of, or have any career connection to, the Target Player.\n' +
      "   * ONLY the clubs and/or national teams listed in the step constraint (e.g. 'Must have played for Club A & Club B & Country C') apply. The guessed player (" +
      guess +
      ") MUST have played senior first-team professional matches for ALL listed clubs and represented any listed national team internationally. Youth academy, reserve, Castilla, B-team, and youth age-group appearances do NOT qualify unless the player also made senior first-team appearances for that club. If they missed even one requirement, set accepted=false. Return 'nationality' when a national team is required.",
    passport_fc:
      "- For 'passport_fc':\n" +
      '   * The theme is the Anchor Club and the context specifies the nationality. The guessed player (' +
      guess +
      ") MUST have represented that nationality internationally AND played for the anchor club in their senior career. If both true, set accepted=true, else false. Return exact 'club' (the anchor club) and 'nationality'.",
    transfer_destination:
      "- For 'transfer_destination':\n" +
      '   * The theme is the target footballer (' +
      theme +
      ') and the context specifies the active career transfer step (year and destination club TO which the player moved). The guessed club (' +
      guess +
      ') MUST be the exact previous club (FROM club) that the player completed a paid permanent senior transfer FROM immediately before joining that destination club in that step (official club aliases/name variants are accepted). ONLY paid permanent senior transfers qualify — loans, loan returns, and free transfers are STRICTLY EXCLUDED and MUST be rejected with accepted=false.\n' +
      "   * Verify exact transfer direction (FROM guessed club -> TO destination club). If the player did not complete a paid permanent senior transfer FROM that club TO the specified destination club for that step, or if the move was a loan, loan return, or free transfer, or if the direction is reversed, set accepted=false. Return exact 'from_club', 'to_club', and 'year'.",
    club_connect:
      "- For 'club_connect':\n" +
      '   * You MUST verify the guessed club (' +
      guess +
      ') against ALL 5 required puzzle players listed in the structured player list (NOT just the currently revealed hint players).\n' +
      '   * The guessed club (' +
      guess +
      ') MUST be a club (or official club alias/name variant) that EVERY SINGLE ONE of the 5 puzzle players signed for or played senior professional football for during their careers.\n' +
      "   * If even ONE of the 5 puzzle players did NOT sign for or play senior football for '" +
      guess +
      "', or if all 5 cannot be verified with 100% certainty, you MUST set accepted=false.\n" +
      "   * ANTI-SPOILER RULE: When setting accepted=false, NEVER name, quote, or hint at any unrevealed/hidden puzzle players in 'reason'. Simply state concisely that not all 5 puzzle players played for '" +
      guess +
      "'.\n" +
      "   * Return 'club' matching the guessed club. When accepted=true, you MUST also return 'verified_players' as a JSON array containing all 5 required puzzle player names.",
    anyone_but:
      "- For 'anyone_but':\n" +
      '   * The context specifies the 3 criteria tables and the excluded player. Guessed player (' +
      guess +
      ') must satisfy one or more table criteria AND must NOT be the excluded player.\n' +
      "   * If accepted, specify 'table_number' (integer 1, 2, or 3) and 'table_numbers' (array of integers, e.g. [1] or [1, 2]) indicating which table(s) the player qualifies for, and mention the matching table number in the reason.",
    this_and_that:
      "- For 'this_and_that':\n" +
      '   * The theme and context specify two intersection criteria statements (Statement A and Statement B). The guessed player (' +
      guess +
      ') MUST genuinely satisfy BOTH Statement A AND Statement B based on official senior professional career records (clubs, nationalities, leagues, trophies, managers, or teammates).\n' +
      '   * If the player satisfies only one of the two statements, or neither statement, or if their career record cannot be verified with 100% certainty, you MUST set accepted=false.\n' +
      "   * When accepted=true, you MUST return non-empty factual strings in both 'statement_a_evidence' and 'statement_b_evidence' (at least 8 characters each) proving Statement A and Statement B separately.",
  };

  if (Object.prototype.hasOwnProperty.call(criteriaByGame, gameId)) {
    return criteriaByGame[gameId];
  }
  return (
    "- For '" +
    gameId +
    "':\n" +
    "   * Verify strictly against official senior professional football records that '" +
    guess +
    "' satisfies the theme ('" +
    theme +
    "') and extra context. If it cannot be verified with 100% certainty, set accepted=false."
  );
}

/**
 * Builds the VAR referee prompt scoped strictly to the active gameId while preserving
 * shared anti-hallucination rules and the exact JSON output schema.
 */
function buildVarPrompt(gameId, theme, guess, context, structuredOpts, locale) {
  const varLocale = normalizeVarLocale_(locale);
  const reasonLangName =
    varLocale === 'es' ? 'Spanish' : varLocale === 'pt' ? 'Brazilian Portuguese' : 'English';
  const reasonFieldDesc =
    varLocale === 'en'
      ? '1 concise factual sentence in English explaining the referee ruling and exact historical record'
      : '1 concise factual sentence in ' +
        reasonLangName +
        ' explaining the referee ruling and exact historical record';
  const reasonEnFieldDesc =
    varLocale === 'en'
      ? 'Same 1 concise factual sentence in English'
      : 'Exact English translation of reason (keep structured fields canonical in English)';
  let structuredLines = '';
  if (structuredOpts && typeof structuredOpts === 'object') {
    if (Array.isArray(structuredOpts.players) && structuredOpts.players.length > 0) {
      structuredLines +=
        '- All Required Puzzle Players (' +
        structuredOpts.players.length +
        '): ' +
        structuredOpts.players.join(', ') +
        '\n';
      if (
        typeof structuredOpts.revealedCount === 'number' &&
        structuredOpts.revealedCount > 0 &&
        structuredOpts.revealedCount < structuredOpts.players.length
      ) {
        structuredLines +=
          '- Currently Revealed Hint Players (' +
          structuredOpts.revealedCount +
          '): ' +
          structuredOpts.players.slice(0, structuredOpts.revealedCount).join(', ') +
          ' (DO NOT mention any other unrevealed players in a rejection reason)\n';
      }
    }
    if (Array.isArray(structuredOpts.clubs) && structuredOpts.clubs.length > 0) {
      structuredLines +=
        '- Required Clubs / National Teams (' +
        structuredOpts.clubs.length +
        '): ' +
        structuredOpts.clubs.join(' | ') +
        '\n';
    }
    if (structuredOpts.destination_club) {
      structuredLines +=
        '- Required Destination Club (TO club): ' + structuredOpts.destination_club + '\n';
    }
    if (structuredOpts.transfer_year) {
      structuredLines += '- Transfer Year: ' + structuredOpts.transfer_year + '\n';
    }
    if (
      typeof structuredOpts.cutoff_fee === 'number' &&
      Number.isFinite(structuredOpts.cutoff_fee) &&
      structuredOpts.cutoff_fee > 0
    ) {
      structuredLines +=
        '- Exact Cutoff Fee (EUR): €' + Math.round(structuredOpts.cutoff_fee) + '\n';
    }
  }
  return (
    'You are the official Video Assistant Referee (VAR) for FootyArcade / Playmaker football trivia.\n' +
    "A player guessed '" +
    guess +
    "' and it was flagged incorrect. The player appealed for an official VAR Review.\n\n" +
    'APPEAL DETAILS:\n' +
    '- Game Type: ' +
    gameId +
    '\n' +
    '- Puzzle Theme / Target: ' +
    theme +
    '\n' +
    '- Guessed Player / Answer: ' +
    guess +
    '\n' +
    '- Extra Context / Cutoff: ' +
    context +
    '\n' +
    structuredLines +
    '\n' +
    'STRICT FACT-CHECKING RULES (You must be strict, impartial, and skeptical):\n' +
    '1. DEFAULT TO REJECT (accepted=false): Most appeals are invalid guesses. Overturn the pitch ruling (accepted=true) ONLY if you can verify with 100% historical accuracy against official football databases (Transfermarkt, FIFA, UEFA) that the guess meets all requirements.\n' +
    "2. ZERO HALLUCINATION POLICY & PLAYER DISAMBIGUATION: NEVER invent fake transfers, imaginary clubs, unverified transfer fees, or fictitious player records. Verify recent and historical transfers up through 2026. Search specifically for the exact first name and last name of '" +
    guess +
    "' to avoid confusing with different players sharing the same surname (e.g. Yan Diomande to Real Madrid in 2026 is distinct from Mohamed Diomande or Ousmane Diomande). If the player never played for the club, is not of that nationality, or the transfer fee is below the cutoff, you MUST set accepted=false.\n" +
    '3. STRICT NUMERIC THRESHOLD ENFORCEMENT (Compare fees/goals mathematically):\n' +
    "   * For 'top_transfers': You MUST compare the official transfer fee mathematically against the cutoff fee provided in Extra Context. If the transfer fee is even €1 below the cutoff fee (for example, a fee of €17.5M when the cutoff is €23.0M), the transfer is NOT a top record signing and you MUST set accepted=false with a reason stating the fee is below the cutoff.\n" +
    "   * For 'top_scorers': You MUST compare the goals scored in the active club span or competition season mathematically against the cutoff goals. If goals < cutoff, you MUST set accepted=false.\n\n" +
    'GAME SPECIFIC VERIFICATION CRITERIA:\n' +
    getVarGameCriteria_(gameId, theme, guess) +
    '\n\n' +
    'OUTPUT SCHEMA:\n' +
    'Return ONLY a valid JSON object matching this schema (write "reason" in ' +
    reasonLangName +
    '; write "reason_en" and all structured fields in canonical English):\n' +
    '{\n' +
    '  "accepted": true,\n' +
    '  "reason": "' +
    reasonFieldDesc +
    '",\n' +
    '  "reason_en": "' +
    reasonEnFieldDesc +
    '",\n' +
    '  "stat": "Short stat label (e.g. \'€35.0M Transfer\' or \'8 Goals\')",\n' +
    '  "fee_amount": 35000000,\n' +
    '  "year": "2021",\n' +
    '  "from_club": "Selling Club Name",\n' +
    '  "to_club": "Buying Club Name",\n' +
    '  "goals": 0,\n' +
    '  "club": "Club Name",\n' +
    '  "appearances": "10",\n' +
    '  "nationality": "Country Name",\n' +
    '  "table_number": 1,\n' +
    '  "table_numbers": [1],\n' +
    '  "verified_players": [],\n' +
    '  "statement_a_evidence": "",\n' +
    '  "statement_b_evidence": ""\n' +
    '}'
  );
}

/**
 * Extracts and parses the HTTP Retry-After header (delta-seconds or HTTP-date) in seconds.
 * Returns null if absent or unparseable.
 */
function parseRetryAfterSeconds_(res) {
  if (!res) return null;
  let headers = null;
  try {
    if (typeof res.getHeaders === 'function') {
      headers = res.getHeaders();
    } else if (typeof res.getAllHeaders === 'function') {
      headers = res.getAllHeaders();
    }
  } catch (e) {
    return null;
  }
  if (!headers || typeof headers !== 'object') return null;

  let rawVal = null;
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (String(keys[i]).toLowerCase() === 'retry-after') {
      rawVal = headers[keys[i]];
      break;
    }
  }
  if (Array.isArray(rawVal)) {
    rawVal = rawVal.length > 0 ? rawVal[0] : null;
  }
  if (rawVal === null || rawVal === undefined) return null;

  const strVal = String(rawVal).trim();
  if (!strVal) return null;

  if (/^\d+(?:\.\d+)?$/.test(strVal)) {
    const sec = parseFloat(strVal);
    return isFinite(sec) && sec >= 0 ? sec : null;
  }

  const parsedDateMs = Date.parse(strVal);
  if (!isNaN(parsedDateMs)) {
    const deltaSec = (parsedDateMs - Date.now()) / 1000;
    return deltaSec > 0 ? deltaSec : 0;
  }
  return null;
}

/**
 * Computes a bounded jittered backoff delay in milliseconds for HTTP 429/503 responses.
 */
function computeVarRetryDelayMs_(retryAfterSec) {
  let baseMs = VAR_RETRY_BASE_DELAY_MS;
  if (typeof retryAfterSec === 'number' && isFinite(retryAfterSec) && retryAfterSec >= 0) {
    baseMs = Math.min(Math.round(retryAfterSec * 1000), VAR_RETRY_MAX_DELAY_MS);
  }
  const jitterMs = Math.floor(Math.random() * (VAR_RETRY_JITTER_MS + 1));
  return Math.min(baseMs + jitterMs, VAR_RETRY_MAX_DELAY_MS);
}

/**
 * Returns true when an evaluated Gemini VAR response indicates key-level billing or
 * prepayment credit exhaustion (HTTP 402 or explicit billing/credit depletion message),
 * so remaining waterfall steps should fast-fail and enter a short key-scoped cooldown.
 */
function isVarKeyBillingOutageError_(evaluated) {
  if (!evaluated || evaluated.ok) {
    return false;
  }
  const code = evaluated.statusCode;
  if (code === 402) {
    return true;
  }
  if (typeof code === 'number' && code >= 400) {
    const body = (evaluated.rawResponse || '') + ' ' + (evaluated.error || '');
    return VAR_BILLING_EXHAUSTION_RE.test(body);
  }
  return false;
}

/**
 * Returns true when a search-grounded Gemini failure indicates Search Grounding is unavailable
 * on the configured API key (e.g., HTTP 429 with an explicit grounding/search quota error,
 * HTTP 403, or HTTP 400 rejecting googleSearch/tools), so remaining grounded steps can be skipped.
 */
function isSearchGroundingUnavailableError_(step, evaluated) {
  if (!step || step.useSearch !== true || !evaluated || evaluated.ok) {
    return false;
  }
  const code = evaluated.statusCode;
  const body = (evaluated.rawResponse || '') + ' ' + (evaluated.error || '');
  if (code === 429) {
    return VAR_SEARCH_GROUNDING_UNAVAILABLE_RE.test(body);
  }
  if (code === 403) {
    return true;
  }
  if (code === 400) {
    return VAR_GROUNDING_TOOL_BAD_REQUEST_RE.test(body);
  }
  return false;
}

/**
 * Evaluates a single Gemini HTTPResponse object and extracts a parsed VAR verdict if valid,
 * along with the HTTP status code and parsed Retry-After seconds.
 */
function evaluateGeminiVarResponse_(step, res) {
  const code = res.getResponseCode();
  const text = res.getContentText();
  const retryAfterSec = parseRetryAfterSeconds_(res);
  const useSearch = Boolean(step && step.useSearch);
  const searchFlag = useSearch ? 'search=true' : 'search=false';
  const modeLabel = useSearch ? 'Search Grounded' : 'Ungrounded';
  if (code === 200) {
    let resJson;
    try {
      resJson = JSON.parse(text);
    } catch (parseErr) {
      return {
        ok: false,
        statusCode: code,
        retryAfterSec: retryAfterSec,
        rawResponse: text,
        error:
          'Gemini ' +
          step.model +
          ' (' +
          searchFlag +
          ') 200 invalid JSON envelope: ' +
          parseErr.toString(),
      };
    }
    const candidate = resJson && resJson.candidates && resJson.candidates[0];
    let partText = '';
    if (candidate && candidate.content && candidate.content.parts) {
      for (let p = 0; p < candidate.content.parts.length; p++) {
        const part = candidate.content.parts[p];
        if (part && part.thought === true) {
          continue;
        }
        if (part && part.text) {
          partText += part.text;
        }
      }
    }
    const parsed = parseVarJsonResponse(partText);
    if (parsed && typeof parsed.accepted === 'boolean') {
      return {
        ok: true,
        statusCode: code,
        retryAfterSec: retryAfterSec,
        parsed: parsed,
        modelUsed: step.model + ' (' + modeLabel + ')',
        rawResponse: text,
        error: '',
      };
    }
    return {
      ok: false,
      statusCode: code,
      retryAfterSec: retryAfterSec,
      rawResponse: text,
      error:
        'Gemini ' +
        step.model +
        ' (' +
        searchFlag +
        ') 200 invalid JSON: ' +
        partText.substring(0, 150),
    };
  }
  return {
    ok: false,
    statusCode: code,
    retryAfterSec: retryAfterSec,
    rawResponse: text,
    error:
      'Gemini ' + step.model + ' (' + searchFlag + ') HTTP ' + code + ': ' + text.substring(0, 150),
  };
}

/**
 * Returns true for Gemini 3.x, Gemini 4.x, and Gemini Helium models that support
 * generationConfig.thinkingConfig.thinkingLevel on generateContent.
 * Constraining VAR fact-checks to LOW prevents default HIGH reasoning on Gemini 4/Helium
 * from exceeding the 35s frontend AbortController timeout.
 */
function supportsGeminiThinkingLevel_(modelName) {
  return /^gemini-(?:helium|4(?:\.|-[a-z])|3(?:\.|-[a-z]))/i.test(String(modelName || '').trim());
}

function buildVarGroundingCooldownCacheKey_(geminiApiKey, modelName) {
  if (!geminiApiKey) return '';
  const keyHash = computeSha256Hex_(geminiApiKey).slice(0, 16);
  if (typeof modelName === 'string' && modelName.trim()) {
    const cleanModel = modelName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '')
      .slice(0, 48);
    if (cleanModel) {
      return 'var_grounding_unavail_v2_' + keyHash + '_' + cleanModel;
    }
  }
  return 'var_grounding_unavail_v1_' + keyHash;
}

function buildVarUngroundedCooldownCacheKey_(geminiApiKey, modelName) {
  if (!geminiApiKey || typeof modelName !== 'string' || !modelName.trim()) return '';
  const keyHash = computeSha256Hex_(geminiApiKey).slice(0, 16);
  const cleanModel = modelName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 48);
  return cleanModel ? 'var_ungrounded_rl_v1_' + keyHash + '_' + cleanModel : '';
}

function buildVarKeyOutageCacheKey_(geminiApiKey) {
  if (!geminiApiKey) return '';
  const keyHash = computeSha256Hex_(geminiApiKey).slice(0, 16);
  return 'var_key_outage_v1_' + keyHash;
}

/**
 * Executes a sequential waterfall of Gemini models using UrlFetchApp.fetch.
 * Respects step.useSearch (sending googleSearch tools when true, or omitting tools and setting
 * generationConfig.responseMimeType='application/json' when false). Short-circuits remaining
 * search-grounded steps to ungrounded fallback only when Search Grounding is explicitly unavailable
 * on the key (caching a 1-hour key-level cooldown for hard denials such as explicit grounding quota
 * errors / HTTP 403 / tool 400). For per-model grounded HTTP 429 quota errors (including plan/billing
 * 429s), caches a 5-minute per-model cooldown and continues trying remaining grounded models.
 * Also caches a 5-minute per-model cooldown on ungrounded HTTP 429s so exhausted models are skipped,
 * applies bounded jittered Utilities.sleep backoff on transient HTTP 429/503 within VAR_DEADLINE_MS,
 * and falls back immediately on HTTP 404, 500, invalid JSON, or request exceptions.
 */
function runVarModelTierBatch_(tierSteps, prompt, geminiApiKey, deadlineStartMs) {
  const startMs = typeof deadlineStartMs === 'number' ? deadlineStartMs : Date.now();
  const batchErrors = [];
  let lastRawResponse = '';
  const keyOutageCacheKey = buildVarKeyOutageCacheKey_(geminiApiKey);
  const cachedKeyOutage = keyOutageCacheKey ? safeCacheGetJson_(keyOutageCacheKey) : null;
  if (cachedKeyOutage && cachedKeyOutage.unavailable === true) {
    return {
      success: false,
      rawResponse: '',
      errorDetails:
        'Gemini API key billing outage cooldown active (' +
        (cachedKeyOutage.reason || 'HTTP 402') +
        ')',
      attemptIndex: 0,
    };
  }
  const groundingCooldownKey = buildVarGroundingCooldownCacheKey_(geminiApiKey);
  const cachedGroundingCooldown = groundingCooldownKey
    ? safeCacheGetJson_(groundingCooldownKey)
    : null;
  let skipRemainingGrounded = Boolean(
    cachedGroundingCooldown && cachedGroundingCooldown.unavailable === true
  );
  let consecutiveGrounded429 = 0;
  let transient429GroundedModels = [];
  const hardExhaustedModels = {};
  let attemptCount = 0;

  for (let i = 0; i < tierSteps.length; i++) {
    const step = tierSteps[i];
    const useSearch = Boolean(step && step.useSearch);
    const stepModelKey =
      step && typeof step.model === 'string' ? step.model.trim().toLowerCase() : '';
    if (stepModelKey && hardExhaustedModels[stepModelKey]) {
      continue;
    }
    if (useSearch && skipRemainingGrounded) {
      continue;
    }
    if (useSearch && geminiApiKey && step && step.model) {
      const modelCooldownKey = buildVarGroundingCooldownCacheKey_(geminiApiKey, step.model);
      const cachedModelCooldown = modelCooldownKey ? safeCacheGetJson_(modelCooldownKey) : null;
      if (cachedModelCooldown && cachedModelCooldown.unavailable === true) {
        continue;
      }
    }
    if (!useSearch && geminiApiKey && step && step.model) {
      const ungroundedCooldownKey = buildVarUngroundedCooldownCacheKey_(geminiApiKey, step.model);
      const cachedUngroundedCooldown = ungroundedCooldownKey
        ? safeCacheGetJson_(ungroundedCooldownKey)
        : null;
      if (cachedUngroundedCooldown && cachedUngroundedCooldown.unavailable === true) {
        continue;
      }
    }

    if (attemptCount > 0 && Date.now() - startMs >= VAR_DEADLINE_MS) {
      batchErrors.push(
        'VAR evaluation reached ' +
          Math.round(VAR_DEADLINE_MS / 1000) +
          's deadline limit before attempt ' +
          (attemptCount + 1) +
          '.'
      );
      break;
    }

    attemptCount++;
    const geminiUrl =
      'https://generativelanguage.googleapis.com/v1beta/models/' + step.model + ':generateContent';
    const generationConfig = {
      temperature: 0.0,
    };
    if (supportsGeminiThinkingLevel_(step.model)) {
      generationConfig.thinkingConfig = {
        thinkingLevel: 'LOW',
      };
    }
    const geminiBody = {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text:
                'SYSTEM: You are a strict, skeptical official football referee VAR fact-checker. Return ONLY valid JSON matching the requested schema.\n\n' +
                prompt,
            },
          ],
        },
      ],
      generationConfig: generationConfig,
    };
    if (useSearch) {
      geminiBody.tools = [{ googleSearch: {} }];
    } else {
      generationConfig.responseMimeType = 'application/json';
    }

    let evaluated = null;
    try {
      const res = UrlFetchApp.fetch(geminiUrl, {
        method: 'post',
        contentType: 'application/json',
        headers: {
          'x-goog-api-key': geminiApiKey,
        },
        payload: JSON.stringify(geminiBody),
        muteHttpExceptions: true,
      });
      evaluated = evaluateGeminiVarResponse_(step, res);
      if (evaluated.rawResponse) {
        lastRawResponse = evaluated.rawResponse;
      }
      if (evaluated.ok) {
        return {
          success: true,
          parsed: evaluated.parsed,
          modelUsed: evaluated.modelUsed,
          usedSearch: useSearch,
          rawResponse: evaluated.rawResponse,
          errorDetails: batchErrors.join(' | '),
          attemptIndex: attemptCount,
        };
      }
      if (evaluated.error) {
        batchErrors.push(evaluated.error);
      }
    } catch (fetchErr) {
      batchErrors.push(step.provider + '/' + step.model + ' Exception: ' + fetchErr.toString());
    }

    if (isVarKeyBillingOutageError_(evaluated)) {
      if (keyOutageCacheKey) {
        safeCachePutJson_(
          keyOutageCacheKey,
          {
            unavailable: true,
            code: evaluated.statusCode || 402,
            reason: 'HTTP ' + (evaluated.statusCode || 402) + ' billing exhaustion',
          },
          VAR_BILLING_OUTAGE_COOLDOWN_TTL_SECONDS
        );
      }
      break;
    }

    let shortCircuitedGrounded = false;
    const raw429ErrBody =
      evaluated && evaluated.statusCode === 429
        ? (evaluated.rawResponse || '') + ' ' + (evaluated.error || '')
        : '';
    const isZeroLimitQuota =
      evaluated && evaluated.statusCode === 429 && VAR_ZERO_LIMIT_QUOTA_RE.test(raw429ErrBody);
    const isDailyQuota429 =
      evaluated && evaluated.statusCode === 429 && VAR_DAILY_QUOTA_RE.test(raw429ErrBody);
    const isRpmQuota429 =
      evaluated &&
      evaluated.statusCode === 429 &&
      !isZeroLimitQuota &&
      !isDailyQuota429 &&
      VAR_RPM_QUOTA_RE.test(raw429ErrBody);
    const isPlanBilling429 =
      evaluated &&
      evaluated.statusCode === 429 &&
      !isRpmQuota429 &&
      /plan\s+and\s+billing\s+details/i.test(raw429ErrBody);
    const isHardModelExhaustion =
      evaluated &&
      (evaluated.statusCode === 404 || isZeroLimitQuota || isDailyQuota429 || isPlanBilling429);
    const modelCooldownKeyForStep =
      geminiApiKey && step && step.model
        ? useSearch
          ? buildVarGroundingCooldownCacheKey_(geminiApiKey, step.model)
          : buildVarUngroundedCooldownCacheKey_(geminiApiKey, step.model)
        : '';
    if (useSearch) {
      if (isSearchGroundingUnavailableError_(step, evaluated)) {
        skipRemainingGrounded = true;
        shortCircuitedGrounded = true;
        if (groundingCooldownKey) {
          safeCachePutJson_(
            groundingCooldownKey,
            { unavailable: true },
            VAR_GROUNDING_COOLDOWN_TTL_SECONDS
          );
        }
      } else if (isHardModelExhaustion) {
        consecutiveGrounded429 = 0;
        transient429GroundedModels = [];
        if (stepModelKey) {
          hardExhaustedModels[stepModelKey] = true;
        }
        if (geminiApiKey && step && step.model) {
          const hardCooldownPayload = {
            unavailable: true,
            code: evaluated.statusCode,
            reason: evaluated.statusCode === 404 ? 'model_not_found' : 'quota_exhausted',
          };
          const groundedCooldownKey = buildVarGroundingCooldownCacheKey_(geminiApiKey, step.model);
          const ungroundedCooldownKey = buildVarUngroundedCooldownCacheKey_(
            geminiApiKey,
            step.model
          );
          if (groundedCooldownKey) {
            safeCachePutJson_(
              groundedCooldownKey,
              hardCooldownPayload,
              VAR_GROUNDING_COOLDOWN_TTL_SECONDS
            );
          }
          if (ungroundedCooldownKey) {
            safeCachePutJson_(
              ungroundedCooldownKey,
              hardCooldownPayload,
              VAR_GROUNDING_COOLDOWN_TTL_SECONDS
            );
          }
        }
      } else if (isRpmQuota429) {
        // Transient per-minute rate limit: back off without blacklisting this model.
        consecutiveGrounded429 = 0;
        transient429GroundedModels = [];
      } else if (evaluated && evaluated.statusCode === 429) {
        consecutiveGrounded429++;
        if (step && step.model) {
          transient429GroundedModels.push(step.model);
        }
        if (consecutiveGrounded429 >= VAR_MAX_CONSECUTIVE_GROUNDED_429) {
          for (let m = 0; m < transient429GroundedModels.length; m++) {
            const modelCooldownKey = buildVarGroundingCooldownCacheKey_(
              geminiApiKey,
              transient429GroundedModels[m]
            );
            if (modelCooldownKey) {
              safeCachePutJson_(
                modelCooldownKey,
                { unavailable: true, transient: true },
                VAR_GROUNDING_TRANSIENT_COOLDOWN_TTL_SECONDS
              );
            }
          }
          transient429GroundedModels = [];
        }
      } else {
        consecutiveGrounded429 = 0;
        transient429GroundedModels = [];
      }
    } else if (isHardModelExhaustion) {
      if (stepModelKey) {
        hardExhaustedModels[stepModelKey] = true;
      }
      if (geminiApiKey && step && step.model) {
        const hardCooldownPayload = {
          unavailable: true,
          code: evaluated.statusCode,
          reason: evaluated.statusCode === 404 ? 'model_not_found' : 'quota_exhausted',
        };
        const groundedCooldownKey = buildVarGroundingCooldownCacheKey_(geminiApiKey, step.model);
        const ungroundedCooldownKey = buildVarUngroundedCooldownCacheKey_(geminiApiKey, step.model);
        if (groundedCooldownKey) {
          safeCachePutJson_(
            groundedCooldownKey,
            hardCooldownPayload,
            VAR_GROUNDING_COOLDOWN_TTL_SECONDS
          );
        }
        if (ungroundedCooldownKey) {
          safeCachePutJson_(
            ungroundedCooldownKey,
            hardCooldownPayload,
            VAR_GROUNDING_COOLDOWN_TTL_SECONDS
          );
        }
      }
    } else if (
      evaluated &&
      evaluated.statusCode === 429 &&
      !isRpmQuota429 &&
      modelCooldownKeyForStep
    ) {
      safeCachePutJson_(
        modelCooldownKeyForStep,
        { unavailable: true, transient: true },
        VAR_GROUNDING_TRANSIENT_COOLDOWN_TTL_SECONDS
      );
    }

    // Check if there is at least one runnable step remaining after this one
    let hasNextRunnableStep = false;
    for (let nextIdx = i + 1; nextIdx < tierSteps.length; nextIdx++) {
      const nextStep = tierSteps[nextIdx];
      const nextUseSearch = Boolean(nextStep && nextStep.useSearch);
      const nextModelKey =
        nextStep && typeof nextStep.model === 'string' ? nextStep.model.trim().toLowerCase() : '';
      if (nextUseSearch && skipRemainingGrounded) {
        continue;
      }
      if (nextModelKey && hardExhaustedModels[nextModelKey]) {
        continue;
      }
      hasNextRunnableStep = true;
      break;
    }

    // Bounded jittered backoff before fallback on transient HTTP 429/503 if deadline budget permits
    if (
      hasNextRunnableStep &&
      !shortCircuitedGrounded &&
      !isHardModelExhaustion &&
      evaluated &&
      (evaluated.statusCode === 429 || evaluated.statusCode === 503)
    ) {
      const delayMs = computeVarRetryDelayMs_(evaluated.retryAfterSec);
      const remainingMs = VAR_DEADLINE_MS - (Date.now() - startMs);
      if (
        delayMs > 0 &&
        remainingMs > delayMs + VAR_MIN_REMAINING_FOR_NEXT_ATTEMPT_MS &&
        typeof Utilities !== 'undefined' &&
        Utilities &&
        typeof Utilities.sleep === 'function'
      ) {
        Utilities.sleep(delayMs);
      }
    }
  }

  return {
    success: false,
    rawResponse: lastRawResponse,
    errorDetails: batchErrors.join(' | '),
    attemptIndex: 0,
  };
}

/**
 * Context-aware guard for transfer_destination VAR verdicts.
 * Rejects genuine loans, paid loans, loan returns, and free transfers while allowing valid paid
 * permanent transfers that mention negated or prior loan/free wording (e.g. "not a loan",
 * "not a free transfer", or "made permanent for €40M after an initial loan spell").
 */
function isTransferDestinationLoanOrFree_(varResult, canonicalParsedReason, rawParsedReason) {
  const statText = String((varResult && varResult.stat) || '').trim();
  const reasonText = [canonicalParsedReason || '', rawParsedReason || ''].join(' ').trim();
  const genericLoanOrFreeRe =
    /\b(?:loan(?:ed|s)?|free\s+transfer|free\s+agent|on\s+a\s+free|for\s+free)\b/i;
  const negatedLoanOrFreeRe =
    /\b(?:not\s+(?:a\s+)?(?:loan(?:\s+(?:move|deal|spell|transfer))?|on\s+loan|free\s+transfer|free\s+agent|on\s+a\s+free|for\s+free)|non[-\s]?loan)\b/gi;

  // 1. Reject immediately when varResult.stat itself labels the move as a loan, free transfer,
  //    free agent, or €0 transfer.
  if (statText) {
    const statWithoutNegated = statText.replace(negatedLoanOrFreeRe, ' ');
    if (
      /(?:^|[^\d])(?:€\s*0+(?:[.,]0+)?(?:\s*[mkb])?|0+(?:[.,]0+)?\s*€)(?=$|[^0-9.,])/i.test(
        statText
      ) ||
      /^\s*free\s*$/i.test(statText) ||
      genericLoanOrFreeRe.test(statWithoutNegated)
    ) {
      return true;
    }
  }

  if (!reasonText) {
    return false;
  }

  // 2. Extract numeric transfer fee across fee_amount, stat, and parsed reason text.
  const feeAmount = parseNumericFee(
    varResult && varResult.fee_amount,
    [statText, reasonText].join(' ')
  );

  // 3. Strip explicit negated loan/free phrases before affirmative & fallback checks.
  const withoutNegated = reasonText.replace(negatedLoanOrFreeRe, ' ');

  // 4. Reject immediately on affirmative loan, paid-loan, or loan-return phrases even when a
  //    positive loan fee exists.
  const affirmativeLoanOrReturnRe =
    /\b(?:on\s+loan|loan\s+fee|loan\s+move|loan\s+deal|loan\s+transfer|loaned\s+(?:to|from|out|by)|sent\s+on\s+loan|joined\s+on\s+loan|signed\s+on\s+loan|moved\s+on\s+loan|loan\s+return|returned\s+from\s+(?:a\s+|his\s+|their\s+)?loan|end\s+of\s+loan|recalled\s+from\s+loan)\b/i;
  if (affirmativeLoanOrReturnRe.test(withoutNegated)) {
    return true;
  }

  // 5. Strip prior-loan clauses only when a verified positive fee or explicit permanent-transfer
  //    wording is present and no affirmative loan phrase matched.
  let sanitizedReason = withoutNegated;
  const hasExplicitPermanentWording =
    /\b(?:permanent(?:ly)?|made\s+permanent|bought\s+permanently|triggered\s+(?:the\s+)?(?:buy|purchase)\s+option|exercised\s+(?:the\s+)?(?:buy|purchase)\s+option|loan[-\s]+to[-\s]+permanent)\b/i.test(
      sanitizedReason
    );
  if (feeAmount > 0 || hasExplicitPermanentWording) {
    const priorLoanClauseRe =
      /\b(?:(?:after|following)\s+(?:an?\s+)?(?:initial\s+|previous\s+|prior\s+|earlier\s+|season[-\s]*long\s+|successful\s+|brief\s+|short\s+)?loan(?:\s+(?:spell|stint|period|stay|deal|move))?|loan[-\s]+to[-\s]+permanent)\b/gi;
    sanitizedReason = sanitizedReason.replace(priorLoanClauseRe, ' ');
  }

  // 6. Trigger td_loan_or_free when remaining sanitized text matches loan/free wording or when
  //    feeAmount <= 0 with an unnegated loan/free phrase.
  if (genericLoanOrFreeRe.test(sanitizedReason)) {
    return true;
  }
  if (feeAmount <= 0 && genericLoanOrFreeRe.test(withoutNegated)) {
    return true;
  }

  return false;
}

/**
 * Handles real-time VAR checks using a sequential waterfall of distinct search-grounded Gemini models.
 */
function handleVarCheck(payload) {
  const requestStartMs = Date.now();
  const locale = normalizeVarLocale_(payload && (payload.lang || payload.locale));
  const validationError = validateVarPayload(payload);
  if (validationError) {
    return jsonResponse_({
      status: 'error',
      accepted: false,
      isError: true,
      message: validationError,
      reason: validationError,
      reason_en: validationError,
    });
  }

  const visitorId = sanitizeVarText(payload.visitorId || '', 128);
  const sessionId = sanitizeVarText(payload.sessionId || '', 128);
  const varClientToken = sanitizeVarText(payload.varClientToken || '', 128);
  const gameId = sanitizeVarText(payload.gameId || '', 64);
  const puzzleNum = payload.puzzleNum || 0;
  const puzzleId =
    payload.puzzleId !== undefined
      ? payload.puzzleId
      : payload.contentPuzzleId !== undefined
        ? payload.contentPuzzleId
        : puzzleNum;
  const theme = sanitizeVarText(payload.theme || '', 200);
  const guess = sanitizeVarText(payload.guess || '', 150);
  const context = sanitizeVarText(payload.context || '', VAR_MAX_CONTEXT_LENGTH);
  const url = sanitizeVarText(payload.url || '', 500);
  const payloadPlayers = sanitizeVarStringArray_(payload.players, 10, 120);
  const payloadRevealedCount =
    parseInt(
      payload.revealedCount !== undefined ? payload.revealedCount : payload.revealed_count,
      10
    ) || 0;
  const payloadClubs = sanitizeVarStringArray_(payload.clubs, 10, 120);
  const payloadDestinationClub = sanitizeVarText(
    payload.destination_club || payload.destinationClub || '',
    120
  );
  const payloadTransferYear = sanitizeVarText(
    payload.transfer_year !== undefined && payload.transfer_year !== null
      ? String(payload.transfer_year)
      : payload.transferYear !== undefined && payload.transferYear !== null
        ? String(payload.transferYear)
        : '',
    32
  );
  const rawCutoffFee =
    payload.cutoff_fee !== undefined
      ? payload.cutoff_fee
      : payload.cutoffFee !== undefined
        ? payload.cutoffFee
        : undefined;
  const hasRawCutoffFee =
    rawCutoffFee !== undefined && rawCutoffFee !== null && rawCutoffFee !== '';
  let payloadCutoffFee = 0;
  if (hasRawCutoffFee) {
    if (
      typeof rawCutoffFee === 'number' &&
      Number.isFinite(rawCutoffFee) &&
      Number.isSafeInteger(rawCutoffFee) &&
      rawCutoffFee > 0
    ) {
      payloadCutoffFee = rawCutoffFee;
    } else if (typeof rawCutoffFee === 'string' && /^\d+$/.test(rawCutoffFee.trim())) {
      const parsedCutoff = Number(rawCutoffFee.trim());
      if (Number.isSafeInteger(parsedCutoff) && parsedCutoff > 0) {
        payloadCutoffFee = parsedCutoff;
      }
    }
  }
  const structuredOpts = {
    players: payloadPlayers,
    revealedCount: payloadRevealedCount,
    clubs: payloadClubs,
    destination_club: payloadDestinationClub,
    transfer_year: payloadTransferYear,
    cutoff_fee: payloadCutoffFee,
  };

  // Deduplicate repeated identical (locale, gameId, puzzleId, guess, theme, context, structuredOpts) appeals from
  // CacheService before charging rate-limit budget or upstream Gemini API calls.
  const rulingCacheKey = buildVarRulingCacheKey_(
    gameId,
    puzzleId,
    guess,
    theme,
    context,
    structuredOpts,
    locale
  );
  if (rulingCacheKey) {
    const cachedRuling = safeCacheGetJson_(rulingCacheKey);
    if (
      cachedRuling &&
      typeof cachedRuling === 'object' &&
      typeof cachedRuling.accepted === 'boolean' &&
      cachedRuling.isError !== true
    ) {
      const cachedReason = sanitizeVarText(cachedRuling.reason || '', 400);
      const cachedReasonEn = sanitizeVarText(cachedRuling.reason_en || cachedReason || '', 400);
      return jsonResponse_({
        status: 'success',
        accepted: cachedRuling.accepted === true,
        reason: cachedReason,
        reason_en: cachedReasonEn,
        stat: sanitizeVarText(cachedRuling.stat || '', 120),
        fee_amount: Number(cachedRuling.fee_amount) || 0,
        year: sanitizeVarText(cachedRuling.year || '', 32),
        from_club: sanitizeVarText(cachedRuling.from_club || '', 120),
        to_club: sanitizeVarText(cachedRuling.to_club || '', 120),
        goals: parseInt(cachedRuling.goals, 10) || 0,
        club: sanitizeVarText(cachedRuling.club || '', 120),
        appearances: sanitizeVarText(cachedRuling.appearances || '', 32),
        nationality: sanitizeVarText(cachedRuling.nationality || '', 80),
        table_number: gameId === 'anyone_but' ? parseInt(cachedRuling.table_number, 10) || 0 : 0,
        table_numbers:
          gameId === 'anyone_but' && Array.isArray(cachedRuling.table_numbers)
            ? cachedRuling.table_numbers
            : [],
        statement_a_evidence: sanitizeVarText(cachedRuling.statement_a_evidence || '', 240),
        statement_b_evidence: sanitizeVarText(cachedRuling.statement_b_evidence || '', 240),
        isError: false,
      });
    }
  }

  const scriptProps =
    typeof PropertiesService !== 'undefined' &&
    PropertiesService &&
    typeof PropertiesService.getScriptProperties === 'function'
      ? PropertiesService.getScriptProperties()
      : null;
  const geminiApiKey =
    scriptProps && typeof scriptProps.getProperty === 'function'
      ? (
          scriptProps.getProperty('VAR_GEMINI_API_KEY') ||
          scriptProps.getProperty('GEMINI_API_KEY') ||
          ''
        ).trim()
      : '';
  const keyOutageCacheKey = buildVarKeyOutageCacheKey_(geminiApiKey);
  if (keyOutageCacheKey) {
    const cachedKeyOutage = safeCacheGetJson_(keyOutageCacheKey);
    if (cachedKeyOutage && cachedKeyOutage.unavailable === true) {
      if (typeof Logger !== 'undefined' && Logger && typeof Logger.log === 'function') {
        Logger.log(
          JSON.stringify({
            event: 'var_check_cached_outage',
            gameId: gameId,
            reason: cachedKeyOutage.reason || 'HTTP 402',
          })
        );
      }
      return jsonResponse_({
        status: 'error',
        accepted: false,
        isError: true,
        message: formatVarReason_('en', 'service_unavailable'),
        reason: formatVarReason_(locale, 'service_unavailable'),
        reason_en: formatVarReason_('en', 'service_unavailable'),
      });
    }
  }

  const rateLimitResult = checkAndIncrementVarRateLimit(visitorId, sessionId, varClientToken);
  if (!rateLimitResult.allowed) {
    let rateLimitCode = 'rate_limit_window';
    if (rateLimitResult.scope === 'daily') {
      rateLimitCode = 'rate_limit_daily';
    } else if (rateLimitResult.scope === 'error') {
      rateLimitCode = 'service_unavailable';
    }
    return jsonResponse_({
      status: 'error',
      accepted: false,
      isError: true,
      rateLimited: true,
      rateLimitScope: rateLimitResult.scope || 'global',
      retryAfterSec:
        typeof rateLimitResult.retryAfterSec === 'number' ? rateLimitResult.retryAfterSec : 0,
      message: 'Rate limit exceeded. Please wait before submitting another VAR appeal.',
      reason: formatVarReason_(locale, rateLimitCode),
      reason_en: formatVarReason_('en', rateLimitCode),
    });
  }

  const timestamp = new Date().toISOString();

  const varResult = {
    accepted: false,
    reason: formatVarReason_(locale, 'var_incomplete'),
    reason_en: formatVarReason_('en', 'var_incomplete'),
    stat: '',
    fee_amount: 0,
    year: '',
    from_club: '',
    to_club: '',
    goals: 0,
    club: '',
    appearances: '',
    nationality: '',
    table_number: 0,
    table_numbers: [],
    statement_a_evidence: '',
    statement_b_evidence: '',
    isError: false,
  };

  let modelUsed = '';
  let rawResponse = '';
  let rawParsedReason = '';
  let rawParsedReasonEn = '';
  let errorDetails = '';
  let prompt = '';
  let tierUsed = 0;
  const llmStartMs = Date.now();

  if (!geminiApiKey) {
    setVarGuardReason_(varResult, locale, 'missing_api_key');
    varResult.isError = true;
    errorDetails = 'Missing GEMINI_API_KEY in Script Properties';
  } else {
    try {
      prompt = buildVarPrompt(gameId, theme, guess, context, structuredOpts, locale);

      // Sequential Gemini waterfall: prefer search-grounded models, then fall back to ungrounded
      // generateContent on active free-tier models when Search Grounding is unavailable.
      const defaultWaterfallModels = [
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-3-flash-preview',
        'gemini-3.8-flash',
        'gemini-3.6-flash',
        'gemini-helium',
        'gemini-4-hydrogen',
      ];
      const customModelsRaw = (scriptProps.getProperty('VAR_GEMINI_MODELS') || '').trim();
      const waterfallModels = [];
      if (customModelsRaw) {
        const seenCustom = {};
        const customParts = customModelsRaw.split(',');
        for (let cm = 0; cm < customParts.length; cm++) {
          const candidateModel = customParts[cm].trim();
          const candidateLower = candidateModel.toLowerCase();
          if (
            candidateModel &&
            /^[a-zA-Z0-9._-]+$/.test(candidateModel) &&
            !seenCustom[candidateLower]
          ) {
            seenCustom[candidateLower] = true;
            waterfallModels.push(candidateModel);
          }
        }
      }
      if (waterfallModels.length === 0) {
        for (let dm = 0; dm < defaultWaterfallModels.length; dm++) {
          waterfallModels.push(defaultWaterfallModels[dm]);
        }
      }
      const extraFallbackModel = (scriptProps.getProperty('VAR_FALLBACK_MODEL') || '').trim();
      if (extraFallbackModel && /^[a-zA-Z0-9._-]+$/.test(extraFallbackModel)) {
        const extraLower = extraFallbackModel.toLowerCase();
        let isDuplicateFallback = false;
        for (let wfIdx = 0; wfIdx < waterfallModels.length; wfIdx++) {
          if (waterfallModels[wfIdx].toLowerCase() === extraLower) {
            isDuplicateFallback = true;
            break;
          }
        }
        if (!isDuplicateFallback) {
          waterfallModels.push(extraFallbackModel);
        }
      }
      const waterfallSteps = [];
      for (let gIdx = 0; gIdx < waterfallModels.length; gIdx++) {
        waterfallSteps.push({
          provider: 'gemini',
          model: waterfallModels[gIdx],
          useSearch: true,
        });
      }
      for (let uIdx = 0; uIdx < waterfallModels.length; uIdx++) {
        waterfallSteps.push({
          provider: 'gemini',
          model: waterfallModels[uIdx],
          useSearch: false,
        });
      }

      let success = false;
      let usedSearchGrounding = false;
      const tierOutcome = runVarModelTierBatch_(waterfallSteps, prompt, geminiApiKey, llmStartMs);
      if (tierOutcome.rawResponse) {
        rawResponse = tierOutcome.rawResponse;
      }
      if (tierOutcome.errorDetails) {
        errorDetails = (errorDetails ? errorDetails + ' | ' : '') + tierOutcome.errorDetails;
      }

      if (tierOutcome.success && tierOutcome.parsed) {
        const parsed = tierOutcome.parsed;
        tierUsed = tierOutcome.attemptIndex || 1;
        modelUsed = tierOutcome.modelUsed;
        usedSearchGrounding = tierOutcome.usedSearch === true;
        varResult.accepted = parsed.accepted === true;
        const defaultReasonCode = varResult.accepted ? 'default_accepted' : 'default_rejected';
        rawParsedReason = sanitizeVarText(parsed.reason || '', 400);
        rawParsedReasonEn = sanitizeVarText(parsed.reason_en || '', 400);
        varResult.reason = rawParsedReason || formatVarReason_(locale, defaultReasonCode);
        varResult.reason_en =
          rawParsedReasonEn ||
          (rawParsedReason ? rawParsedReason : formatVarReason_('en', defaultReasonCode));
        varResult.stat = sanitizeVarText(parsed.stat || '', 120);
        varResult.fee_amount = parseNumericFee(parsed.fee_amount, parsed.stat || '');
        varResult.year = sanitizeVarText(parsed.year ? parsed.year.toString() : '', 32);
        varResult.from_club = sanitizeVarText(parsed.from_club || '', 120);
        varResult.to_club = sanitizeVarText(parsed.to_club || '', 120);
        varResult.goals = parseInt(parsed.goals, 10) || 0;
        varResult.club = sanitizeVarText(parsed.club || '', 120);
        varResult.appearances = sanitizeVarText(
          parsed.appearances ? parsed.appearances.toString() : '',
          32
        );
        varResult.nationality = sanitizeVarText(parsed.nationality || '', 80);
        const isAnyoneBut = gameId === 'anyone_but';
        varResult.table_number = isAnyoneBut
          ? parseInt(
              parsed.table_number || (parsed.table_numbers && parsed.table_numbers[0]) || 0,
              10
            ) || 0
          : 0;
        varResult.table_numbers = isAnyoneBut
          ? Array.isArray(parsed.table_numbers)
            ? parsed.table_numbers
                .map((n) => {
                  return parseInt(n, 10) || 0;
                })
                .filter((n) => {
                  return n > 0;
                })
            : varResult.table_number
              ? [varResult.table_number]
              : []
          : [];
        varResult.step_number = parseInt(parsed.step_number, 10) || 0;
        varResult.player_id =
          parsed.player_id !== undefined && parsed.player_id !== null
            ? sanitizeVarText(String(parsed.player_id), 64)
            : '';
        varResult.statement_a_evidence = sanitizeVarText(parsed.statement_a_evidence || '', 240);
        varResult.statement_b_evidence = sanitizeVarText(parsed.statement_b_evidence || '', 240);
        success = true;
      }

      const canonicalParsedReason = rawParsedReasonEn || rawParsedReason;
      if (!success) {
        setVarGuardReason_(varResult, locale, 'service_unavailable');
        varResult.isError = true;
      } else if (varResult.accepted && !varResult.isError) {
        // Deterministic Programmatic Threshold & Anti-Hallucination Guards (Fail-Closed)
        if (gameId === 'top_transfers') {
          const cutoffFee = hasRawCutoffFee ? payloadCutoffFee : parseCutoffFeeFromContext(context);
          const actualFee = parseNumericFee(varResult.fee_amount, varResult.stat || '');
          if (Number.isFinite(actualFee) && actualFee > 0 && !varResult.fee_amount) {
            varResult.fee_amount = actualFee;
          }
          const isNationalityMode = /nationality\s*mode|represented\s+.+?\s+internationally/i.test(
            context || ''
          );
          const isClubMode =
            !isNationalityMode &&
            /club\s*mode|incoming\s+transfers?\s+to|record\s+signings|buying\s+club|signed\s+by/i.test(
              context || ''
            );

          if (!Number.isFinite(cutoffFee) || cutoffFee <= 0) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'tt_no_cutoff');
          } else if (!isClubMode && !isNationalityMode) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'tt_no_mode');
          } else if (!Number.isFinite(actualFee) || actualFee <= 0) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'tt_no_fee', { guess: guess });
          } else if (actualFee > 250000000) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'tt_fee_ceiling', {
              fee: formatFeeForReason_(actualFee),
              guess: guess,
            });
          } else if (actualFee < cutoffFee) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'tt_fee_below_cutoff', {
              fee: formatFeeForReason_(actualFee),
              guess: guess,
              cutoff: formatFeeForReason_(cutoffFee),
            });
          } else if (
            !String(varResult.from_club || '').trim() ||
            !String(varResult.to_club || '').trim()
          ) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'tt_missing_clubs', { guess: guess });
          } else if (clubMatchesTheme_(varResult.from_club, varResult.to_club)) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'tt_self_transfer', {
              fromClub: varResult.from_club,
              toClub: varResult.to_club,
            });
          } else if (
            isClubMode &&
            (!varResult.to_club || !clubMatchesTheme_(varResult.to_club, theme))
          ) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'tt_dest_mismatch', { theme: theme });
          } else if (
            isNationalityMode &&
            (!varResult.nationality || !nationalityMatches_(varResult.nationality, theme))
          ) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'tt_nat_mismatch', {
              guess: guess,
              theme: theme,
            });
          } else if (
            !isNationalityMode &&
            varResult.from_club &&
            theme &&
            clubMatchesTheme_(varResult.from_club, theme)
          ) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'tt_outgoing_invalid', { theme: theme });
          } else if (
            hasContradictoryTransferClubsInReason_(
              canonicalParsedReason,
              varResult.from_club,
              varResult.to_club
            )
          ) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'tt_contradictory_clubs', { guess: guess });
          }
        } else if (gameId === 'top_scorers') {
          const parsedTheme = parseTopScorersTheme_(theme);
          const cutoffGoals = parseCutoffGoalsFromContext(context);
          let actualGoals = parseInt(varResult.goals, 10) || 0;
          if (!actualGoals && varResult.stat) {
            const gMatch = String(varResult.stat).match(/(\d+)\s*goals?/i);
            if (gMatch) actualGoals = parseInt(gMatch[1], 10) || 0;
          }
          if (actualGoals > 0 && !varResult.goals) {
            varResult.goals = actualGoals;
          }
          const isUclSingleSeason =
            /champions\s*league|\bucl\b/i.test((theme || '') + ' ' + (context || '')) &&
            !/all[\s-]*time|career|history/i.test((theme || '') + ' ' + (context || ''));

          if (cutoffGoals <= 0) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'ts_no_cutoff');
          } else if (actualGoals <= 0) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'ts_no_goals', { guess: guess });
          } else if (isUclSingleSeason && actualGoals > 17) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'ts_ucl_ceiling', { goals: actualGoals });
          } else if (actualGoals < cutoffGoals) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'ts_goals_below_cutoff', {
              guess: guess,
              goals: actualGoals,
              cutoff: cutoffGoals,
            });
          } else if (
            parsedTheme.mode === 'club_span' &&
            (!String(varResult.club || '').trim() ||
              !clubMatchesTheme_(varResult.club, parsedTheme.club))
          ) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'ts_club_mismatch', {
              guess: guess,
              club: parsedTheme.club,
            });
          } else if (parsedTheme.mode === 'club_span') {
            const compScopeCheck = validateClubSpanCompetitionScope_(
              varResult.stat,
              canonicalParsedReason
            );
            if (!compScopeCheck.valid) {
              varResult.accepted = false;
              if (compScopeCheck.code) {
                setVarGuardReason_(varResult, locale, compScopeCheck.code, compScopeCheck.params);
              } else {
                varResult.reason = compScopeCheck.reason;
                varResult.reason_en = compScopeCheck.reason;
              }
            } else {
              const spanCheck = validateClubSpanYearWindow_(
                varResult.year,
                canonicalParsedReason,
                parsedTheme.startYear,
                parsedTheme.endYear,
                {
                  isUngrounded: !usedSearchGrounding,
                  stat: varResult.stat,
                }
              );
              if (!spanCheck.valid) {
                varResult.accepted = false;
                if (spanCheck.code) {
                  setVarGuardReason_(varResult, locale, spanCheck.code, spanCheck.params);
                } else {
                  setVarGuardReason_(varResult, locale, 'ts_span_fallback', {
                    guess: guess,
                    startY: parsedTheme.startYear,
                    endY: parsedTheme.endYear,
                  });
                }
              }
            }
          }
        } else if (gameId === 'anyone_but') {
          let excludedName = String(theme || '')
            .replace(/^excluded(?:\s*player|\s*star)?\s*:\s*/i, '')
            .trim();
          if (!excludedName && context) {
            const exMatch = context.match(/excluded\s*(?:star|player)\s*:\s*([^.|\n]+)/i);
            if (exMatch) excludedName = exMatch[1].trim();
          }
          const validTables = parseTableNumbersList_(
            varResult.table_numbers,
            varResult.table_number
          ).filter((n) => {
            return n >= 1 && n <= 3;
          });
          varResult.table_numbers = validTables;
          varResult.table_number = validTables.length > 0 ? validTables[0] : 0;

          if (excludedName && normalizeVarText_(guess) === normalizeVarText_(excludedName)) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'ab_excluded_player', { guess: guess });
          } else if (validTables.length === 0) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'ab_invalid_table', { guess: guess });
          }
        } else if (gameId === 'passport_fc') {
          let requiredClub = String(theme || '')
            .replace(/^anchor\s*club\s*:\s*/i, '')
            .trim();
          let requiredNat = '';
          if (context) {
            const stepNatMatch = context.match(/step\s*\d+\s*\(([^)]+)\)/i);
            if (stepNatMatch) {
              requiredNat = stepNatMatch[1].trim();
            } else {
              const repMatch = context.match(/represented\s+(.+?)\s+and\s+([^.]+)/i);
              if (repMatch) {
                if (!requiredClub) requiredClub = repMatch[1].trim();
                requiredNat = repMatch[2].trim();
              }
            }
          }
          const returnedClub = varResult.club || varResult.to_club || varResult.from_club || '';
          const returnedNat = varResult.nationality || '';
          if (
            !requiredClub ||
            !requiredNat ||
            !returnedClub ||
            !returnedNat ||
            !clubMatchesTheme_(returnedClub, requiredClub) ||
            !nationalityMatches_(returnedNat, requiredNat)
          ) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'pf_mismatch', { guess: guess });
          }
        } else if (gameId === 'player_chain') {
          const requiredClubs =
            payloadClubs.length > 0 ? payloadClubs : parsePlayerChainClubsFromContext_(context);
          const substantiveClubFields = [
            varResult.from_club || '',
            varResult.to_club || '',
            varResult.stat || '',
            rawParsedReason || '',
            rawParsedReasonEn || '',
          ].filter((field) => Boolean(String(field).trim()));
          const clubEvidence = substantiveClubFields.join(' ');
          const chainEvidence = [clubEvidence, varResult.nationality || ''].join(' ');
          let allClubsMatched = requiredClubs.length > 0;
          let matchedRequiredCountry = '';
          for (let ci = 0; ci < requiredClubs.length; ci++) {
            const req = requiredClubs[ci];
            const normReq = normalizeVarText_(req);
            const isCountryReq =
              Boolean(normReq && VAR_NATIONALITY_MAP_[normReq]) && !VAR_CLUB_ALIASES_[normReq];
            if (isCountryReq) {
              const natMatched =
                (Boolean(varResult.nationality) &&
                  nationalityMatches_(varResult.nationality, req)) ||
                evidenceMentionsNationality_(chainEvidence, req);
              if (!natMatched) {
                allClubsMatched = false;
                break;
              }
              if (!matchedRequiredCountry) {
                matchedRequiredCountry = req;
              }
            } else {
              let clubMentioned = false;
              let tiedToNonSenior = false;
              let seniorSubstantiated = false;
              for (let fi = 0; fi < substantiveClubFields.length; fi++) {
                const field = substantiveClubFields[fi];
                if (!clubMentioned && evidenceMentionsClub_(field, req)) {
                  clubMentioned = true;
                }
                if (!tiedToNonSenior && evidenceTiesClubToNonSeniorSquad_(field, req)) {
                  tiedToNonSenior = true;
                }
                if (
                  !seniorSubstantiated &&
                  evidenceSubstantiatesSeniorClubAppearances_(field, req)
                ) {
                  seniorSubstantiated = true;
                }
              }
              if (!clubMentioned || (tiedToNonSenior && !seniorSubstantiated)) {
                allClubsMatched = false;
                break;
              }
            }
          }
          if (allClubsMatched && matchedRequiredCountry) {
            varResult.nationality = matchedRequiredCountry;
          }
          if (!allClubsMatched) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'pc_mismatch', { guess: guess });
          }
        } else if (gameId === 'club_connect') {
          const requiredPlayers =
            payloadPlayers.length > 0
              ? payloadPlayers
              : parseClubConnectPlayersFromContext_(context);
          const clubVerifiedPlayers =
            tierOutcome && tierOutcome.parsed && Array.isArray(tierOutcome.parsed.verified_players)
              ? sanitizeVarStringArray_(tierOutcome.parsed.verified_players, 10, 120)
              : null;
          let allFiveVerified =
            clubVerifiedPlayers !== null &&
            clubVerifiedPlayers.length >= 5 &&
            requiredPlayers.length >= 5;
          if (allFiveVerified) {
            const normVerifiedSet = {};
            for (let vi = 0; vi < clubVerifiedPlayers.length; vi++) {
              const nv = normalizeVarText_(clubVerifiedPlayers[vi]);
              if (nv) normVerifiedSet[nv] = true;
            }
            for (let pi = 0; pi < requiredPlayers.length; pi++) {
              const np = normalizeVarText_(requiredPlayers[pi]);
              if (!np || !normVerifiedSet[np]) {
                allFiveVerified = false;
                break;
              }
            }
          }
          if (requiredPlayers.length < 5) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'cc_need_5_players');
          } else if (!varResult.club || !clubMatchesTheme_(varResult.club, guess)) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'cc_club_mismatch', { guess: guess });
          } else if (!allFiveVerified) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'cc_not_all_verified', { guess: guess });
          }
        } else if (gameId === 'transfer_destination') {
          const requiredDestClub =
            payloadDestinationClub || parseTransferDestinationClubFromContext_(context);
          const fromMatchesGuess =
            Boolean(varResult.from_club) && clubMatchesTheme_(varResult.from_club, guess);
          const toMatchesDest =
            Boolean(requiredDestClub) &&
            Boolean(varResult.to_club) &&
            clubMatchesTheme_(varResult.to_club, requiredDestClub);
          const isSelfTransfer =
            Boolean(varResult.from_club) &&
            Boolean(varResult.to_club) &&
            clubMatchesTheme_(varResult.from_club, varResult.to_club);
          const reqYearMatch =
            String(payloadTransferYear || '').match(/\b((?:19|20)\d{2})\b/) ||
            String(context || '').match(/\b((?:19|20)\d{2})\b/);
          const requiredYear = reqYearMatch ? reqYearMatch[1] : '';
          const returnedYearMatch =
            String(varResult.year || '').match(/\b((?:19|20)\d{2})\b/) ||
            (!varResult.year
              ? String(canonicalParsedReason || '').match(/\b((?:19|20)\d{2})\b/) ||
                String(rawParsedReason || '').match(/\b((?:19|20)\d{2})\b/)
              : null);
          const returnedYear = returnedYearMatch ? returnedYearMatch[1] : '';
          const yearMismatch = Boolean(
            requiredYear && (!returnedYear || returnedYear !== requiredYear)
          );
          const isLoanOrFreeTransfer = isTransferDestinationLoanOrFree_(
            varResult,
            canonicalParsedReason,
            rawParsedReason
          );
          if (!requiredDestClub || !fromMatchesGuess || !toMatchesDest) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'td_club_mismatch', {
              guess: guess,
              destClub: requiredDestClub || 'the destination club',
            });
          } else if (isSelfTransfer) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'td_self_transfer');
          } else if (yearMismatch) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'td_year_mismatch', { year: requiredYear });
          } else if (isLoanOrFreeTransfer) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'td_loan_or_free');
          }
        } else if (gameId === 'this_and_that') {
          const stmtAEv = String(varResult.statement_a_evidence || '').trim();
          const stmtBEv = String(varResult.statement_b_evidence || '').trim();
          if (
            !canonicalParsedReason ||
            canonicalParsedReason.length < 12 ||
            stmtAEv.length < 8 ||
            stmtBEv.length < 8
          ) {
            varResult.accepted = false;
            setVarGuardReason_(varResult, locale, 'tat_missing_evidence');
          }
        }
      }
      if (
        success &&
        gameId === 'club_connect' &&
        !varResult.accepted &&
        !varResult.isError &&
        payloadPlayers.length > 0 &&
        payloadRevealedCount > 0 &&
        payloadRevealedCount < payloadPlayers.length
      ) {
        const reasonCandidates = [
          normalizeVarText_(varResult.reason || ''),
          normalizeVarText_(varResult.reason_en || ''),
        ].filter(Boolean);
        const hiddenPlayers = payloadPlayers.slice(payloadRevealedCount);
        const ignoredSpoilerParticles = {
          de: true,
          da: true,
          di: true,
          do: true,
          du: true,
          la: true,
          le: true,
          el: true,
          al: true,
          van: true,
          von: true,
          dos: true,
          das: true,
          del: true,
          della: true,
          der: true,
          den: true,
          ter: true,
          ten: true,
          los: true,
          las: true,
          san: true,
          santa: true,
          santo: true,
          saint: true,
        };
        let leakedHiddenPlayer = false;
        for (let ci = 0; ci < reasonCandidates.length && !leakedHiddenPlayer; ci++) {
          const normReason = reasonCandidates[ci];
          const paddedNormReason = ' ' + normReason + ' ';
          for (let hi = 0; hi < hiddenPlayers.length; hi++) {
            const normHidden = normalizeVarText_(hiddenPlayers[hi]);
            if (!normHidden) continue;
            if (normReason.includes(normHidden)) {
              leakedHiddenPlayer = true;
              break;
            }
            const hiddenTokens = normHidden.split(' ');
            for (let ti = 0; ti < hiddenTokens.length; ti++) {
              const tok = hiddenTokens[ti];
              if (tok.length >= 3 && !ignoredSpoilerParticles[tok]) {
                if (paddedNormReason.includes(' ' + tok + ' ')) {
                  leakedHiddenPlayer = true;
                  break;
                }
              }
            }
            if (leakedHiddenPlayer) break;
          }
        }
        if (leakedHiddenPlayer) {
          setVarGuardReason_(varResult, locale, 'cc_not_all_verified', { guess: guess });
        }
      }
    } catch (apiErr) {
      setVarGuardReason_(varResult, locale, 'service_unavailable');
      varResult.isError = true;
      errorDetails = (errorDetails ? errorDetails + ' | ' : '') + apiErr.toString();
    }
  }
  const llmElapsedMs = Date.now() - llmStartMs;

  // Log to "VAR Reviews" tab in Google Sheet
  const sheetsStartMs = Date.now();
  let overrideStagingOk = true;
  try {
    const sensitiveSecrets = [geminiApiKey];
    const safeErrorDetails = redactSensitiveText(errorDetails, sensitiveSecrets);
    const safeRawResponse = truncateLogText_(
      redactSensitiveText(rawResponse, sensitiveSecrets),
      VAR_LOG_MAX_RAW_RESPONSE_CHARS
    );

    const safePayloadForLog = {};
    for (const pk in payload) {
      if (Object.prototype.hasOwnProperty.call(payload, pk) && pk !== 'adminToken') {
        safePayloadForLog[pk] = payload[pk];
      }
    }
    const safeRequestPayload = truncateLogText_(
      JSON.stringify(safePayloadForLog),
      VAR_LOG_MAX_REQUEST_PAYLOAD_CHARS
    );

    const varRowData = {
      timestamp: timestamp,
      visitorId: visitorId,
      sessionId: sessionId,
      gameId: gameId,
      puzzleNum: puzzleNum,
      puzzleId: puzzleId,
      theme: theme,
      guess: guess,
      decision: varResult.isError
        ? 'ERROR'
        : varResult.accepted
          ? 'ACCEPTED (OVERRULED)'
          : 'REJECTED (STANDS)',
      reason: varResult.reason_en || varResult.reason,
      stat: varResult.stat,
      fee_amount: varResult.fee_amount,
      year: varResult.year,
      from_club: varResult.from_club,
      to_club: varResult.to_club,
      goals: varResult.goals,
      appearances: varResult.appearances,
      nationality: varResult.nationality,
      modelUsed: modelUsed,
      prompt: prompt,
      rawResponse: safeRawResponse,
      requestPayload: safeRequestPayload,
      errorDetails: safeErrorDetails,
      url: url,
    };

    const hasSheetsValuesAppend = Boolean(
      typeof Sheets !== 'undefined' &&
      Sheets &&
      Sheets.Spreadsheets &&
      Sheets.Spreadsheets.Values &&
      typeof Sheets.Spreadsheets.Values.append === 'function'
    );
    const hasSheetsValuesGet = Boolean(
      hasSheetsValuesAppend && typeof Sheets.Spreadsheets.Values.get === 'function'
    );
    let spreadsheetId = getPersistedSpreadsheetId_();
    let appendedVarReviewFast = false;
    if (
      hasSheetsValuesAppend &&
      spreadsheetId &&
      !isSheetMaintenanceWriteFreezeActive_('VAR Reviews')
    ) {
      let cachedVarHeaders = safeCacheGetJson_(SHEET_HEADERS_CACHE_KEY_VAR_REVIEWS);
      if (
        (!Array.isArray(cachedVarHeaders) || cachedVarHeaders.length < 24) &&
        hasSheetsValuesGet
      ) {
        try {
          const varHeaderRes = Sheets.Spreadsheets.Values.get(spreadsheetId, "'VAR Reviews'!1:1");
          const fetchedVarHeaders =
            varHeaderRes &&
            Array.isArray(varHeaderRes.values) &&
            Array.isArray(varHeaderRes.values[0])
              ? varHeaderRes.values[0]
              : null;
          if (fetchedVarHeaders && fetchedVarHeaders.length >= 24) {
            cachedVarHeaders = fetchedVarHeaders;
            safeCachePutJson_(
              SHEET_HEADERS_CACHE_KEY_VAR_REVIEWS,
              cachedVarHeaders,
              SHEET_HEADERS_CACHE_TTL_SECONDS
            );
          }
        } catch (sheetsHeaderErr) {
          console.warn(
            'Sheets v4 VAR Reviews header fetch failed; falling back to SpreadsheetApp:',
            sheetsHeaderErr
          );
          const safeHeaderErr = redactSensitiveText(
            String(sheetsHeaderErr),
            sensitiveSecrets
          ).slice(0, 240);
          varRowData.errorDetails =
            (varRowData.errorDetails ? varRowData.errorDetails + ' | ' : '') +
            'Sheets v4 header fallback: ' +
            safeHeaderErr;
        }
      }
      if (Array.isArray(cachedVarHeaders) && cachedVarHeaders.length > 0) {
        try {
          const fastVarRow = buildVarReviewsRow(cachedVarHeaders, varRowData);
          Sheets.Spreadsheets.Values.append(
            { values: [sanitizeRow(fastVarRow)] },
            spreadsheetId,
            "'VAR Reviews'!A1",
            { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' }
          );
          appendedVarReviewFast = true;
        } catch (sheetsApiErr) {
          console.warn(
            'Sheets v4 fast append failed; falling back to SpreadsheetApp:',
            sheetsApiErr
          );
          const safeSheetsErr = redactSensitiveText(String(sheetsApiErr), sensitiveSecrets).slice(
            0,
            240
          );
          varRowData.errorDetails =
            (varRowData.errorDetails ? varRowData.errorDetails + ' | ' : '') +
            'Sheets v4 append fallback: ' +
            safeSheetsErr;
        }
      }
    }

    let doc = null;
    const getWorkbook = () => {
      if (!doc) {
        doc = getActiveSpreadsheetAndPersistId_();
        if (!spreadsheetId) {
          spreadsheetId = getPersistedSpreadsheetId_();
        }
      }
      return doc;
    };

    if (!appendedVarReviewFast) {
      const varReviewLockHandle = acquireSheetWriteLock_(10000);
      if (!varReviewLockHandle.acquired) {
        console.warn(
          'Failed to acquire document write lock for VAR Reviews fallback; skipping append.'
        );
      } else {
        try {
          const activeDoc = getWorkbook();
          if (activeDoc) {
            let sheet = activeDoc.getSheetByName('VAR Reviews');
            if (!sheet) {
              sheet = activeDoc.insertSheet('VAR Reviews');
              safeCacheRemoveKeys_([SHEET_HEADERS_CACHE_KEY_VAR_REVIEWS]);
            }
            const varHeaders = ensureVarReviewsHeaders(sheet, { lockHeld: true });
            const varRow = buildVarReviewsRow(varHeaders, varRowData);
            sheet.appendRow(sanitizeRow(varRow));
          }
        } finally {
          releaseSheetWriteLock_(varReviewLockHandle, 'VAR Reviews fallback');
        }
      }
    }

    // If accepted, stage in "Puzzle Overrides" with Status = 'Pending' until human approval
    const resolvedOverridePuzzleId = sanitizeVarText(
      normalizeOverridePuzzleId_(puzzleId, puzzleNum),
      120
    );
    const parsePositiveStep_ = (val) => {
      const parsed = parseInt(val, 10);
      return parsed > 0 ? parsed : 0;
    };
    let resolvedStepNumber =
      parsePositiveStep_(payload.step_number) ||
      parsePositiveStep_(payload.stepNumber) ||
      parsePositiveStep_(varResult.step_number) ||
      0;
    if (
      !resolvedStepNumber &&
      (gameId === 'passport_fc' || gameId === 'player_chain' || gameId === 'transfer_destination')
    ) {
      const ctxStepMatch = String(context || '').match(/step\s*(\d+)/i);
      if (ctxStepMatch) {
        resolvedStepNumber = parseInt(ctxStepMatch[1], 10) || 0;
      }
    }
    const isAnyoneButOverride = gameId === 'anyone_but';
    const resolvedTableNumbers = isAnyoneButOverride
      ? parseTableNumbersList_(varResult.table_numbers, varResult.table_number)
      : [];
    const resolvedTableNumber = isAnyoneButOverride
      ? parseInt(varResult.table_number, 10) ||
        (resolvedTableNumbers.length > 0 ? resolvedTableNumbers[0] : 0)
      : 0;
    const hasUsablePlayerId_ = (val) =>
      val !== undefined && val !== null && String(val).trim() !== '' && String(val).trim() !== '0';
    const rawPlayerId = hasUsablePlayerId_(payload.player_id)
      ? payload.player_id
      : hasUsablePlayerId_(payload.playerId)
        ? payload.playerId
        : hasUsablePlayerId_(varResult.player_id)
          ? varResult.player_id
          : '';
    const resolvedPlayerId = sanitizeVarText(String(rawPlayerId), 64);

    if (varResult.accepted && !varResult.isError) {
      overrideStagingOk = false;
      let overrideLockHandle = null;
      let stagedNewOverride = false;
      try {
        const overrideScopeKey = buildOverrideScopeKey_(
          resolvedStepNumber,
          resolvedTableNumbers,
          resolvedTableNumber,
          gameId
        );
        const dedupKey = buildOverrideDedupKey_(
          gameId,
          resolvedOverridePuzzleId,
          guess,
          overrideScopeKey
        );
        const overrideRowValues = {
          timestamp: timestamp,
          'game id': sanitizeVarText(gameId, 64),
          'puzzle number': puzzleNum,
          'player name': sanitizeVarText(guess, 150),
          stat: sanitizeVarText(varResult.stat || '', 120),
          'fee amount': Number(varResult.fee_amount) || 0,
          year: sanitizeVarText(varResult.year || '', 32),
          'from club': sanitizeVarText(varResult.from_club || '', 120),
          'to club': sanitizeVarText(varResult.to_club || varResult.club || theme || '', 120),
          goals: parseInt(varResult.goals, 10) || 0,
          reason: sanitizeVarText(varResult.reason_en || varResult.reason || '', 400),
          status: 'Pending',
          'puzzle id': resolvedOverridePuzzleId,
          'table number': resolvedTableNumber,
          'table numbers':
            resolvedTableNumbers.length > 0 ? JSON.stringify(resolvedTableNumbers) : '',
          nationality: sanitizeVarText(varResult.nationality || '', 80),
          club: sanitizeVarText(varResult.club || '', 120),
          appearances: sanitizeVarText(varResult.appearances || '', 32),
          'step number': resolvedStepNumber,
          'player id': resolvedPlayerId,
          'applied date': '',
        };
        let statusValidationRule = null;
        if (
          typeof SpreadsheetApp !== 'undefined' &&
          SpreadsheetApp &&
          typeof SpreadsheetApp.newDataValidation === 'function'
        ) {
          statusValidationRule = SpreadsheetApp.newDataValidation()
            .requireValueInList(['Pending', 'Approved', 'Rejected'], true)
            .setAllowInvalid(false)
            .build();
        }

        overrideLockHandle = acquireSheetWriteLock_(10000);
        if (!overrideLockHandle.acquired) {
          console.error('Failed to acquire override lock for Puzzle Overrides staging; skipping.');
        }

        if (overrideLockHandle.acquired) {
          let stagedOverrideFast = false;
          if (hasSheetsValuesAppend && spreadsheetId) {
            try {
              let fastHeaderMap = safeCacheGetJson_(SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES);
              const fastKeyLookup = getShardedCacheIndexEntry_(OVERRIDE_KEYS_CACHE_KEY, dedupKey);
              const headersValid = isCompletePuzzleOverridesHeaderMap_(fastHeaderMap);
              const keysValid = fastKeyLookup.hit;
              let fastKeyIndex = null;
              let fastReady = false;
              let fastAlreadySaved = false;
              let fastIndexRebuiltFromSheet = false;

              if (headersValid && keysValid) {
                fastAlreadySaved = fastKeyLookup.found;
                fastReady = true;
              } else if (hasSheetsValuesGet) {
                if (!keysValid) {
                  const ovRes = Sheets.Spreadsheets.Values.get(spreadsheetId, "'Puzzle Overrides'");
                  const ovRows = ovRes && Array.isArray(ovRes.values) ? ovRes.values : [];
                  if (ovRows.length > 0 && Array.isArray(ovRows[0]) && ovRows[0].length > 0) {
                    const fetchedHeaderMap = buildHeaderIndexMap_(ovRows[0]);
                    if (isCompletePuzzleOverridesHeaderMap_(fetchedHeaderMap)) {
                      fastHeaderMap = fetchedHeaderMap;
                      safeCachePutJson_(
                        SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES,
                        fastHeaderMap,
                        SHEET_HEADERS_CACHE_TTL_SECONDS
                      );
                      const dedupScan = buildOverrideKeyIndexFromRows_(ovRows, dedupKey);
                      fastKeyIndex = dedupScan.overrideKeyIndex;
                      fastAlreadySaved = dedupScan.alreadySaved;
                      fastIndexRebuiltFromSheet = true;
                      fastReady = true;
                    }
                  }
                } else {
                  fastAlreadySaved = fastKeyLookup.found;
                  if (fastAlreadySaved) {
                    fastReady = true;
                  } else {
                    const ovHeaderRes = Sheets.Spreadsheets.Values.get(
                      spreadsheetId,
                      "'Puzzle Overrides'!1:1"
                    );
                    const ovHeaderRow =
                      ovHeaderRes &&
                      Array.isArray(ovHeaderRes.values) &&
                      Array.isArray(ovHeaderRes.values[0])
                        ? ovHeaderRes.values[0]
                        : [];
                    if (ovHeaderRow.length > 0) {
                      const fetchedHeaderMap = buildHeaderIndexMap_(ovHeaderRow);
                      if (isCompletePuzzleOverridesHeaderMap_(fetchedHeaderMap)) {
                        fastHeaderMap = fetchedHeaderMap;
                        safeCachePutJson_(
                          SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES,
                          fastHeaderMap,
                          SHEET_HEADERS_CACHE_TTL_SECONDS
                        );
                        fastReady = true;
                      }
                    }
                  }
                }
              }

              if (fastReady) {
                if (!fastAlreadySaved) {
                  const fastOverrideRow = buildPuzzleOverrideRow_(fastHeaderMap, overrideRowValues);
                  Sheets.Spreadsheets.Values.append(
                    { values: [sanitizeRow(fastOverrideRow)] },
                    spreadsheetId,
                    "'Puzzle Overrides'!A1",
                    { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' }
                  );
                  if (fastIndexRebuiltFromSheet && fastKeyIndex) {
                    fastKeyIndex[dedupKey] = 1;
                    putShardedCacheIndex_(
                      OVERRIDE_KEYS_CACHE_KEY,
                      fastKeyIndex,
                      OVERRIDE_KEYS_CACHE_TTL_SECONDS
                    );
                  } else {
                    updateShardedCacheIndexEntry_(
                      OVERRIDE_KEYS_CACHE_KEY,
                      dedupKey,
                      1,
                      OVERRIDE_KEYS_CACHE_TTL_SECONDS
                    );
                  }
                  stagedNewOverride = true;
                } else if (fastIndexRebuiltFromSheet && fastKeyIndex) {
                  putShardedCacheIndex_(
                    OVERRIDE_KEYS_CACHE_KEY,
                    fastKeyIndex,
                    OVERRIDE_KEYS_CACHE_TTL_SECONDS
                  );
                }
                stagedOverrideFast = true;
                overrideStagingOk = true;
              }
            } catch (ovSheetsApiErr) {
              console.warn(
                'Sheets v4 Puzzle Overrides staging failed; falling back to SpreadsheetApp:',
                ovSheetsApiErr
              );
            }
          }

          if (!stagedOverrideFast) {
            const activeDoc = getWorkbook();
            let overridesSheet = activeDoc.getSheetByName('Puzzle Overrides');
            let createdOverridesSheet = false;
            let overrideHeaderMap;
            if (!overridesSheet) {
              overridesSheet = activeDoc.insertSheet('Puzzle Overrides');
              overridesSheet.appendRow(PUZZLE_OVERRIDES_HEADERS);
              overridesSheet
                .getRange(1, 1, 1, PUZZLE_OVERRIDES_HEADERS.length)
                .setFontWeight('bold')
                .setBackground('#1c1b1b')
                .setFontColor('#39ff14');
              overrideHeaderMap = buildHeaderIndexMap_(PUZZLE_OVERRIDES_HEADERS);
              safeCachePutJson_(
                SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES,
                overrideHeaderMap,
                SHEET_HEADERS_CACHE_TTL_SECONDS
              );
              createdOverridesSheet = true;
            } else {
              overrideHeaderMap = ensurePuzzleOverridesHeaderMap_(overridesSheet);
            }

            let overrideKeyIndex = createdOverridesSheet ? {} : null;
            let alreadySaved = false;
            let indexRebuiltFromSheet = createdOverridesSheet;

            if (!createdOverridesSheet) {
              const keyLookup = getShardedCacheIndexEntry_(OVERRIDE_KEYS_CACHE_KEY, dedupKey);
              if (keyLookup.hit) {
                alreadySaved = keyLookup.found;
              } else {
                const existingRows = overridesSheet.getDataRange().getValues();
                const dedupScan = buildOverrideKeyIndexFromRows_(existingRows, dedupKey);
                overrideKeyIndex = dedupScan.overrideKeyIndex;
                alreadySaved = dedupScan.alreadySaved;
                indexRebuiltFromSheet = true;
              }
            }

            if (!alreadySaved) {
              const overrideRow = buildPuzzleOverrideRow_(overrideHeaderMap, overrideRowValues);
              overridesSheet.appendRow(sanitizeRow(overrideRow));
              if (statusValidationRule) {
                const newOverrideRow = overridesSheet.getLastRow();
                const statusColNumber =
                  (overrideHeaderMap['status'] !== undefined ? overrideHeaderMap['status'] : 11) +
                  1;
                overridesSheet
                  .getRange(newOverrideRow, statusColNumber)
                  .setDataValidation(statusValidationRule);
              }
              if (indexRebuiltFromSheet && overrideKeyIndex) {
                overrideKeyIndex[dedupKey] = 1;
                putShardedCacheIndex_(
                  OVERRIDE_KEYS_CACHE_KEY,
                  overrideKeyIndex,
                  OVERRIDE_KEYS_CACHE_TTL_SECONDS
                );
              } else {
                updateShardedCacheIndexEntry_(
                  OVERRIDE_KEYS_CACHE_KEY,
                  dedupKey,
                  1,
                  OVERRIDE_KEYS_CACHE_TTL_SECONDS
                );
              }
              stagedNewOverride = true;
            } else if (indexRebuiltFromSheet && overrideKeyIndex) {
              putShardedCacheIndex_(
                OVERRIDE_KEYS_CACHE_KEY,
                overrideKeyIndex,
                OVERRIDE_KEYS_CACHE_TTL_SECONDS
              );
            }
            overrideStagingOk = true;
          }
        }
      } catch (ovErr) {
        console.error('Failed to log puzzle override:', ovErr);
      } finally {
        releaseSheetWriteLock_(overrideLockHandle, 'Puzzle Overrides staging');
      }
      if (stagedNewOverride) {
        invalidateOverrideReadCaches_(gameId);
      }
    }
  } catch (sheetErr) {
    // Non-blocking if sheet logging fails
    if (varResult.accepted && !varResult.isError) {
      overrideStagingOk = false;
    }
    console.error('Sheet logging error:', sheetErr);
  }
  const sheetsElapsedMs = Date.now() - sheetsStartMs;
  const totalElapsedMs = Date.now() - requestStartMs;

  if (typeof Logger !== 'undefined' && Logger && typeof Logger.log === 'function') {
    Logger.log(
      JSON.stringify({
        event: 'var_check_timing',
        gameId: gameId,
        tierUsed: tierUsed,
        modelUsed: modelUsed,
        llmElapsedMs: llmElapsedMs,
        sheetsElapsedMs: sheetsElapsedMs,
        totalElapsedMs: totalElapsedMs,
        accepted: varResult.accepted === true,
        isError: varResult.isError === true,
      })
    );
  }

  const finalReason = sanitizeVarText(varResult.reason, 400);
  const finalReasonEn = sanitizeVarText(varResult.reason_en || varResult.reason, 400);
  const responsePayload = {
    status: 'success',
    accepted: varResult.accepted,
    reason: finalReason,
    reason_en: finalReasonEn,
    stat: sanitizeVarText(varResult.stat, 120),
    fee_amount: Number(varResult.fee_amount) || 0,
    year: sanitizeVarText(varResult.year, 32),
    from_club: sanitizeVarText(varResult.from_club, 120),
    to_club: sanitizeVarText(varResult.to_club, 120),
    goals: parseInt(varResult.goals, 10) || 0,
    club: sanitizeVarText(varResult.club, 120),
    appearances: sanitizeVarText(varResult.appearances, 32),
    nationality: sanitizeVarText(varResult.nationality, 80),
    table_number: varResult.table_number || 0,
    table_numbers: varResult.table_numbers || [],
    statement_a_evidence: sanitizeVarText(varResult.statement_a_evidence, 240),
    statement_b_evidence: sanitizeVarText(varResult.statement_b_evidence, 240),
    isError: varResult.isError === true,
  };

  const isUngroundedRuling = /\(Ungrounded\)/i.test(String(modelUsed || ''));
  if (rulingCacheKey && !responsePayload.isError && overrideStagingOk && !isUngroundedRuling) {
    safeCachePutJson_(rulingCacheKey, responsePayload, VAR_RULING_CACHE_TTL_SECONDS);
  }

  return jsonResponse_(responsePayload);
}

/**
 * Builds the Puzzle Overrides deduplication key index from a 2D sheet rows array
 * (where row 0 is the header row) and reports whether dedupKey is already present.
 */
function buildOverrideKeyIndexFromRows_(existingRows, dedupKey) {
  const overrideKeyIndex = {};
  let alreadySaved = false;
  const rows = Array.isArray(existingRows) ? existingRows : [];
  const existingHeaderMap = buildHeaderIndexMap_(rows.length > 0 ? rows[0] : []);
  const gidCol = existingHeaderMap['game id'] !== undefined ? existingHeaderMap['game id'] : 1;
  const pnumCol =
    existingHeaderMap['puzzle number'] !== undefined ? existingHeaderMap['puzzle number'] : 2;
  const pidCol = existingHeaderMap['puzzle id'] !== undefined ? existingHeaderMap['puzzle id'] : -1;
  const nameCol =
    existingHeaderMap['player name'] !== undefined ? existingHeaderMap['player name'] : 3;
  const stepCol =
    existingHeaderMap['step number'] !== undefined ? existingHeaderMap['step number'] : -1;
  const tblNumCol =
    existingHeaderMap['table number'] !== undefined ? existingHeaderMap['table number'] : -1;
  const tblNumsCol =
    existingHeaderMap['table numbers'] !== undefined ? existingHeaderMap['table numbers'] : -1;

  for (let r = 1; r < rows.length; r++) {
    const er = rows[r] || [];
    const existingGameId = String(er[gidCol] || '').trim();
    const existingIsAnyoneBut = existingGameId === 'anyone_but';
    const existingPid = normalizeOverridePuzzleId_(pidCol >= 0 ? er[pidCol] : '', er[pnumCol]);
    const existingScope = buildOverrideScopeKey_(
      stepCol >= 0 ? er[stepCol] : 0,
      existingIsAnyoneBut && tblNumsCol >= 0 ? er[tblNumsCol] : '',
      existingIsAnyoneBut && tblNumCol >= 0 ? er[tblNumCol] : 0,
      existingGameId
    );
    const rowKey = buildOverrideDedupKey_(existingGameId, existingPid, er[nameCol], existingScope);
    overrideKeyIndex[rowKey] = 1;
    if (rowKey === dedupKey) {
      alreadySaved = true;
    }
  }
  return { overrideKeyIndex: overrideKeyIndex, alreadySaved: alreadySaved };
}

/**
 * Validates that a cached Puzzle Overrides header map contains all 21 required headers
 * mapped to valid non-negative integer column indices.
 */
function isCompletePuzzleOverridesHeaderMap_(headerMap) {
  if (!headerMap || typeof headerMap !== 'object' || Array.isArray(headerMap)) {
    return false;
  }
  for (let i = 0; i < PUZZLE_OVERRIDES_HEADERS.length; i++) {
    const normKey = normalizeHeaderName_(PUZZLE_OVERRIDES_HEADERS[i]);
    const colIdx = headerMap[normKey];
    if (typeof colIdx !== 'number' || colIdx < 0 || Math.floor(colIdx) !== colIdx) {
      return false;
    }
  }
  return true;
}

/**
 * Assembles a Puzzle Overrides row array by normalized header name so column reordering
 * or extra columns never misalign fields.
 */
function buildPuzzleOverrideRow_(headerMap, valuesByHeader) {
  let maxIdx = PUZZLE_OVERRIDES_HEADERS.length - 1;
  for (const hKey in headerMap) {
    if (
      Object.prototype.hasOwnProperty.call(headerMap, hKey) &&
      typeof headerMap[hKey] === 'number' &&
      headerMap[hKey] > maxIdx
    ) {
      maxIdx = headerMap[hKey];
    }
  }
  const row = [];
  for (let i = 0; i <= maxIdx; i++) {
    row.push('');
  }
  for (const fieldKey in valuesByHeader) {
    if (!Object.prototype.hasOwnProperty.call(valuesByHeader, fieldKey)) continue;
    const normKey = normalizeHeaderName_(fieldKey);
    if (Object.prototype.hasOwnProperty.call(headerMap, normKey)) {
      const colIdx = headerMap[normKey];
      if (typeof colIdx === 'number' && colIdx >= 0) {
        row[colIdx] = valuesByHeader[fieldKey];
      }
    }
  }
  return row;
}

/**
 * Ensures the Puzzle Overrides sheet includes all 21 required columns and caches the full
 * normalized header index map in ScriptCache under v2.
 */
function ensurePuzzleOverridesHeaderMap_(sheet) {
  const cachedHeaderMap = safeCacheGetJson_(SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES);
  if (isCompletePuzzleOverridesHeaderMap_(cachedHeaderMap)) {
    return cachedHeaderMap;
  }

  const lastCol = sheet.getLastColumn();
  if (lastCol === 0) {
    sheet.appendRow(PUZZLE_OVERRIDES_HEADERS);
    sheet
      .getRange(1, 1, 1, PUZZLE_OVERRIDES_HEADERS.length)
      .setFontWeight('bold')
      .setBackground('#1c1b1b')
      .setFontColor('#39ff14');
    const freshHeaderMap = buildHeaderIndexMap_(PUZZLE_OVERRIDES_HEADERS);
    safeCachePutJson_(
      SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES,
      freshHeaderMap,
      SHEET_HEADERS_CACHE_TTL_SECONDS
    );
    return freshHeaderMap;
  }

  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const headerMap = buildHeaderIndexMap_(headers);
  let nextCol = lastCol + 1;

  for (let i = 0; i < PUZZLE_OVERRIDES_HEADERS.length; i++) {
    const requiredHeader = PUZZLE_OVERRIDES_HEADERS[i];
    const normKey = normalizeHeaderName_(requiredHeader);
    if (!Object.prototype.hasOwnProperty.call(headerMap, normKey)) {
      styleHeaderRange_(sheet.getRange(1, nextCol).setValue(requiredHeader), '#39ff14');
      headerMap[normKey] = nextCol - 1;
      nextCol++;
    }
  }

  safeCachePutJson_(
    SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES,
    headerMap,
    SHEET_HEADERS_CACHE_TTL_SECONDS
  );
  return headerMap;
}

/**
 * Ensures the Puzzle Overrides sheet includes Status plus all 9 extended structured columns
 * while keeping the first 12 columns backward compatible.
 * Returns the 0-based Status column index.
 */
function ensurePuzzleOverridesHeaders(sheet) {
  const headerMap = ensurePuzzleOverridesHeaderMap_(sheet);
  return headerMap['status'] !== undefined ? headerMap['status'] : 11;
}

/**
 * Parses a single row from 'Puzzle Overrides' using a header index map.
 */
function parseOverrideSheetRow_(row, headerMap, rowIndex) {
  const getCell = (headerName, fallbackIdx) => {
    const idx =
      headerMap && Object.prototype.hasOwnProperty.call(headerMap, headerName)
        ? headerMap[headerName]
        : fallbackIdx;
    return idx >= 0 && idx < row.length ? row[idx] : '';
  };

  const rawGameId = getCell('game id', 1);
  const rawPuzzleNum = getCell('puzzle number', 2);
  const rawPuzzleId = getCell('puzzle id', -1);
  const parsedPuzzleNum = parseInt(rawPuzzleNum, 10) || 0;
  const resolvedPuzzleId = sanitizeVarText(
    normalizeOverridePuzzleId_(rawPuzzleId, rawPuzzleNum),
    120
  );
  const rawTableNumber = getCell('table number', -1);
  const rawTableNumbers = getCell('table numbers', -1);
  const tableNumbers = parseTableNumbersList_(rawTableNumbers, rawTableNumber);
  const tableNumber =
    parseInt(rawTableNumber, 10) || (tableNumbers.length > 0 ? tableNumbers[0] : 0);
  const stepNumber = parseInt(getCell('step number', -1), 10) || 0;
  const rawPlayerId = getCell('player id', -1);
  const playerId =
    rawPlayerId !== undefined && rawPlayerId !== null && String(rawPlayerId).trim() !== ''
      ? sanitizeVarText(String(rawPlayerId), 64)
      : '';
  const appliedDate = sanitizeVarText(String(getCell('applied date', -1) || ''), 64);

  const record = {
    gameId: sanitizeVarText(rawGameId, 64),
    puzzleNum: parsedPuzzleNum,
    puzzleId: resolvedPuzzleId,
    player_name: sanitizeVarText(getCell('player name', 3), 150),
    stat: sanitizeVarText(getCell('stat', 4), 120),
    fee_amount: Number(getCell('fee amount', 5)) || 0,
    year: sanitizeVarText(getCell('year', 6), 32),
    from_club: sanitizeVarText(getCell('from club', 7), 120),
    to_club: sanitizeVarText(getCell('to club', 8), 120),
    goals: parseInt(getCell('goals', 9), 10) || 0,
    reason: sanitizeVarText(getCell('reason', 10), 400),
    table_number: tableNumber,
    table_numbers: tableNumbers,
    nationality: sanitizeVarText(getCell('nationality', -1), 80),
    club: sanitizeVarText(getCell('club', -1), 120),
    appearances: sanitizeVarText(getCell('appearances', -1), 32),
    step_number: stepNumber,
    player_id: playerId,
  };
  if (rowIndex !== undefined) {
    record.rowIndex = rowIndex;
    record.appliedDate = appliedDate;
  }
  return record;
}

/**
 * Shared helper for marking a human-approved row in a review/override sheet as applied.
 */
function markSheetRowApplied_(payload, config) {
  const lockHandle = acquireSheetWriteLock_(10000);
  if (!lockHandle.acquired) {
    return jsonResponse_({
      status: 'error',
      message: 'Could not acquire document write lock. Please retry.',
    });
  }

  try {
    const doc = getActiveSpreadsheetAndPersistId_();
    const sheet = doc.getSheetByName(config.sheetName);
    if (!sheet) {
      return jsonResponse_({
        status: 'error',
        message: config.sheetName + ' sheet not found',
      });
    }

    const sheetMeta = config.resolveColumns(sheet);

    const rowIndex = parseInt(payload.rowIndex, 10);
    const lastRow = sheet.getLastRow();
    if (!rowIndex || rowIndex < 2 || rowIndex > lastRow) {
      return jsonResponse_({
        status: 'error',
        message: 'Invalid rowIndex: ' + payload.rowIndex,
      });
    }

    const rowValues = sheet.getRange(rowIndex, 1, 1, sheetMeta.readColCount).getValues()[0];
    const validationResult = config.validateRow(rowValues, payload, rowIndex, sheetMeta);
    if (validationResult && validationResult.error) {
      return jsonResponse_({
        status: 'error',
        message: validationResult.error,
      });
    }

    const appliedDate = payload.appliedDate || new Date().toISOString();
    sheet.getRange(rowIndex, sheetMeta.appliedColNumber).setValue(sanitizeCellValue(appliedDate));
    config.invalidateCaches(validationResult);

    return jsonResponse_({
      status: 'success',
      rowIndex: rowIndex,
      appliedDate: appliedDate,
    });
  } finally {
    releaseSheetWriteLock_(lockHandle, 'markSheetRowApplied_');
  }
}

/**
 * Marks a human-approved row in 'Puzzle Overrides' as applied by writing the ISO timestamp
 * to the 'Applied Date' column. Must only be invoked after isValidAdminToken succeeds.
 */
function handleMarkOverrideApplied(payload) {
  return markSheetRowApplied_(payload, {
    sheetName: 'Puzzle Overrides',
    resolveColumns(overridesSheet) {
      ensurePuzzleOverridesHeaders(overridesSheet);
      const lastCol = overridesSheet.getLastColumn();
      const headerRow = lastCol > 0 ? overridesSheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
      const headerMap = buildHeaderIndexMap_(headerRow);
      const appliedColIdx =
        headerMap['applied date'] !== undefined ? headerMap['applied date'] : 20;
      return {
        headerMap: headerMap,
        readColCount: lastCol,
        appliedColNumber: appliedColIdx + 1,
      };
    },
    validateRow(rowValues, reqPayload, rowIndex, sheetMeta) {
      const parsedRow = parseOverrideSheetRow_(rowValues, sheetMeta.headerMap, rowIndex);

      if (reqPayload.gameId && parsedRow.gameId !== String(reqPayload.gameId).trim()) {
        return { error: 'Row gameId mismatch at row ' + rowIndex };
      }
      const expectedPuzzleId = normalizeOverridePuzzleId_(
        reqPayload.puzzleId,
        reqPayload.puzzleNum
      );
      if (expectedPuzzleId && parsedRow.puzzleId !== expectedPuzzleId) {
        return { error: 'Row puzzleId mismatch at row ' + rowIndex };
      }
      if (
        reqPayload.player_name &&
        parsedRow.player_name.toLowerCase() !== String(reqPayload.player_name).trim().toLowerCase()
      ) {
        return { error: 'Row player_name mismatch at row ' + rowIndex };
      }
      return { parsedRow: parsedRow };
    },
    invalidateCaches(result) {
      invalidateApprovedOverridesCache_();
      invalidateOverridesCache_(result.parsedRow.gameId);
    },
  });
}

const PUZZLE_AUDITS_SHEET_HEADER_CONFIG_ = {
  cacheKey: SHEET_HEADERS_CACHE_KEY_PUZZLE_AUDITS,
  fontColor: '#00f0ff',
  defaultHeaders: PUZZLE_AUDITS_HEADERS,
  expectedCols: [
    { name: 'Timestamp', exact: ['timestamp'] },
    { name: 'Target Date', exact: ['target date'] },
    { name: 'Puzzle Number', exact: ['puzzle number'] },
    { name: 'Status', exact: ['status'] },
    { name: 'Games Audited', exact: ['games audited'] },
    { name: 'Issues Detected', exact: ['issues detected'] },
    { name: 'Auto-Fixes Applied', exact: ['auto-fixes applied'] },
    { name: 'Execution Time (s)', exact: ['execution time (s)'] },
    { name: 'Details / Summary', exact: ['details / summary'] },
  ],
};

const PUZZLE_REVIEW_SHEET_HEADER_CONFIG_ = {
  cacheKey: SHEET_HEADERS_CACHE_KEY_PUZZLE_REVIEW,
  fontColor: '#ffd700',
  defaultHeaders: PUZZLE_REVIEW_HEADERS,
  expectedCols: [
    { name: 'Timestamp', exact: ['timestamp'] },
    { name: 'Target Date', exact: ['target date'] },
    { name: 'Game ID', exact: ['game id'] },
    { name: 'Puzzle #', exact: ['puzzle #'] },
    { name: 'Field / Player', exact: ['field / player'] },
    { name: 'Current Value', exact: ['current value'] },
    { name: 'Suggested / Correct', exact: ['suggested / correct'] },
    { name: 'Reason / Note', exact: ['reason / note'] },
    { name: 'Status (Action)', exact: ['status (action)'] },
    { name: 'Applied Date', exact: ['applied date'] },
  ],
};

function ensurePuzzleAuditsHeaders_(sheet) {
  return ensureSheetHeaders_(sheet, PUZZLE_AUDITS_SHEET_HEADER_CONFIG_);
}

function ensurePuzzleReviewHeaders_(sheet) {
  const isNew = sheet.getLastColumn() === 0;
  const headers = ensureSheetHeaders_(sheet, PUZZLE_REVIEW_SHEET_HEADER_CONFIG_);
  if (isNew && typeof sheet.setFrozenRows === 'function') {
    sheet.setFrozenRows(1);
  }
  return headers;
}

/**
 * Marks a human-approved row in 'Puzzle Review' as applied by writing the ISO timestamp
 * to the 'Applied Date' column resolved by header name.
 */
function handleMarkReviewApplied(payload) {
  return markSheetRowApplied_(payload, {
    sheetName: 'Puzzle Review',
    resolveColumns(reviewSheet) {
      ensurePuzzleReviewHeaders_(reviewSheet);
      const lastCol = reviewSheet.getLastColumn();
      const headerRow = lastCol > 0 ? reviewSheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
      const headerMap = buildHeaderIndexMap_(headerRow);
      const appliedColIdx = resolveHeaderIdx_(headerMap, 'applied date', 9);
      return {
        headerMap: headerMap,
        readColCount: Math.max(lastCol, appliedColIdx + 1),
        appliedColNumber: appliedColIdx + 1,
      };
    },
    validateRow(rowValues, reqPayload, rowIndex, sheetMeta) {
      const gameIdIdx = resolveHeaderIdx_(sheetMeta.headerMap, 'game id', 2);
      const puzzleNumIdx = resolveHeaderIdx_(sheetMeta.headerMap, 'puzzle #', 3);
      if (
        reqPayload.gameId &&
        String(rowValues[gameIdIdx] || '').trim() !== String(reqPayload.gameId).trim()
      ) {
        return { error: 'Row gameId mismatch at row ' + rowIndex };
      }
      const expectedPuzzleId = normalizeOverridePuzzleId_(
        reqPayload.puzzleId,
        reqPayload.puzzleNum
      );
      const rowPuzzleId = normalizeOverridePuzzleId_(rowValues[puzzleNumIdx], '');
      if (expectedPuzzleId && rowPuzzleId !== expectedPuzzleId) {
        return { error: 'Row puzzleId mismatch at row ' + rowIndex };
      }
      return null;
    },
    invalidateCaches() {
      invalidateApprovedReviewsCache_();
    },
  });
}

/**
 * Returns true for multi-player pool review fields where distinct players share the same field label.
 */
function isPoolReviewField_(field) {
  const normalized = String(field || '')
    .trim()
    .replace(/\s+/g, ' ');
  return /^(?:answers\s*\(table\s+\d+\)|valid_players\s*\(step\s+\d+\)|answer_names)$/i.test(
    normalized
  );
}

/**
 * Builds a normalized deduplication key for a 'Puzzle Review' entry from
 * (game_id, puzzle_num, field) — or (game_id, puzzle_num, field, correct) for pool fields.
 */
function normalizePuzzleReviewKey_(gameId, puzzleNum, field, correct) {
  function normPart(val) {
    let str = val === null || val === undefined ? '' : String(val);
    if (str.length > 1 && str.charAt(0) === "'" && /^[=+\-@\t\r]/.test(str.charAt(1))) {
      str = str.slice(1);
    }
    return str.trim().toLowerCase().replace(/\s+/g, ' ');
  }
  const baseParts = [normPart(gameId), normPart(puzzleNum), normPart(field)];
  const normCorrect = normPart(correct);
  if (isPoolReviewField_(field) && normCorrect) {
    baseParts.push(normCorrect);
  }
  return baseParts.join('\u001f');
}

/**
 * Handles daily puzzle verification cron audit reports
 */
function handlePuzzleAudit(payload) {
  const lockHandle = acquireSheetWriteLock_(10000);
  if (!lockHandle.acquired) {
    return jsonResponse_({
      status: 'error',
      message: 'Could not acquire document write lock. Please retry.',
    });
  }

  let shouldInvalidateApprovedReviewsCache = false;
  try {
    const doc = getActiveSpreadsheetAndPersistId_();
    const sheetName = 'Puzzle Audits';
    let sheet = doc.getSheetByName(sheetName);

    if (!sheet) {
      sheet = doc.insertSheet(sheetName);
    }
    const auditHeaders = ensurePuzzleAuditsHeaders_(sheet);
    const auditHeaderMap = buildHeaderIndexMap_(auditHeaders);

    const timestamp = new Date().toISOString();
    const targetDate = payload.targetDate || '';
    const puzzleNum = payload.puzzleNum || 0;
    const status = payload.status || 'UNKNOWN';
    const gamesAudited = payload.gamesAudited || '';
    const issuesCount = payload.issuesCount !== undefined ? payload.issuesCount : 0;
    const fixesCount = payload.fixesCount !== undefined ? payload.fixesCount : 0;
    const execTime = payload.execTimeSec !== undefined ? payload.execTimeSec : '';
    const summary =
      typeof payload.summary === 'object' ? JSON.stringify(payload.summary) : payload.summary || '';

    const auditRow = buildRowFromHeaderMap_(auditHeaders, auditHeaderMap, {
      timestamp: timestamp,
      'target date': targetDate,
      'puzzle number': puzzleNum,
      status: status,
      'games audited': gamesAudited,
      'issues detected': issuesCount,
      'auto-fixes applied': fixesCount,
      'execution time (s)': execTime,
      'details / summary': summary,
    });
    sheet.appendRow(sanitizeRow(auditRow));

    // Also log flagged discrepancies / suggestions into 'Puzzle Review' tab for easy human approval
    const flaggedReviews = payload.flaggedReviews || [];
    if (flaggedReviews && flaggedReviews.length > 0) {
      try {
        const reviewSheetName = 'Puzzle Review';
        let reviewSheet = doc.getSheetByName(reviewSheetName);
        if (!reviewSheet) {
          reviewSheet = doc.insertSheet(reviewSheetName);
        }
        const reviewHeaders = ensurePuzzleReviewHeaders_(reviewSheet);
        const reviewHeaderMap = buildHeaderIndexMap_(reviewHeaders);
        const gameIdIdx = resolveHeaderIdx_(reviewHeaderMap, 'game id', 2);
        const puzzleNumIdx = resolveHeaderIdx_(reviewHeaderMap, 'puzzle #', 3);
        const fieldIdx = resolveHeaderIdx_(reviewHeaderMap, 'field / player', 4);
        const suggestedIdx = resolveHeaderIdx_(reviewHeaderMap, 'suggested / correct', 6);
        const statusIdx = resolveHeaderIdx_(reviewHeaderMap, 'status (action)', 8);

        const lastRow = reviewSheet.getLastRow();
        const existingReviewKeys = new Set();
        if (lastRow > 1) {
          const readWidth = Math.max(reviewHeaders.length, reviewSheet.getLastColumn());
          const existingRows = reviewSheet.getRange(2, 1, lastRow - 1, readWidth).getValues();
          for (let r = 0; r < existingRows.length; r++) {
            const existingRow = existingRows[r];
            const existingStatus = String(existingRow[statusIdx] || '')
              .trim()
              .toLowerCase();
            if (
              existingStatus === 'pending' ||
              existingStatus === 'approved' ||
              existingStatus === 'rejected'
            ) {
              existingReviewKeys.add(
                normalizePuzzleReviewKey_(
                  existingRow[gameIdIdx],
                  existingRow[puzzleNumIdx],
                  existingRow[fieldIdx],
                  existingRow[suggestedIdx]
                )
              );
            }
          }
        }

        // Build deduplicated flagged rows in memory and write/style in a single batch
        const rows = [];
        for (let f = 0; f < flaggedReviews.length; f++) {
          const item = flaggedReviews[f];
          if (!item || typeof item !== 'object') {
            continue;
          }
          const key = normalizePuzzleReviewKey_(
            item.game_id,
            item.puzzle_num,
            item.field,
            item.correct
          );
          if (existingReviewKeys.has(key)) {
            continue;
          }
          existingReviewKeys.add(key);
          const reviewRow = buildRowFromHeaderMap_(reviewHeaders, reviewHeaderMap, {
            timestamp: timestamp,
            'target date': targetDate,
            'game id': item.game_id || '',
            'puzzle #': item.puzzle_num || '',
            'field / player': item.field || '',
            'current value': item.current || '',
            'suggested / correct': item.correct || '',
            'reason / note': item.reason || '',
            'status (action)': 'Pending',
            'applied date': '',
          });
          rows.push(sanitizeRow(reviewRow));
        }

        if (rows.length > 0) {
          const startRow = lastRow + 1;
          reviewSheet.getRange(startRow, 1, rows.length, rows[0].length).setValues(rows);

          // Build interactive dropdown in resolved Status (Action) column: Pending, Approved, Rejected
          const rule = SpreadsheetApp.newDataValidation()
            .requireValueInList(['Pending', 'Approved', 'Rejected'], true)
            .setAllowInvalid(false)
            .build();
          reviewSheet
            .getRange(startRow, statusIdx + 1, rows.length, 1)
            .setDataValidation(rule)
            .setFontWeight('bold')
            .setFontColor('#ffaa00');
          shouldInvalidateApprovedReviewsCache = true;
        }
      } catch (revErr) {
        const secrets = getConfiguredSecretsForRedaction_();
        const safeRevErr = redactSensitiveText(
          revErr && revErr.stack ? revErr.stack : String(revErr),
          secrets
        );
        const safeRevMsg = redactSensitiveText(
          revErr ? revErr.toString() : 'Puzzle Review write failed',
          secrets
        );
        console.error('Failed to log to Puzzle Review sheet:', safeRevErr);
        return errorResponse_(
          'review_sheet_write_failed',
          'Failed to write flagged reviews to Puzzle Review sheet: ' + safeRevMsg,
          true
        );
      }
    }
  } finally {
    releaseSheetWriteLock_(lockHandle, 'Puzzle Audit');
  }

  if (shouldInvalidateApprovedReviewsCache) {
    invalidateApprovedReviewsCache_();
  }

  return jsonResponse_({
    status: 'success',
    message: 'Puzzle audit logged successfully',
  });
}

/**
 * Shared read-through cached fetcher for unapplied 'Approved' rows in a review/override sheet.
 */
function getApprovedSheetRows_(config) {
  const cachedApproved = safeCacheGetJson_(config.cacheKey);
  if (Array.isArray(cachedApproved)) {
    return jsonResponse_({
      status: 'success',
      approved: cachedApproved,
    });
  }

  const doc = getActiveSpreadsheetAndPersistId_();
  const sheet = doc.getSheetByName(config.sheetName);
  const approved = [];

  if (sheet) {
    const data = sheet.getDataRange().getValues();
    const sheetContext = config.prepareSheet ? config.prepareSheet(data) : null;
    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const status = config.getStatus(row, sheetContext);
      const appliedDate = config.getAppliedDate(row, sheetContext);

      // Return rows marked 'Approved' that have not yet been marked applied
      if (status === 'Approved' && !appliedDate) {
        approved.push(config.mapRow(row, i + 1, sheetContext));
      }
    }
  }

  safeCachePutJson_(config.cacheKey, approved, APPROVED_REVIEWS_CACHE_TTL_SECONDS);

  return jsonResponse_({
    status: 'success',
    approved: approved,
  });
}

/**
 * Returns rows in 'Puzzle Review' marked 'Approved' that have not yet been applied.
 * Must only be invoked after isValidAdminToken succeeds.
 */
function handleGetApprovedReviews() {
  return getApprovedSheetRows_({
    cacheKey: APPROVED_REVIEWS_CACHE_KEY,
    sheetName: 'Puzzle Review',
    prepareSheet(data) {
      const headerRow = data.length > 0 ? data[0] : [];
      const headerMap = buildHeaderIndexMap_(headerRow);
      return {
        targetDateIdx: resolveHeaderIdx_(headerMap, 'target date', 1),
        gameIdIdx: resolveHeaderIdx_(headerMap, 'game id', 2),
        puzzleNumIdx: resolveHeaderIdx_(headerMap, 'puzzle #', 3),
        fieldIdx: resolveHeaderIdx_(headerMap, 'field / player', 4),
        currentIdx: resolveHeaderIdx_(headerMap, 'current value', 5),
        correctIdx: resolveHeaderIdx_(headerMap, 'suggested / correct', 6),
        reasonIdx: resolveHeaderIdx_(headerMap, 'reason / note', 7),
        statusIdx: resolveHeaderIdx_(headerMap, 'status (action)', 8),
        appliedIdx: resolveHeaderIdx_(headerMap, 'applied date', 9),
      };
    },
    getStatus(row, ctx) {
      return (row[ctx.statusIdx] || '').toString().trim();
    },
    getAppliedDate(row, ctx) {
      return ctx.appliedIdx < row.length ? row[ctx.appliedIdx] : '';
    },
    mapRow(row, rowIndex, ctx) {
      const rawPuzzleCell = row[ctx.puzzleNumIdx];
      const puzzleId =
        rawPuzzleCell !== undefined && rawPuzzleCell !== null ? String(rawPuzzleCell).trim() : '';
      const parsedNum = /^\d+$/.test(puzzleId) ? parseInt(puzzleId, 10) : NaN;
      const puzzleNum = !isNaN(parsedNum) && parsedNum > 0 ? parsedNum : null;
      return {
        rowIndex: rowIndex, // 1-indexed for sheet
        targetDate: row[ctx.targetDateIdx],
        gameId: row[ctx.gameIdIdx],
        puzzleId: puzzleId,
        puzzleNum: puzzleNum,
        field: row[ctx.fieldIdx],
        current: row[ctx.currentIdx],
        correct: row[ctx.correctIdx],
        reason: row[ctx.reasonIdx],
      };
    },
  });
}

/**
 * Returns rows in 'Puzzle Overrides' marked 'Approved' that have not yet been applied.
 * Must only be invoked after isValidAdminToken succeeds.
 */
function handleGetApprovedOverrides() {
  return getApprovedSheetRows_({
    cacheKey: APPROVED_OVERRIDES_CACHE_KEY,
    sheetName: 'Puzzle Overrides',
    prepareSheet(data) {
      const headerRow = data.length > 0 ? data[0] : [];
      const headerMap = buildHeaderIndexMap_(headerRow);
      return {
        headerMap: headerMap,
        statusColIdx: headerMap['status'] !== undefined ? headerMap['status'] : -1,
        appliedColIdx: headerMap['applied date'] !== undefined ? headerMap['applied date'] : -1,
      };
    },
    getStatus(row, ctx) {
      return ctx.statusColIdx >= 0 ? (row[ctx.statusColIdx] || '').toString().trim() : '';
    },
    getAppliedDate(row, ctx) {
      return ctx.appliedColIdx >= 0 && ctx.appliedColIdx < row.length
        ? (row[ctx.appliedColIdx] || '').toString().trim()
        : '';
    },
    mapRow(row, rowIndex, ctx) {
      return parseOverrideSheetRow_(row, ctx.headerMap, rowIndex);
    },
  });
}

/**
 * Returns true when a Puzzle Overrides row has a valid Applied Date strictly older than cutoffMs.
 * Empty or unparseable Applied Date values return false (fail-safe: keep serving override).
 */
function isOverrideAppliedExpired_(rawAppliedDate, cutoffMs) {
  if (rawAppliedDate === null || rawAppliedDate === undefined) {
    return false;
  }
  let appliedMs;
  if (rawAppliedDate instanceof Date) {
    appliedMs = rawAppliedDate.getTime();
  } else {
    const trimmed = String(rawAppliedDate).trim();
    if (!trimmed) {
      return false;
    }
    appliedMs = Date.parse(trimmed);
  }
  if (Number.isNaN(appliedMs)) {
    return false;
  }
  return appliedMs < cutoffMs;
}

const OVERRIDES_SHEETS_V4_MAX_BATCH_RANGES = 50;
const OVERRIDES_SHEETS_V4_MAX_CONTIGUOUS_SPAN = 200;

/**
 * Projected Sheets API v4 read for 'Puzzle Overrides':
 * 1. Resolves headerMap from SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES (or reads 1:1 in the initial batchGet).
 * 2. Reads only Status and Applied Date columns to find non-expired Approved row numbers.
 * 3. Returns immediately with [] when zero rows match.
 * 4. Fetches only matched row ranges in bounded batchGet chunks and parses via parseOverrideSheetRow_.
 * Returns { ok: true, overrides } on success or { ok: false } to trigger SpreadsheetApp fallback.
 */
function readApprovedOverridesViaSheetsV4_(spreadsheetId, graceCutoffMs) {
  if (!spreadsheetId) {
    return { ok: false };
  }
  const cutoffMs =
    typeof graceCutoffMs === 'number' && Number.isFinite(graceCutoffMs)
      ? graceCutoffMs
      : Date.now() - OVERRIDES_APPLIED_GRACE_MS;

  try {
    const quotedSheet = "'Puzzle Overrides'";
    const defaultStatusIdx = PUZZLE_OVERRIDES_HEADERS.indexOf('Status');
    const defaultAppliedIdx = PUZZLE_OVERRIDES_HEADERS.indexOf('Applied Date');

    const cachedHeaderMap = safeCacheGetJson_(SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES);
    let headerMap = isCompletePuzzleOverridesHeaderMap_(cachedHeaderMap) ? cachedHeaderMap : null;
    let statusValues = [];
    let appliedValues = [];

    if (headerMap) {
      const statusLetter = columnIndexToA1Letter_(headerMap['status']);
      const appliedLetter = columnIndexToA1Letter_(headerMap['applied date']);
      const filterBatch = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
        ranges: [
          quotedSheet + '!' + statusLetter + '2:' + statusLetter,
          quotedSheet + '!' + appliedLetter + '2:' + appliedLetter,
        ],
      });
      if (
        !filterBatch ||
        !Array.isArray(filterBatch.valueRanges) ||
        filterBatch.valueRanges.length < 2
      ) {
        return { ok: false };
      }
      statusValues = Array.isArray(filterBatch.valueRanges[0] && filterBatch.valueRanges[0].values)
        ? filterBatch.valueRanges[0].values
        : [];
      appliedValues = Array.isArray(filterBatch.valueRanges[1] && filterBatch.valueRanges[1].values)
        ? filterBatch.valueRanges[1].values
        : [];
    } else {
      const defaultStatusLetter = columnIndexToA1Letter_(defaultStatusIdx);
      const defaultAppliedLetter = columnIndexToA1Letter_(defaultAppliedIdx);
      const initBatch = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
        ranges: [
          quotedSheet + '!1:1',
          quotedSheet + '!' + defaultStatusLetter + '2:' + defaultStatusLetter,
          quotedSheet + '!' + defaultAppliedLetter + '2:' + defaultAppliedLetter,
        ],
      });
      if (!initBatch || !Array.isArray(initBatch.valueRanges) || initBatch.valueRanges.length < 3) {
        return { ok: false };
      }
      const headerGrid = Array.isArray(initBatch.valueRanges[0] && initBatch.valueRanges[0].values)
        ? initBatch.valueRanges[0].values
        : [];
      const headerRow = headerGrid.length > 0 && Array.isArray(headerGrid[0]) ? headerGrid[0] : [];
      headerMap = buildHeaderIndexMap_(headerRow);
      if (!isCompletePuzzleOverridesHeaderMap_(headerMap)) {
        console.warn(
          'Puzzle Overrides header row lacks required columns for Sheets v4 read; falling back to SpreadsheetApp.'
        );
        return { ok: false };
      }
      safeCachePutJson_(
        SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES,
        headerMap,
        SHEET_HEADERS_CACHE_TTL_SECONDS
      );

      if (
        headerMap['status'] === defaultStatusIdx &&
        headerMap['applied date'] === defaultAppliedIdx
      ) {
        statusValues = Array.isArray(initBatch.valueRanges[1] && initBatch.valueRanges[1].values)
          ? initBatch.valueRanges[1].values
          : [];
        appliedValues = Array.isArray(initBatch.valueRanges[2] && initBatch.valueRanges[2].values)
          ? initBatch.valueRanges[2].values
          : [];
      } else {
        const actualStatusLetter = columnIndexToA1Letter_(headerMap['status']);
        const actualAppliedLetter = columnIndexToA1Letter_(headerMap['applied date']);
        const reorderedBatch = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
          ranges: [
            quotedSheet + '!' + actualStatusLetter + '2:' + actualStatusLetter,
            quotedSheet + '!' + actualAppliedLetter + '2:' + actualAppliedLetter,
          ],
        });
        if (
          !reorderedBatch ||
          !Array.isArray(reorderedBatch.valueRanges) ||
          reorderedBatch.valueRanges.length < 2
        ) {
          return { ok: false };
        }
        statusValues = Array.isArray(
          reorderedBatch.valueRanges[0] && reorderedBatch.valueRanges[0].values
        )
          ? reorderedBatch.valueRanges[0].values
          : [];
        appliedValues = Array.isArray(
          reorderedBatch.valueRanges[1] && reorderedBatch.valueRanges[1].values
        )
          ? reorderedBatch.valueRanges[1].values
          : [];
      }
    }

    const matchedRowNums = [];
    for (let i = 0; i < statusValues.length; i++) {
      const rowStatusCell =
        Array.isArray(statusValues[i]) && statusValues[i].length > 0 ? statusValues[i][0] : '';
      const rowStatus = String(rowStatusCell || '').trim();
      if (rowStatus !== 'Approved') {
        continue;
      }
      const rawAppliedDate =
        i < appliedValues.length && Array.isArray(appliedValues[i]) && appliedValues[i].length > 0
          ? appliedValues[i][0]
          : '';
      if (isOverrideAppliedExpired_(rawAppliedDate, cutoffMs)) {
        continue;
      }
      matchedRowNums.push(i + 2);
    }

    if (matchedRowNums.length === 0) {
      return { ok: true, overrides: [] };
    }

    let maxColIdx = PUZZLE_OVERRIDES_HEADERS.length - 1;
    for (const hKey in headerMap) {
      if (
        Object.prototype.hasOwnProperty.call(headerMap, hKey) &&
        typeof headerMap[hKey] === 'number' &&
        headerMap[hKey] > maxColIdx
      ) {
        maxColIdx = headerMap[hKey];
      }
    }
    const endColLetter = columnIndexToA1Letter_(maxColIdx);

    const rowRanges = [];
    let spanStart = matchedRowNums[0];
    let spanEnd = matchedRowNums[0];
    for (let i = 1; i < matchedRowNums.length; i++) {
      const rowNum = matchedRowNums[i];
      if (
        rowNum === spanEnd + 1 &&
        rowNum - spanStart + 1 <= OVERRIDES_SHEETS_V4_MAX_CONTIGUOUS_SPAN
      ) {
        spanEnd = rowNum;
      } else {
        rowRanges.push(quotedSheet + '!A' + spanStart + ':' + endColLetter + spanEnd);
        spanStart = rowNum;
        spanEnd = rowNum;
      }
    }
    rowRanges.push(quotedSheet + '!A' + spanStart + ':' + endColLetter + spanEnd);

    const statusColIdx = headerMap['status'];
    const appliedColIdx = headerMap['applied date'];
    const overrides = [];

    for (
      let offset = 0;
      offset < rowRanges.length;
      offset += OVERRIDES_SHEETS_V4_MAX_BATCH_RANGES
    ) {
      const chunkRanges = rowRanges.slice(offset, offset + OVERRIDES_SHEETS_V4_MAX_BATCH_RANGES);
      const rowBatch = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
        ranges: chunkRanges,
      });
      if (!rowBatch || !Array.isArray(rowBatch.valueRanges)) {
        return { ok: false };
      }
      for (let v = 0; v < rowBatch.valueRanges.length; v++) {
        const vr = rowBatch.valueRanges[v];
        const rows = Array.isArray(vr && vr.values) ? vr.values : [];
        for (let r = 0; r < rows.length; r++) {
          const row = rows[r];
          if (!Array.isArray(row)) continue;
          const rowStatus =
            statusColIdx >= 0 && statusColIdx < row.length
              ? String(row[statusColIdx] || '').trim()
              : '';
          if (rowStatus !== 'Approved') {
            continue;
          }
          const rawAppliedDate =
            appliedColIdx >= 0 && appliedColIdx < row.length ? row[appliedColIdx] : '';
          if (isOverrideAppliedExpired_(rawAppliedDate, cutoffMs)) {
            continue;
          }
          overrides.push(parseOverrideSheetRow_(row, headerMap));
        }
      }
    }

    return { ok: true, overrides: overrides };
  } catch (sheetsReadErr) {
    console.warn(
      'Sheets v4 lookup failed for Puzzle Overrides; falling back to SpreadsheetApp:',
      sheetsReadErr
    );
    return { ok: false };
  }
}

/**
 * Lightweight zero-PII health probe for synthetic uptime monitoring (GET ?action=health).
 */
function handleHealthCheck_() {
  let cacheHealthy = false;
  try {
    const cache =
      typeof CacheService !== 'undefined' && CacheService ? CacheService.getScriptCache() : null;
    if (cache && typeof cache.get === 'function') {
      cache.get('__playmaker_health_probe__');
      cacheHealthy = true;
    }
  } catch (err) {
    cacheHealthy = false;
  }

  let varKeyOutageCached = false;
  try {
    const scriptProps =
      typeof PropertiesService !== 'undefined' && PropertiesService
        ? PropertiesService.getScriptProperties()
        : null;
    const geminiApiKey =
      scriptProps && typeof scriptProps.getProperty === 'function'
        ? (
            scriptProps.getProperty('VAR_GEMINI_API_KEY') ||
            scriptProps.getProperty('GEMINI_API_KEY') ||
            ''
          ).trim()
        : '';
    const keyOutageCacheKey = buildVarKeyOutageCacheKey_(geminiApiKey);
    if (keyOutageCacheKey) {
      const cached = safeCacheGetJson_(keyOutageCacheKey);
      varKeyOutageCached = Boolean(cached && cached.unavailable === true);
    }
  } catch (err) {
    varKeyOutageCached = false;
  }

  return jsonResponse_({
    status: 'ok',
    ok: true,
    service: 'playmaker-gas',
    cacheHealthy: cacheHealthy,
    varKeyOutageCached: varKeyOutageCached,
    timestamp: new Date().toISOString(),
  });
}

/**
 * Admin-only deep diagnostics snapshot: key sheet dimensions, installed triggers, and VAR outage status.
 */
function handleAdminDiagnostics_() {
  const sheetsReport = {};
  try {
    const ss =
      typeof SpreadsheetApp !== 'undefined' &&
      SpreadsheetApp &&
      typeof SpreadsheetApp.getActiveSpreadsheet === 'function'
        ? SpreadsheetApp.getActiveSpreadsheet()
        : null;
    const targetTabs = [
      'Events',
      'Puzzle Review',
      'VAR Reviews',
      OPEN_CHALLENGES_SHEET_NAME,
      OPEN_CHALLENGE_ENTRIES_SHEET_NAME,
      DAILY_LEADERBOARD_SHEET_NAME,
      ALLTIME_LEADERBOARD_SHEET_NAME,
      PRIVATE_LEAGUES_SHEET_NAME,
      PRIVATE_LEAGUE_MEMBERS_SHEET_NAME,
    ];
    for (let i = 0; i < targetTabs.length; i++) {
      const name = targetTabs[i];
      const sh = ss ? ss.getSheetByName(name) : null;
      sheetsReport[name] = sh
        ? {
            exists: true,
            rows: typeof sh.getLastRow === 'function' ? sh.getLastRow() : 0,
            cols: typeof sh.getLastColumn === 'function' ? sh.getLastColumn() : 0,
          }
        : { exists: false, rows: 0, cols: 0 };
    }
  } catch (err) {
    sheetsReport._error = String(err && err.message ? err.message : err);
  }

  const triggerHandlers = [];
  try {
    if (
      typeof ScriptApp !== 'undefined' &&
      ScriptApp &&
      typeof ScriptApp.getProjectTriggers === 'function'
    ) {
      const triggers = ScriptApp.getProjectTriggers();
      for (let i = 0; i < triggers.length; i++) {
        if (triggers[i] && typeof triggers[i].getHandlerFunction === 'function') {
          triggerHandlers.push(triggers[i].getHandlerFunction());
        }
      }
    }
  } catch (err) {
    triggerHandlers.push('error:' + String(err && err.message ? err.message : err));
  }

  let varKeyOutageCached = false;
  try {
    const scriptProps =
      typeof PropertiesService !== 'undefined' && PropertiesService
        ? PropertiesService.getScriptProperties()
        : null;
    const geminiApiKey =
      scriptProps && typeof scriptProps.getProperty === 'function'
        ? (
            scriptProps.getProperty('VAR_GEMINI_API_KEY') ||
            scriptProps.getProperty('GEMINI_API_KEY') ||
            ''
          ).trim()
        : '';
    const keyOutageCacheKey = buildVarKeyOutageCacheKey_(geminiApiKey);
    if (keyOutageCacheKey) {
      const cached = safeCacheGetJson_(keyOutageCacheKey);
      varKeyOutageCached = Boolean(cached && cached.unavailable === true);
    }
  } catch (err) {
    varKeyOutageCached = false;
  }

  return {
    status: 'success',
    ok: true,
    service: 'playmaker-gas',
    timestamp: new Date().toISOString(),
    sheets: sheetsReport,
    triggers: {
      count: triggerHandlers.length,
      handlers: triggerHandlers,
    },
    varKeyOutageCached: varKeyOutageCached,
  };
}

/**
 * Admin-only idempotent installer for all 5 recurring Playmaker GAS time-driven triggers.
 */
function handleEnsureTriggers_() {
  const specs = [
    { handler: 'runOutreachAttributionRollup', installer: installOutreachRollupTrigger },
    { handler: 'pruneExpiredOpenChallenges', installer: installOpenChallengePruneTrigger },
    {
      handler: 'pruneExpiredDailyLeaderboardEntries',
      installer: installDailyLeaderboardPruneTrigger,
    },
    { handler: 'runDailyBenchmarkRollup', installer: installDailyBenchmarkRollupTrigger },
    { handler: 'pruneExpiredRetentionTabs', installer: installRetentionPruneTrigger },
  ];
  const existingSet = {};
  if (
    typeof ScriptApp !== 'undefined' &&
    ScriptApp &&
    typeof ScriptApp.getProjectTriggers === 'function'
  ) {
    const triggers = ScriptApp.getProjectTriggers();
    for (let i = 0; i < triggers.length; i++) {
      if (triggers[i] && typeof triggers[i].getHandlerFunction === 'function') {
        existingSet[triggers[i].getHandlerFunction()] = true;
      }
    }
  }

  const existing = [];
  const installed = [];
  const errors = [];
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    if (existingSet[spec.handler]) {
      existing.push(spec.handler);
      continue;
    }
    try {
      if (typeof spec.installer === 'function') {
        spec.installer();
        installed.push(spec.handler);
      }
    } catch (err) {
      errors.push({
        handler: spec.handler,
        error: String(err && err.message ? err.message : err),
      });
    }
  }

  return {
    status: errors.length === 0 ? 'success' : 'partial',
    existing: existing,
    installed: installed,
    errors: errors,
  };
}

/**
 * Admin-only runner for sheet maintenance helpers. Defaults to dryRun=true unless explicitly false.
 */
function handleRunMaintenance_(payload) {
  const dryRun = payload && payload.dryRun === false ? false : true;
  const requested =
    payload && Array.isArray(payload.tasks) && payload.tasks.length > 0
      ? payload.tasks
      : ['dedupe_events', 'repair_charts', 'purge_synthetic'];
  const allowed = {
    dedupe_events: true,
    repair_charts: true,
    purge_synthetic: true,
  };
  const results = {};
  let executedCount = 0;
  let errorCount = 0;
  for (let i = 0; i < requested.length; i++) {
    const task = String(requested[i] || '')
      .trim()
      .toLowerCase();
    if (!allowed[task]) {
      results[task || 'unknown'] = { skipped: true, reason: 'unknown_task' };
      continue;
    }
    executedCount++;
    try {
      if (task === 'dedupe_events') {
        results[task] = dryRun
          ? deduplicateEventsSheetColumns({ dryRun: true })
          : deduplicateEventsSheetColumnsApply();
      } else if (task === 'repair_charts') {
        results[task] = dryRun
          ? repairAnalyticsCharts({ dryRun: true })
          : repairAnalyticsChartsApply();
      } else if (task === 'purge_synthetic') {
        results[task] = cleanupSyntheticTestSheetRows({ dryRun: dryRun });
      }
    } catch (err) {
      errorCount++;
      results[task] = { error: String(err && err.message ? err.message : err) };
    }
  }

  const ok = errorCount === 0;
  let status = 'success';
  if (errorCount > 0) {
    status = errorCount < executedCount ? 'partial_error' : 'error';
  }

  return {
    status: status,
    ok: ok,
    dryRun: dryRun,
    results: results,
  };
}

function doGet(e) {
  try {
    const params = e ? e.parameter : {};

    // ── 00. Lightweight Synthetic Health Probe ──────────────────────
    if (params && params.action === 'health') {
      return handleHealthCheck_();
    }

    // ── 0. Proxy Giphy GIF Search (keeps GIPHY_API_KEY server-side) ──
    if (params && params.action === 'giphy_search') {
      return handleGiphySearch(params);
    }

    // ── 0b. Open Challenge Fetch ────────────────────────────────────
    if (params && params.action === 'get_open_challenge') {
      return handleGetOpenChallenge_(params);
    }

    // ── 0b2. Live 1v1 Room State Fetch ──────────────────────────────
    if (params && params.action === 'get_live_room') {
      return handleGetLiveRoom_(params);
    }

    // ── 0c. Global Daily & Weekly Leaderboard Fetch ─────────────────
    if (params && params.action === 'get_daily_leaderboard') {
      return handleGetDailyLeaderboard_(params);
    }

    // ── 0d. Daily Community Benchmarks Fetch ────────────────────────
    if (params && params.action === 'get_daily_benchmarks') {
      return handleGetDailyBenchmarks_(params);
    }

    // ── 1. Get Global Overrides for Runtime App (Human-Approved ONLY) ──
    if (params && params.action === 'get_overrides') {
      const targetGameId = String(params.gameId || '').trim();
      const rawPuzzleFilter =
        params.puzzleId !== undefined && String(params.puzzleId).trim() !== ''
          ? params.puzzleId
          : params.puzzleNum !== undefined
            ? params.puzzleNum
            : '';
      const targetPuzzleId = String(rawPuzzleFilter || '').trim();

      // Reject empty puzzle filters so parseInt NaN wildcards can never leak cross-puzzle overrides
      if (!targetPuzzleId || targetPuzzleId === '0') {
        return jsonResponse_({
          status: 'success',
          overrides: [],
        });
      }

      const perGameCacheKey = getOverridesPerGameCacheKey_(targetGameId);

      const filterOverrides = (list) => {
        const matched = [];
        for (let j = 0; j < list.length; j++) {
          const item = list[j];
          const itemPuzzleId = normalizeOverridePuzzleId_(item.puzzleId, item.puzzleNum);
          if ((!targetGameId || item.gameId === targetGameId) && itemPuzzleId === targetPuzzleId) {
            matched.push(item);
          }
        }
        return matched;
      };

      const cachedAllOverrides = safeCacheGetJson_(OVERRIDES_CACHE_KEY_ALL);
      if (Array.isArray(cachedAllOverrides)) {
        return jsonResponse_({
          status: 'success',
          overrides: filterOverrides(cachedAllOverrides),
        });
      }

      if (perGameCacheKey && perGameCacheKey !== OVERRIDES_CACHE_KEY_ALL) {
        const cachedGameOverrides = safeCacheGetJson_(perGameCacheKey);
        if (Array.isArray(cachedGameOverrides)) {
          return jsonResponse_({
            status: 'success',
            overrides: filterOverrides(cachedGameOverrides),
          });
        }
      }

      const graceCutoffMs = Date.now() - OVERRIDES_APPLIED_GRACE_MS;
      let allApprovedOverrides = null;
      const persistedSpreadsheetId = getPersistedSpreadsheetId_();
      const hasSheetsBatchGet = hasSheetsValuesMethod_('batchGet');
      if (persistedSpreadsheetId && hasSheetsBatchGet) {
        const v4Result = readApprovedOverridesViaSheetsV4_(persistedSpreadsheetId, graceCutoffMs);
        if (v4Result && v4Result.ok && Array.isArray(v4Result.overrides)) {
          allApprovedOverrides = v4Result.overrides;
        }
      } else if (!persistedSpreadsheetId) {
        console.warn(
          'Sheets v4 lookup skipped for Puzzle Overrides (no persisted spreadsheet ID); falling back to SpreadsheetApp.'
        );
      }

      if (!Array.isArray(allApprovedOverrides)) {
        allApprovedOverrides = [];
        const doc = getActiveSpreadsheetAndPersistId_();
        const sheet = doc.getSheetByName('Puzzle Overrides');

        if (sheet) {
          const data = sheet.getDataRange().getValues();
          const headerRow = data.length > 0 ? data[0] : [];
          const headerMap = buildHeaderIndexMap_(headerRow);
          const statusColIdx = headerMap['status'] !== undefined ? headerMap['status'] : -1;
          const appliedColIdx =
            headerMap['applied date'] !== undefined ? headerMap['applied date'] : -1;

          for (let i = 1; i < data.length; i++) {
            const row = data[i];
            const rowStatus = statusColIdx >= 0 ? (row[statusColIdx] || '').toString().trim() : '';
            if (rowStatus !== 'Approved') {
              continue;
            }

            const rawAppliedDate =
              appliedColIdx >= 0 && appliedColIdx < row.length ? row[appliedColIdx] : '';
            if (isOverrideAppliedExpired_(rawAppliedDate, graceCutoffMs)) {
              continue;
            }

            allApprovedOverrides.push(parseOverrideSheetRow_(row, headerMap));
          }
        }
      }

      const cachedAll = safeCachePutJson_(
        OVERRIDES_CACHE_KEY_ALL,
        allApprovedOverrides,
        OVERRIDES_CACHE_TTL_SECONDS
      );
      if (!cachedAll && perGameCacheKey && perGameCacheKey !== OVERRIDES_CACHE_KEY_ALL) {
        const perGameList = [];
        for (let k = 0; k < allApprovedOverrides.length; k++) {
          if (allApprovedOverrides[k].gameId === targetGameId) {
            perGameList.push(allApprovedOverrides[k]);
          }
        }
        safeCachePutJson_(perGameCacheKey, perGameList, OVERRIDES_CACHE_TTL_SECONDS);
      }

      const overrides = filterOverrides(allApprovedOverrides);

      return jsonResponse_({
        status: 'success',
        overrides: overrides,
      });
    }

    // Reject unknown or removed actions (such as repair_feedback) with JSON error
    if (params && params.action) {
      return jsonResponse_({
        status: 'error',
        message: 'Unsupported action',
      });
    }
  } catch (err) {
    const requestSecrets = [];
    if (e && e.parameter) {
      if (typeof e.parameter.adminToken === 'string' && e.parameter.adminToken.trim()) {
        requestSecrets.push(e.parameter.adminToken.trim());
      }
      if (typeof e.parameter.token === 'string' && e.parameter.token.trim()) {
        requestSecrets.push(e.parameter.token.trim());
      }
    }
    const secrets = getConfiguredSecretsForRedaction_(requestSecrets);
    const safeErrMsg = redactSensitiveText(err ? err.toString() : 'Unknown error', secrets);
    const safeErrDetail = redactSensitiveText(err && err.stack ? err.stack : safeErrMsg, secrets);
    console.error('[doGet] Uncaught error:', safeErrDetail);
    return errorResponse_('internal_error', safeErrMsg, false);
  }

  return HtmlService.createHtmlOutput(
    '<h3>FootyArcade Analytics & VAR Webhook is active!</h3><p>Send a POST request with event, feedback, or VAR review data.</p>'
  );
}

/**
 * Atomically checks and increments per-minute and daily Giphy upstream fetch
 * counters in ScriptCache under a short-lived script lock.
 * Fails closed (returns false) if either budget is exhausted or if LockService
 * / CacheService is unavailable, times out, or throws.
 */
function consumeGiphyFetchBudget_(cache) {
  const PER_MINUTE_BUDGET = 30;
  const DAILY_BUDGET = 1000;
  const LOCK_TIMEOUT_MS = 3000;
  const MINUTE_TTL_SECONDS = 120;
  const DAILY_TTL_SECONDS = 21600; // 6 hours (Apps Script CacheService maximum)

  let lock = null;
  let lockAcquired = false;
  try {
    const activeCache = cache || CacheService.getScriptCache();
    if (!activeCache) {
      return false;
    }

    const now = new Date();
    const minuteBucket = Math.floor(now.getTime() / 60000);
    const utcDay = now.toISOString().slice(0, 10);
    const minuteKey = 'giphy_budget_min_' + minuteBucket;
    const dayKey = 'giphy_budget_day_' + utcDay;

    lock = LockService.getScriptLock();
    if (!lock || !lock.tryLock(LOCK_TIMEOUT_MS)) {
      return false;
    }
    lockAcquired = true;

    let rawMin;
    let rawDay;
    if (typeof activeCache.getAll === 'function') {
      const budgetValues = activeCache.getAll([minuteKey, dayKey]);
      if (!budgetValues || typeof budgetValues !== 'object') {
        return false;
      }
      rawMin = budgetValues[minuteKey];
      rawDay = budgetValues[dayKey];
    } else {
      rawMin = activeCache.get(minuteKey);
      rawDay = activeCache.get(dayKey);
    }
    const minCount =
      rawMin !== null && rawMin !== undefined && rawMin !== '' ? parseInt(rawMin, 10) : 0;
    const dayCount =
      rawDay !== null && rawDay !== undefined && rawDay !== '' ? parseInt(rawDay, 10) : 0;

    if (isNaN(minCount) || minCount < 0 || isNaN(dayCount) || dayCount < 0) {
      return false;
    }

    if (minCount >= PER_MINUTE_BUDGET || dayCount >= DAILY_BUDGET) {
      return false;
    }

    activeCache.put(minuteKey, String(minCount + 1), MINUTE_TTL_SECONDS);
    activeCache.put(dayKey, String(dayCount + 1), DAILY_TTL_SECONDS);
    return true;
  } catch (budgetErr) {
    console.warn('Giphy fetch budget check failed closed:', budgetErr);
    return false;
  } finally {
    if (lock && lockAcquired) {
      try {
        lock.releaseLock();
      } catch (releaseErr) {
        console.warn('Giphy budget lock release failed:', releaseErr);
      }
    }
  }
}

/**
 * Proxies Giphy GIF searches server-side using GIPHY_API_KEY from Script Properties.
 * Validates, normalizes, and length-limits the query, caches candidate URLs via
 * CacheService, enforces per-minute and daily upstream fetch budgets on cache misses,
 * and returns only a single selected GIF URL.
 */
function handleGiphySearch(params) {
  const MAX_QUERY_LENGTH = 80;
  const CACHE_TTL_SECONDS = 21600; // 6 hours (Apps Script CacheService maximum)
  const EMPTY_CACHE_TTL_SECONDS = 600; // 10 minutes for empty results

  try {
    const rawQuery = (params && (params.q !== undefined ? params.q : params.query)) || '';
    let normalizedRaw = String(rawQuery);
    if (typeof normalizedRaw.normalize === 'function') {
      normalizedRaw = normalizedRaw.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }
    const query = normalizedRaw
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_QUERY_LENGTH)
      .trim();

    if (!query) {
      return jsonResponse_({
        status: 'error',
        gifUrl: null,
        message: 'Missing query parameter',
      });
    }

    const scriptProps = PropertiesService.getScriptProperties();
    const giphyApiKey = (scriptProps.getProperty('GIPHY_API_KEY') || '').trim();
    if (!giphyApiKey) {
      return jsonResponse_({
        status: 'error',
        gifUrl: null,
        message: 'GIPHY_API_KEY is not configured',
      });
    }

    const cacheKey = 'giphy_v1_' + query;
    let cache = null;
    try {
      cache = CacheService.getScriptCache();
      const cachedRaw = cache ? cache.get(cacheKey) : null;
      if (cachedRaw) {
        const cachedUrls = JSON.parse(cachedRaw);
        if (Array.isArray(cachedUrls)) {
          const cachedSelected =
            cachedUrls.length > 0
              ? cachedUrls[Math.floor(Math.random() * cachedUrls.length)]
              : null;
          return jsonResponse_({
            status: 'success',
            gifUrl: cachedSelected,
          });
        }
      }
    } catch (cacheReadErr) {
      console.warn('Giphy cache read failed:', cacheReadErr);
    }

    if (!consumeGiphyFetchBudget_(cache)) {
      return jsonResponse_({
        status: 'error',
        gifUrl: null,
        message: 'Giphy rate limit exceeded',
      });
    }

    const giphyUrl =
      'https://api.giphy.com/v1/gifs/search?api_key=' +
      encodeURIComponent(giphyApiKey) +
      '&q=' +
      encodeURIComponent(query) +
      '&limit=10&rating=g';

    const res = UrlFetchApp.fetch(giphyUrl, {
      method: 'get',
      muteHttpExceptions: true,
    });

    if (res.getResponseCode() !== 200) {
      return jsonResponse_({
        status: 'error',
        gifUrl: null,
        message: 'Giphy upstream error',
      });
    }

    const data = JSON.parse(res.getContentText() || '{}');
    const items = data && Array.isArray(data.data) ? data.data : [];
    const candidates = [];
    const maxCandidates = Math.min(items.length, 5);

    for (let i = 0; i < maxCandidates; i++) {
      const gifObj = items[i];
      const images = gifObj && gifObj.images ? gifObj.images : null;
      const candidateUrl = images
        ? (images.downsized_medium && images.downsized_medium.url) ||
          (images.fixed_height && images.fixed_height.url) ||
          (images.original && images.original.url) ||
          ''
        : '';
      if (candidateUrl && /^https?:\/\//i.test(candidateUrl)) {
        candidates.push(candidateUrl);
      }
    }

    if (cache) {
      try {
        cache.put(
          cacheKey,
          JSON.stringify(candidates),
          candidates.length > 0 ? CACHE_TTL_SECONDS : EMPTY_CACHE_TTL_SECONDS
        );
      } catch (cacheWriteErr) {
        console.warn('Giphy cache write failed:', cacheWriteErr);
      }
    }

    const selectedUrl =
      candidates.length > 0 ? candidates[Math.floor(Math.random() * candidates.length)] : null;

    return jsonResponse_({
      status: 'success',
      gifUrl: selectedUrl,
    });
  } catch (err) {
    // Do not return raw err.toString() in case it includes the request URL with api_key
    return jsonResponse_({
      status: 'error',
      gifUrl: null,
      message: 'Giphy lookup failed',
    });
  }
}

/**
 * Repairs historical corrupted rows in the 'Feedback' sheet where UUIDs were shifted into Category/Message.
 * Intended to be run manually from the Apps Script editor toolbar only (not exposed over HTTP).
 */
function repairFeedbackSheet() {
  try {
    const doc = getActiveSpreadsheetAndPersistId_();
    const sheet = doc.getSheetByName('Feedback');
    if (!sheet) {
      return { status: 'error', message: "No 'Feedback' sheet found" };
    }

    // Ensure headers exist and have Visitor ID & Session ID
    const headers = ensureFeedbackHeaders(sheet);
    const numCols = headers.length;
    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) {
      return {
        status: 'success',
        message: 'No data rows to repair',
        repairedRows: 0,
        totalRows: 0,
      };
    }

    const colMap = {};
    for (let i = 0; i < headers.length; i++) {
      const hl = (headers[i] || '').toString().trim().toLowerCase();
      if (hl.includes('time') || hl.includes('date')) {
        colMap['timestamp'] = i;
      } else if (hl.includes('visitor')) {
        colMap['visitorId'] = i;
      } else if (hl.includes('session')) {
        colMap['sessionId'] = i;
      } else if (hl.includes('category') || hl.includes('type')) {
        colMap['category'] = i;
      } else if (hl.includes('message') || hl.includes('feedback') || hl.includes('comment')) {
        colMap['message'] = i;
      } else if (hl.includes('email')) {
        colMap['email'] = i;
      } else if (hl.includes('url') || hl.includes('page')) {
        colMap['url'] = i;
      }
    }

    const catIdx = colMap['category'] !== undefined ? colMap['category'] : 1;
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    // Read all data rows
    const dataRange = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn());
    const rows = dataRange.getValues();
    let repairedCount = 0;

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const valInCat = (row[catIdx] || '').toString().trim();

      // Check if category column has a UUID (corrupted by shifted visitorId)
      if (uuidRegex.test(valInCat)) {
        // Row was previously inserted as: [timestamp, visitorId, sessionId, category, message, email, url]
        const origTs = row[0];
        const trueVisitorId = row[1] || '';
        const trueSessionId = row[2] || '';
        const trueCategory = row[3] || '';
        const trueMessage = row[4] || '';
        const trueEmail = row[5] || '';
        const trueUrl = row[6] || '';

        const correctedRow = new Array(numCols).fill('');
        if (colMap['timestamp'] !== undefined) correctedRow[colMap['timestamp']] = origTs;
        if (colMap['visitorId'] !== undefined) correctedRow[colMap['visitorId']] = trueVisitorId;
        if (colMap['sessionId'] !== undefined) correctedRow[colMap['sessionId']] = trueSessionId;
        if (colMap['category'] !== undefined) correctedRow[colMap['category']] = trueCategory;
        if (colMap['message'] !== undefined) correctedRow[colMap['message']] = trueMessage;
        if (colMap['email'] !== undefined) correctedRow[colMap['email']] = trueEmail;
        if (colMap['url'] !== undefined) correctedRow[colMap['url']] = trueUrl;

        // Update row in sheet (row index is r + 2 because 1-indexed and header is row 1)
        sheet.getRange(r + 2, 1, 1, numCols).setValues([sanitizeRow(correctedRow)]);
        repairedCount++;
      }
    }

    const result = {
      status: 'success',
      message: 'Feedback sheet processed successfully',
      repairedRows: repairedCount,
      totalRows: rows.length,
    };
    Logger.log(JSON.stringify(result));
    return result;
  } catch (err) {
    Logger.log('Error repairing feedback sheet: ' + err.toString());
    return { status: 'error', message: err.toString() };
  }
}

/**
 * Shared coordinator for compacting and deleting rows from the 'Events' sheet inside an
 * already-acquired DocumentLock, flushing Sheets writes, and shifting both Daily Benchmark
 * and Outreach Attribution rollup watermarks (plus their V1 boundary-row fingerprints) by
 * each watermark's exact count of deleted rows at or before that watermark (clamped >= 1).
 *
 * Caller MUST hold DocumentLock before invoking this helper.
 *
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} doc
 * @param {GoogleAppsScript.Spreadsheet.Sheet} eventsSheet
 * @param {{
 *   headerMap?: Object,
 *   numCols?: number,
 *   deletedRowNumbers: number[],
 *   keptRows?: Array<Array<*>>,
 *   isContiguousPrefix?: boolean,
 *   flushLabel?: string,
 *   benchmarkWatermark?: number|null,
 *   outreachWatermark?: number|null
 * }} options
 */
function compactAndDeleteEventsRowsWithWatermarkShift_(doc, eventsSheet, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const deletedRowNumbers = Array.isArray(opts.deletedRowNumbers)
    ? opts.deletedRowNumbers.filter((n) => typeof n === 'number' && Number.isFinite(n) && n >= 2)
    : [];
  const prevBenchmarkWatermark =
    opts.benchmarkWatermark !== undefined
      ? opts.benchmarkWatermark
      : readEventsWatermark_(BENCHMARK_ROLLUP_EVENTS_WATERMARK_PROP_KEY);
  const prevOutreachWatermark =
    opts.outreachWatermark !== undefined
      ? opts.outreachWatermark
      : readEventsWatermark_(OUTREACH_ROLLUP_EVENTS_WATERMARK_PROP_KEY);

  if (!eventsSheet || deletedRowNumbers.length === 0) {
    return {
      deletedCount: 0,
      benchmarkWatermarkBefore: prevBenchmarkWatermark,
      benchmarkWatermark: prevBenchmarkWatermark,
      benchmarkWatermarkShiftedBy: 0,
      outreachWatermarkBefore: prevOutreachWatermark,
      outreachWatermark: prevOutreachWatermark,
      outreachWatermarkShiftedBy: 0,
    };
  }

  const deletedCount = deletedRowNumbers.length;
  const isContiguousPrefixFromRow2 =
    Boolean(opts.isContiguousPrefix) &&
    deletedRowNumbers[0] === 2 &&
    deletedRowNumbers[deletedCount - 1] === 1 + deletedCount;

  if (isContiguousPrefixFromRow2) {
    eventsSheet.deleteRows(2, deletedCount);
  } else {
    const keptRows = Array.isArray(opts.keptRows) ? opts.keptRows : [];
    const numCols =
      typeof opts.numCols === 'number' && opts.numCols > 0
        ? Math.floor(opts.numCols)
        : typeof eventsSheet.getLastColumn === 'function'
          ? Math.max(1, eventsSheet.getLastColumn())
          : 1;
    if (keptRows.length > 0) {
      const normalizedKept = keptRows.map((r) => {
        const copy = Array.isArray(r) ? r.slice(0, numCols) : [];
        while (copy.length < numCols) copy.push('');
        return sanitizeRow(copy);
      });
      eventsSheet.getRange(2, 1, normalizedKept.length, numCols).setValues(normalizedKept);
    }
    eventsSheet.deleteRows(2 + keptRows.length, deletedCount);
  }

  safeSpreadsheetFlush_(opts.flushLabel || 'Events row deletion');

  let benchmarkShift = 0;
  let outreachShift = 0;
  for (let i = 0; i < deletedRowNumbers.length; i++) {
    const rowNum = deletedRowNumbers[i];
    if (prevBenchmarkWatermark !== null && rowNum <= prevBenchmarkWatermark) {
      benchmarkShift += 1;
    }
    if (prevOutreachWatermark !== null && rowNum <= prevOutreachWatermark) {
      outreachShift += 1;
    }
  }

  const spreadsheetId = resolveSpreadsheetIdForSheetsApi_(doc);
  const headerMap = opts.headerMap && typeof opts.headerMap === 'object' ? opts.headerMap : {};
  let newBenchmarkWatermark = prevBenchmarkWatermark;
  let newOutreachWatermark = prevOutreachWatermark;

  if (prevBenchmarkWatermark !== null) {
    newBenchmarkWatermark = Math.max(1, prevBenchmarkWatermark - benchmarkShift);
    shiftDailyBenchmarkWatermarkAfterPrune_(
      eventsSheet,
      spreadsheetId,
      newBenchmarkWatermark,
      headerMap
    );
  }
  if (prevOutreachWatermark !== null) {
    newOutreachWatermark = Math.max(1, prevOutreachWatermark - outreachShift);
    shiftOutreachWatermarkAfterPrune_(eventsSheet, spreadsheetId, newOutreachWatermark, headerMap);
  }

  return {
    deletedCount: deletedCount,
    benchmarkWatermarkBefore: prevBenchmarkWatermark,
    benchmarkWatermark: newBenchmarkWatermark,
    benchmarkWatermarkShiftedBy: benchmarkShift,
    outreachWatermarkBefore: prevOutreachWatermark,
    outreachWatermark: newOutreachWatermark,
    outreachWatermarkShiftedBy: outreachShift,
  };
}

/**
 * Editor-only maintenance utility to audit and remove historical synthetic CI rows
 * from 'Events' (oc_err* rows, non-production URLs, and synthetic CI error bursts)
 * and 'Open_Challenges' / 'Open_Challenge_Entries' (localhost and oc_err* rows).
 *
 * Defaults to dry-run mode ({ dryRun: true }) so running directly from the Apps Script
 * editor toolbar safely reports exact row counts without modifying any sheet.
 * Intentionally editor-only and never exposed over HTTP doGet or doPost.
 *
 * @param {{
 *   dryRun?: boolean,
 *   includeErrorBursts?: boolean,
 *   burstThreshold?: number,
 *   burstWindowMs?: number,
 *   maxExecutionMs?: number,
 *   timer?: { isExpired: function(): boolean, elapsedMs: function(): number }
 * }=} options
 */
function cleanupSyntheticTestSheetRows(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const dryRun = opts.dryRun !== false;
  const includeErrorBursts = opts.includeErrorBursts !== false;
  const burstThreshold =
    typeof opts.burstThreshold === 'number' && opts.burstThreshold >= 2
      ? Math.floor(opts.burstThreshold)
      : 5;
  const burstWindowMs =
    typeof opts.burstWindowMs === 'number' && opts.burstWindowMs > 0
      ? opts.burstWindowMs
      : 10 * 60 * 1000;
  const timer =
    opts.timer && typeof opts.timer.isExpired === 'function'
      ? opts.timer
      : createExecutionTimer_(opts.maxExecutionMs);

  const eventsSummary = {
    scanned: 0,
    matched: 0,
    deleted: 0,
    kept: 0,
    benchmarkWatermark: null,
    benchmarkWatermarkShiftedBy: 0,
    outreachWatermark: null,
    outreachWatermarkShiftedBy: 0,
    byReason: {
      ocErr: 0,
      nonProdUrl: 0,
      linkedSyntheticVisitor: 0,
      syntheticErrorBurst: 0,
    },
  };
  const openChallengesSummary = {
    scanned: 0,
    matched: 0,
    deleted: 0,
    kept: 0,
  };
  const openChallengeEntriesSummary = {
    scanned: 0,
    matched: 0,
    deleted: 0,
    kept: 0,
  };

  const buildTimeBudgetResult = () => {
    const anyDeleted =
      eventsSummary.deleted > 0 ||
      openChallengesSummary.deleted > 0 ||
      openChallengeEntriesSummary.deleted > 0;
    const budgetResult = {
      status: 'success',
      dryRun: dryRun,
      skipped: !anyDeleted,
      partial: true,
      reason: 'time_budget_exceeded',
      elapsedMs: typeof timer.elapsedMs === 'function' ? timer.elapsedMs() : 0,
      events: eventsSummary,
      openChallenges: openChallengesSummary,
      openChallengeEntries: openChallengeEntriesSummary,
    };
    Logger.log(JSON.stringify(budgetResult));
    return budgetResult;
  };

  if (timer.isExpired()) {
    return buildTimeBudgetResult();
  }

  let lockHandle = null;
  let writeFreezeSet = false;
  try {
    if (!dryRun) {
      lockHandle = acquireSheetWriteLock_(ANALYTICS_BATCH_LOCK_TIMEOUT_MS);
      if (!lockHandle.acquired) {
        const busyResult = {
          status: 'error',
          code: 'lock_timeout',
          dryRun: false,
          message: 'Could not acquire document lock for sheet cleanup',
        };
        Logger.log(JSON.stringify(busyResult));
        return busyResult;
      }
      setEventsMaintenanceWriteFreeze_('cleanupSyntheticTestSheetRows');
      writeFreezeSet = true;
    }

    const doc = getActiveSpreadsheetAndPersistId_();

    // 1. Clean up Events sheet
    const eventsSheet = doc.getSheetByName('Events');
    if (eventsSheet && eventsSheet.getLastRow() >= 2) {
      if (timer.isExpired()) {
        return buildTimeBudgetResult();
      }
      const eData = eventsSheet.getDataRange().getValues();
      const headerRow = eData[0] || [];
      const numCols = headerRow.length;
      const eHeaderMap = buildHeaderIndexMap_(headerRow);
      const tsIdx = resolveHeaderIdx_(eHeaderMap, 'timestamp', 0);
      const eventNameIdx = resolveHeaderIdx_(eHeaderMap, 'event name', 1);
      const extraDetailsIdx = resolveHeaderIdx_(eHeaderMap, 'extra details', 16);
      const urlIdx = resolveHeaderIdx_(eHeaderMap, 'url', 17);
      const visitorIdIdx = resolveHeaderIdx_(eHeaderMap, 'visitor id', 18);
      const reasonIdx = resolveHeaderIdx_(eHeaderMap, 'reason', -1);
      const challengeIdIdx = resolveHeaderIdx_(eHeaderMap, 'challenge id', -1);

      const dataRows = eData.slice(1);
      eventsSummary.scanned = dataRows.length;

      const rowMatchReason = new Array(dataRows.length).fill('');
      const syntheticVisitorIds = new Set();
      const burstCandidates = [];

      for (let i = 0; i < dataRows.length; i++) {
        if (timer.isExpired()) {
          return buildTimeBudgetResult();
        }
        const row = dataRows[i];
        const rawUrl = urlIdx >= 0 ? String(unquoteSheetCell_(row[urlIdx]) || '').trim() : '';
        const lowerUrl = rawUrl.toLowerCase();
        const eventName =
          eventNameIdx >= 0 ? String(unquoteSheetCell_(row[eventNameIdx]) || '').trim() : '';
        const extraDetails =
          extraDetailsIdx >= 0 ? String(unquoteSheetCell_(row[extraDetailsIdx]) || '') : '';
        const challengeId =
          challengeIdIdx >= 0 ? String(unquoteSheetCell_(row[challengeIdIdx]) || '').trim() : '';
        const visitorId =
          visitorIdIdx >= 0 ? String(unquoteSheetCell_(row[visitorIdIdx]) || '').trim() : '';
        const reasonVal =
          reasonIdx >= 0
            ? String(unquoteSheetCell_(row[reasonIdx]) || '')
                .trim()
                .toLowerCase()
            : '';

        const isOcErr =
          isSyntheticTestAnalyticsUrl_(rawUrl) ||
          SYNTHETIC_TEST_OC_ID_RE_.test(challengeId) ||
          /(?:^|["'=?&\s,])oc_err[a-z0-9_-]*/i.test(extraDetails);

        if (isOcErr) {
          rowMatchReason[i] = 'ocErr';
          if (visitorId) syntheticVisitorIds.add(visitorId);
          continue;
        }

        const isNonProdUrl =
          Boolean(rawUrl) &&
          (LOCALHOST_URL_RE_.test(rawUrl) ||
            lowerUrl.includes('/templates/') ||
            lowerUrl.includes('_template.html'));
        if (isNonProdUrl) {
          rowMatchReason[i] = 'nonProdUrl';
          continue;
        }

        if (
          includeErrorBursts &&
          (eventName === 'open_challenge_sync_failed' ||
            eventName === 'community_benchmark_fetch_error')
        ) {
          const is204BenchmarkError =
            eventName === 'community_benchmark_fetch_error' &&
            (reasonVal === 'invalid_payload' ||
              extraDetails.toLowerCase().includes('invalid_payload'));
          if (is204BenchmarkError) {
            rowMatchReason[i] = 'syntheticErrorBurst';
            continue;
          }
          const tsMs = parseSheetTimestampMs_(row[tsIdx]);
          burstCandidates.push({ index: i, tsMs: Number.isFinite(tsMs) ? tsMs : NaN });
        }
      }

      // Mark any remaining synthetic error rows sharing a Visitor ID with an oc_err* row
      if (syntheticVisitorIds.size > 0) {
        for (let i = 0; i < dataRows.length; i++) {
          if (timer.isExpired()) {
            return buildTimeBudgetResult();
          }
          if (rowMatchReason[i]) continue;
          const row = dataRows[i];
          const eventName =
            eventNameIdx >= 0 ? String(unquoteSheetCell_(row[eventNameIdx]) || '').trim() : '';
          const visitorId =
            visitorIdIdx >= 0 ? String(unquoteSheetCell_(row[visitorIdIdx]) || '').trim() : '';
          if (
            visitorId &&
            syntheticVisitorIds.has(visitorId) &&
            (eventName === 'open_challenge_sync_failed' ||
              eventName === 'community_benchmark_fetch_error')
          ) {
            rowMatchReason[i] = 'linkedSyntheticVisitor';
          }
        }
      }

      // Detect high-density synthetic CI error bursts within burstWindowMs
      if (includeErrorBursts && burstCandidates.length >= burstThreshold) {
        const timedCandidates = burstCandidates
          .filter((c) => !rowMatchReason[c.index] && Number.isFinite(c.tsMs))
          .sort((a, b) => a.tsMs - b.tsMs);
        let left = 0;
        for (let right = 0; right < timedCandidates.length; right++) {
          while (timedCandidates[right].tsMs - timedCandidates[left].tsMs > burstWindowMs) {
            left++;
          }
          if (right - left + 1 >= burstThreshold) {
            for (let k = left; k <= right; k++) {
              if (!rowMatchReason[timedCandidates[k].index]) {
                rowMatchReason[timedCandidates[k].index] = 'syntheticErrorBurst';
              }
            }
          }
        }
      }

      const keptEventRows = [];
      const deletedEventRowNumbers = [];
      for (let i = 0; i < dataRows.length; i++) {
        const matchReason = rowMatchReason[i];
        if (matchReason) {
          eventsSummary.matched += 1;
          eventsSummary.byReason[matchReason] += 1;
          deletedEventRowNumbers.push(i + 2);
        } else {
          keptEventRows.push(dataRows[i]);
        }
      }
      eventsSummary.kept = keptEventRows.length;

      if (!dryRun && eventsSummary.matched > 0) {
        if (timer.isExpired()) {
          return buildTimeBudgetResult();
        }
        const deletionResult = compactAndDeleteEventsRowsWithWatermarkShift_(doc, eventsSheet, {
          headerMap: eHeaderMap,
          numCols: numCols,
          deletedRowNumbers: deletedEventRowNumbers,
          keptRows: keptEventRows,
          flushLabel: 'Synthetic test sheet cleanup',
        });
        eventsSummary.deleted = deletionResult.deletedCount;
        eventsSummary.benchmarkWatermark = deletionResult.benchmarkWatermark;
        eventsSummary.benchmarkWatermarkShiftedBy = deletionResult.benchmarkWatermarkShiftedBy;
        eventsSummary.outreachWatermark = deletionResult.outreachWatermark;
        eventsSummary.outreachWatermarkShiftedBy = deletionResult.outreachWatermarkShiftedBy;
      }
    }

    if (timer.isExpired()) {
      return buildTimeBudgetResult();
    }

    // 2. Clean up Open_Challenges sheet (localhost & oc_err* rows)
    const removedChallengeIds = new Set();
    const challengesSheet = doc.getSheetByName(OPEN_CHALLENGES_SHEET_NAME);
    if (challengesSheet && challengesSheet.getLastRow() >= 2) {
      const cData = challengesSheet.getDataRange().getValues();
      const cHeader = cData[0] || [];
      const numCols = cHeader.length || OPEN_CHALLENGE_HEADERS.length;
      const cHeaderMap = buildHeaderIndexMap_(cHeader);
      const cIdIdx = resolveHeaderIdx_(cHeaderMap, 'challenge id', 0);
      const cUrlIdx = resolveHeaderIdx_(cHeaderMap, 'puzzle url', 7);

      const keptChallengeRows = [];
      openChallengesSummary.scanned = cData.length - 1;
      for (let i = 1; i < cData.length; i++) {
        const row = cData[i];
        const cid = normalizeOpenChallengeId_(unquoteSheetCell_(row[cIdIdx]));
        const puzzleUrl = String(unquoteSheetCell_(row[cUrlIdx]) || '').trim();
        const isSyntheticChallenge =
          LOCALHOST_URL_RE_.test(puzzleUrl) ||
          SYNTHETIC_TEST_OC_ID_RE_.test(cid) ||
          isSyntheticTestAnalyticsUrl_(puzzleUrl);
        if (isSyntheticChallenge) {
          openChallengesSummary.matched += 1;
          if (cid) removedChallengeIds.add(cid);
        } else {
          keptChallengeRows.push(row);
        }
      }
      openChallengesSummary.kept = keptChallengeRows.length;

      if (!dryRun && openChallengesSummary.matched > 0) {
        if (keptChallengeRows.length > 0) {
          const normalizedKept = keptChallengeRows.map((r) => {
            const copy = Array.isArray(r) ? r.slice(0, numCols) : [];
            while (copy.length < numCols) copy.push('');
            return sanitizeRow(copy);
          });
          challengesSheet.getRange(2, 1, normalizedKept.length, numCols).setValues(normalizedKept);
        }
        challengesSheet.deleteRows(2 + keptChallengeRows.length, openChallengesSummary.matched);
        openChallengesSummary.deleted = openChallengesSummary.matched;
      }
    }

    // 3. Clean up orphaned synthetic rows in Open_Challenge_Entries
    const entriesSheet = doc.getSheetByName(OPEN_CHALLENGE_ENTRIES_SHEET_NAME);
    if (entriesSheet && entriesSheet.getLastRow() >= 2) {
      const enData = entriesSheet.getDataRange().getValues();
      const enHeader = enData[0] || [];
      const numCols = enHeader.length || OPEN_CHALLENGE_ENTRIES_HEADERS.length;
      const enHeaderMap = buildHeaderIndexMap_(enHeader);
      const enIdIdx = resolveHeaderIdx_(enHeaderMap, 'challenge id', 0);

      const keptEntryRows = [];
      openChallengeEntriesSummary.scanned = enData.length - 1;
      for (let i = 1; i < enData.length; i++) {
        const row = enData[i];
        const cid = normalizeOpenChallengeId_(unquoteSheetCell_(row[enIdIdx]));
        const isSyntheticEntry =
          (Boolean(cid) && removedChallengeIds.has(cid)) || SYNTHETIC_TEST_OC_ID_RE_.test(cid);
        if (isSyntheticEntry) {
          openChallengeEntriesSummary.matched += 1;
        } else {
          keptEntryRows.push(row);
        }
      }
      openChallengeEntriesSummary.kept = keptEntryRows.length;

      if (!dryRun && openChallengeEntriesSummary.matched > 0) {
        if (keptEntryRows.length > 0) {
          const normalizedKept = keptEntryRows.map((r) => {
            const copy = Array.isArray(r) ? r.slice(0, numCols) : [];
            while (copy.length < numCols) copy.push('');
            return sanitizeRow(copy);
          });
          entriesSheet.getRange(2, 1, normalizedKept.length, numCols).setValues(normalizedKept);
        }
        entriesSheet.deleteRows(2 + keptEntryRows.length, openChallengeEntriesSummary.matched);
        openChallengeEntriesSummary.deleted = openChallengeEntriesSummary.matched;
      }
    }

    if (!dryRun && removedChallengeIds.size > 0) {
      const cacheKeys = [];
      removedChallengeIds.forEach((cid) => {
        cacheKeys.push(OPEN_CHALLENGE_CACHE_PREFIX + cid);
      });
      safeCacheRemoveKeys_(cacheKeys);
    }

    const result = {
      status: 'success',
      dryRun: dryRun,
      skipped: false,
      partial: false,
      events: eventsSummary,
      openChallenges: openChallengesSummary,
      openChallengeEntries: openChallengeEntriesSummary,
    };
    Logger.log(JSON.stringify(result));
    return result;
  } catch (err) {
    Logger.log('Error cleaning up synthetic test sheet rows: ' + err.toString());
    return { status: 'error', dryRun: dryRun, message: err.toString() };
  } finally {
    if (lockHandle) {
      releaseSheetWriteLock_(lockHandle, 'Synthetic test sheet cleanup');
    }
    if (writeFreezeSet) {
      clearEventsMaintenanceWriteFreeze_();
    }
  }
}

/**
 * Editor-only wrapper that executes cleanupSyntheticTestSheetRows({ dryRun: false }).
 * Run cleanupSyntheticTestSheetRows() first to inspect dry-run counts before running this.
 * Intentionally editor-only and never exposed over HTTP doGet or doPost.
 */
function cleanupSyntheticTestSheetRowsApply() {
  return cleanupSyntheticTestSheetRows({ dryRun: false });
}

const CHART1_GAMES_PLAYED_SHEET_NAME = '[Chart1] Total Games Played by Game Title';
const CHART2_VISITOR_STATS_SHEET_NAME = '[Chart2] Visitor & Session Stats';
const ACTIVE_ANALYTICS_GAME_MODES = [
  { id: 'anyone_but', title: 'Anyone But' },
  { id: 'club_connect', title: 'Club Connect' },
  { id: 'footy_grid', title: 'Footy Grid' },
  { id: 'linem_up', title: "Lin'em Up" },
  { id: 'more_or_less', title: 'More or Less' },
  { id: 'passport_fc', title: 'Passport FC' },
  { id: 'played_with', title: 'Played With' },
  { id: 'player_chain', title: 'Player Chain' },
  { id: 'teammates', title: 'Teammates' },
  { id: 'this_and_that', title: 'This & That' },
  { id: 'top_scorers', title: 'Top Scorers' },
  { id: 'top_transfers', title: 'Top Transfers' },
  { id: 'transfer_destination', title: 'Transfer Destination' },
];

function isNonEmptySheetCell_(value) {
  return value !== '' && value !== null && value !== undefined;
}

/**
 * Idempotent maintenance helper to deduplicate duplicate columns in the `Events` sheet.
 * Keeps the first canonical column index matching buildHeaderIndexMap_, merges any
 * non-empty values from duplicate columns where the canonical cell is blank (preserving
 * canonical values on conflict), deletes duplicate columns right-to-left, and clears
 * SHEET_HEADERS_CACHE_KEY_EVENTS.
 *
 * Defaults to dry-run mode ({ dryRun: true }) so operators can inspect duplicate column
 * letters, mergeable cells, non-empty conflict counts, and estimated cells reclaimed
 * before mutating the sheet. Always take a full backup copy of the spreadsheet first.
 * Intentionally editor-only and never exposed over HTTP doGet or doPost.
 *
 * @param {{
 *   dryRun?: boolean,
 *   chunkSize?: number,
 *   sheetName?: string,
 *   lockTimeoutMs?: number,
 *   spreadsheet?: GoogleAppsScript.Spreadsheet.Spreadsheet
 * }=} options
 */
function deduplicateEventsSheetColumns(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const dryRun = opts.dryRun !== false;
  const sheetName =
    typeof opts.sheetName === 'string' && opts.sheetName.trim() ? opts.sheetName.trim() : 'Events';
  const chunkSize =
    typeof opts.chunkSize === 'number' && opts.chunkSize >= 1 ? Math.floor(opts.chunkSize) : 2000;
  const lockTimeoutMs =
    typeof opts.lockTimeoutMs === 'number' && opts.lockTimeoutMs > 0
      ? opts.lockTimeoutMs
      : ANALYTICS_BATCH_LOCK_TIMEOUT_MS;
  const timer =
    opts.timer && typeof opts.timer.isExpired === 'function'
      ? opts.timer
      : createExecutionTimer_(opts.maxExecutionMs);

  let lockHandle = null;
  let writeFreezeSet = false;
  let columnsDeleted = 0;
  try {
    if (!dryRun) {
      lockHandle = acquireSheetWriteLock_(lockTimeoutMs);
      if (!lockHandle.acquired) {
        const busyResult = {
          status: 'error',
          code: 'lock_timeout',
          dryRun: false,
          sheetName: sheetName,
          message: 'Could not acquire document lock for Events column deduplication',
        };
        Logger.log(JSON.stringify(busyResult));
        return busyResult;
      }
      if (sheetName === 'Events') {
        setEventsMaintenanceWriteFreeze_('deduplicateEventsSheetColumns');
        writeFreezeSet = true;
      }
    }

    const doc = opts.spreadsheet || getActiveSpreadsheetAndPersistId_();
    const sheet = doc ? doc.getSheetByName(sheetName) : null;
    if (!sheet) {
      const missingResult = {
        status: 'error',
        dryRun: dryRun,
        sheetName: sheetName,
        message: "Sheet '" + sheetName + "' not found",
      };
      Logger.log(JSON.stringify(missingResult));
      return missingResult;
    }

    const lastCol = typeof sheet.getLastColumn === 'function' ? sheet.getLastColumn() : 0;
    const lastRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 0;
    const maxRows =
      typeof sheet.getMaxRows === 'function' ? Math.max(sheet.getMaxRows(), lastRow) : lastRow;

    if (lastCol === 0 || lastRow === 0) {
      const emptyResult = {
        status: 'success',
        dryRun: dryRun,
        sheetName: sheetName,
        totalColumnsBefore: lastCol,
        uniqueColumnsAfter: lastCol,
        duplicateColumnCount: 0,
        duplicatedHeaderCount: 0,
        duplicateColumns: [],
        totalRowsScanned: 0,
        chunksProcessed: 0,
        cellsMerged: 0,
        nonEmptyConflicts: 0,
        identicalNonEmptyValues: 0,
        estimatedCellsReclaimed: 0,
        dataCellsReclaimed: 0,
        cacheCleared: false,
        partial: false,
        columnsDeleted: 0,
        remainingDuplicateColumns: 0,
      };
      Logger.log(JSON.stringify(emptyResult));
      return emptyResult;
    }

    const headerRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0] || [];
    const canonicalIndexByKey = buildHeaderIndexMap_(headerRow);
    const duplicateColumns = [];
    const duplicatesByCanonicalIndex = {};
    const duplicatedHeaderKeys = {};

    for (let c = 0; c < headerRow.length; c++) {
      const rawName =
        headerRow[c] !== undefined && headerRow[c] !== null ? String(headerRow[c]) : '';
      const key = normalizeHeaderName_(rawName);
      if (!key) continue;
      const canonicalIdx = canonicalIndexByKey[key];
      if (canonicalIdx !== undefined && canonicalIdx !== c) {
        const dupInfo = {
          headerName: rawName.trim(),
          normalizedName: key,
          canonicalColIndex: canonicalIdx,
          canonicalColLetter: columnIndexToA1Letter_(canonicalIdx),
          duplicateColIndex: c,
          duplicateColLetter: columnIndexToA1Letter_(c),
          cellsMerged: 0,
          nonEmptyConflicts: 0,
          identicalNonEmptyValues: 0,
        };
        duplicateColumns.push(dupInfo);
        duplicatedHeaderKeys[key] = true;
        if (!duplicatesByCanonicalIndex[canonicalIdx]) {
          duplicatesByCanonicalIndex[canonicalIdx] = [];
        }
        duplicatesByCanonicalIndex[canonicalIdx].push(dupInfo);
      }
    }

    if (duplicateColumns.length === 0) {
      const cleanResult = {
        status: 'success',
        dryRun: dryRun,
        sheetName: sheetName,
        totalColumnsBefore: lastCol,
        uniqueColumnsAfter: lastCol,
        duplicateColumnCount: 0,
        duplicatedHeaderCount: 0,
        duplicateColumns: [],
        totalRowsScanned: Math.max(0, lastRow - 1),
        chunksProcessed: 0,
        cellsMerged: 0,
        nonEmptyConflicts: 0,
        identicalNonEmptyValues: 0,
        estimatedCellsReclaimed: 0,
        dataCellsReclaimed: 0,
        cacheCleared: false,
        partial: false,
        columnsDeleted: 0,
        remainingDuplicateColumns: 0,
      };
      Logger.log(JSON.stringify(cleanResult));
      return cleanResult;
    }

    const canonicalIndicesWithDups = Object.keys(duplicatesByCanonicalIndex).map((k) =>
      parseInt(k, 10)
    );
    let totalRowsScanned = 0;
    let chunksProcessed = 0;
    let totalCellsMerged = 0;
    let totalNonEmptyConflicts = 0;
    let totalIdenticalNonEmpty = 0;
    let partial = false;
    let partialStage = '';

    if (lastRow > 1) {
      for (let startRow = 2; startRow <= lastRow; startRow += chunkSize) {
        if (timer.isExpired()) {
          partial = true;
          partialStage = 'merge_chunks';
          break;
        }
        const numRows = Math.min(chunkSize, lastRow - startRow + 1);
        const chunkValues = sheet.getRange(startRow, 1, numRows, lastCol).getValues();
        chunksProcessed++;
        totalRowsScanned += chunkValues.length;

        for (let ci = 0; ci < canonicalIndicesWithDups.length; ci++) {
          const canonicalIdx = canonicalIndicesWithDups[ci];
          const dupList = duplicatesByCanonicalIndex[canonicalIdx];
          let canonicalColumnModified = false;
          const updatedCanonicalCol = new Array(chunkValues.length);

          for (let r = 0; r < chunkValues.length; r++) {
            const row = chunkValues[r] || [];
            let canonicalVal = row[canonicalIdx];
            for (let di = 0; di < dupList.length; di++) {
              const dupInfo = dupList[di];
              const dupVal = row[dupInfo.duplicateColIndex];
              if (!isNonEmptySheetCell_(dupVal)) continue;

              if (!isNonEmptySheetCell_(canonicalVal)) {
                canonicalVal = dupVal;
                canonicalColumnModified = true;
                dupInfo.cellsMerged++;
                totalCellsMerged++;
              } else if (String(canonicalVal) !== String(dupVal)) {
                dupInfo.nonEmptyConflicts++;
                totalNonEmptyConflicts++;
              } else {
                dupInfo.identicalNonEmptyValues++;
                totalIdenticalNonEmpty++;
              }
            }
            updatedCanonicalCol[r] = [canonicalVal !== undefined ? canonicalVal : ''];
          }

          if (!dryRun && canonicalColumnModified) {
            sheet
              .getRange(startRow, canonicalIdx + 1, updatedCanonicalCol.length, 1)
              .setValues(updatedCanonicalCol);
          }
        }

        Logger.log(
          '[deduplicateEventsSheetColumns] ' +
            (dryRun ? 'DRY-RUN ' : '') +
            'chunk ' +
            chunksProcessed +
            ': rows ' +
            startRow +
            '-' +
            (startRow + numRows - 1) +
            ' scanned (merged=' +
            totalCellsMerged +
            ', conflicts=' +
            totalNonEmptyConflicts +
            ')'
        );
      }
    }

    let cacheCleared = false;
    if (!dryRun && !partial) {
      if (sheetName === 'Events') {
        safeCacheRemoveKeys_([SHEET_HEADERS_CACHE_KEY_EVENTS]);
        cacheCleared = true;
      }
      const descendingDups = duplicateColumns
        .slice()
        .sort((a, b) => b.duplicateColIndex - a.duplicateColIndex);
      for (let i = 0; i < descendingDups.length; i++) {
        if (timer.isExpired()) {
          partial = true;
          partialStage = 'delete_columns';
          break;
        }
        sheet.deleteColumn(descendingDups[i].duplicateColIndex + 1);
        columnsDeleted++;
      }
    }

    const result = {
      status: 'success',
      dryRun: dryRun,
      sheetName: sheetName,
      totalColumnsBefore: lastCol,
      uniqueColumnsAfter: dryRun ? lastCol - duplicateColumns.length : lastCol - columnsDeleted,
      duplicateColumnCount: duplicateColumns.length,
      duplicatedHeaderCount: Object.keys(duplicatedHeaderKeys).length,
      duplicateColumns: duplicateColumns,
      totalRowsScanned: totalRowsScanned,
      chunksProcessed: chunksProcessed,
      cellsMerged: totalCellsMerged,
      nonEmptyConflicts: totalNonEmptyConflicts,
      identicalNonEmptyValues: totalIdenticalNonEmpty,
      estimatedCellsReclaimed: duplicateColumns.length * maxRows,
      dataCellsReclaimed: duplicateColumns.length * lastRow,
      cacheCleared: cacheCleared,
      partial: partial,
      partialStage: partialStage,
      columnsDeleted: columnsDeleted,
      remainingDuplicateColumns: dryRun
        ? duplicateColumns.length
        : Math.max(0, duplicateColumns.length - columnsDeleted),
    };
    Logger.log(JSON.stringify(result));
    return result;
  } catch (err) {
    Logger.log('Error deduplicating Events columns: ' + err.toString());
    return {
      status: 'error',
      dryRun: dryRun,
      sheetName: sheetName,
      message: err.toString(),
    };
  } finally {
    if (!dryRun && columnsDeleted > 0 && sheetName === 'Events') {
      safeSpreadsheetFlush_('Events column deduplication');
      safeCacheRemoveKeys_([SHEET_HEADERS_CACHE_KEY_EVENTS]);
    }
    if (lockHandle) {
      releaseSheetWriteLock_(lockHandle, 'Events column deduplication');
    }
    if (writeFreezeSet) {
      clearEventsMaintenanceWriteFreeze_();
    }
  }
}

/**
 * Editor-only wrapper that executes deduplicateEventsSheetColumns({ dryRun: false }).
 * Take a full spreadsheet backup and run deduplicateEventsSheetColumns() in dry-run mode first.
 * Intentionally editor-only and never exposed over HTTP doGet or doPost.
 */
function deduplicateEventsSheetColumnsApply() {
  return deduplicateEventsSheetColumns({ dryRun: false });
}

function normalizeChartDateCell_(value, timeZone) {
  if (value === '' || value === null || value === undefined) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})T/);
    if (isoPrefix) return isoPrefix[1];
  }
  if (value instanceof Date && !isNaN(value.getTime())) {
    if (
      typeof Utilities !== 'undefined' &&
      Utilities &&
      typeof Utilities.formatDate === 'function'
    ) {
      return Utilities.formatDate(value, timeZone || 'UTC', 'yyyy-MM-dd');
    }
    return value.toISOString().slice(0, 10);
  }
  return '';
}

function enumerateMissingIsoDates_(prevIsoDate, nextIsoDate) {
  const prevMs = Date.parse(prevIsoDate + 'T00:00:00Z');
  const nextMs = Date.parse(nextIsoDate + 'T00:00:00Z');
  if (!isFinite(prevMs) || !isFinite(nextMs)) return [];
  const dayMs = 24 * 60 * 60 * 1000;
  const gapDays = Math.round((nextMs - prevMs) / dayMs) - 1;
  if (gapDays <= 0) return [];
  const missing = [];
  for (let d = 1; d <= gapDays; d++) {
    missing.push(new Date(prevMs + d * dayMs).toISOString().slice(0, 10));
  }
  return missing;
}

/**
 * Idempotent maintenance helper that repairs:
 * 1. `[Chart1] Total Games Played by Game Title` so it aggregates all 12 active game modes
 *    from `Events` via dynamic COUNTIFS formulas (adding anyone_but, linem_up, more_or_less,
 *    passport_fc, played_with, teammates, and this_and_that).
 * 2. `[Chart2] Visitor & Session Stats` Column I (`7-Day Moving Average`) formulas from row 2
 *    (restoring 2026-09-15 onward) through the final date row, while flagging (or optionally
 *    backfilling when backfillMissingDates: true and Column G is not formula-driven) missing
 *    calendar date gaps such as 2026-11-24 to 2026-12-16.
 *
 * Defaults to dry-run mode ({ dryRun: true }). Take a full backup copy of the spreadsheet
 * before running apply mode. Intentionally editor-only and never exposed over HTTP.
 *
 * @param {{
 *   dryRun?: boolean,
 *   backfillMissingDates?: boolean,
 *   lockTimeoutMs?: number,
 *   spreadsheet?: GoogleAppsScript.Spreadsheet.Spreadsheet
 * }=} options
 */
function repairAnalyticsCharts(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const dryRun = opts.dryRun !== false;
  const backfillMissingDates = Boolean(opts.backfillMissingDates);
  const lockTimeoutMs =
    typeof opts.lockTimeoutMs === 'number' && opts.lockTimeoutMs > 0
      ? opts.lockTimeoutMs
      : ANALYTICS_BATCH_LOCK_TIMEOUT_MS;

  let lockHandle = null;
  try {
    if (!dryRun) {
      lockHandle = acquireSheetWriteLock_(lockTimeoutMs);
      if (!lockHandle.acquired) {
        const busyResult = {
          status: 'error',
          code: 'lock_timeout',
          dryRun: false,
          message: 'Could not acquire document lock for analytics chart repair',
        };
        Logger.log(JSON.stringify(busyResult));
        return busyResult;
      }
    }

    const doc = opts.spreadsheet || getActiveSpreadsheetAndPersistId_();
    const tz = getSpreadsheetTimeZoneSafe_(doc);

    // Resolve Event Name and Game ID column letters from Events!1:1 (default B and C).
    let eventNameColLetter = 'B';
    let gameIdColLetter = 'C';
    const eventsSheet = doc ? doc.getSheetByName('Events') : null;
    if (eventsSheet && typeof eventsSheet.getLastColumn === 'function') {
      const evLastCol = eventsSheet.getLastColumn();
      if (evLastCol > 0) {
        const evHeaders = eventsSheet.getRange(1, 1, 1, evLastCol).getValues()[0] || [];
        const evHeaderMap = buildHeaderIndexMap_(evHeaders);
        const evNameIdx = resolveHeaderIdx_(evHeaderMap, ['event name', 'event_name'], 1);
        const gameIdIdx = resolveHeaderIdx_(evHeaderMap, ['game id', 'game_id'], 2);
        if (evNameIdx >= 0) eventNameColLetter = columnIndexToA1Letter_(evNameIdx);
        if (gameIdIdx >= 0) gameIdColLetter = columnIndexToA1Letter_(gameIdIdx);
      }
    }

    // 1. Repair [Chart1] Total Games Played by Game Title
    const chart1Sheet = doc ? doc.getSheetByName(CHART1_GAMES_PLAYED_SHEET_NAME) : null;
    const chart1Summary = {
      sheetName: CHART1_GAMES_PLAYED_SHEET_NAME,
      found: Boolean(chart1Sheet),
      headerRow: 3,
      existingTitles: [],
      missingModes: [],
      expectedModeCount: ACTIVE_ANALYTICS_GAME_MODES.length,
      rowsUpdated: 0,
      chartsUpdated: 0,
    };

    if (chart1Sheet) {
      const c1LastRow = Math.max(
        typeof chart1Sheet.getLastRow === 'function' ? chart1Sheet.getLastRow() : 0,
        3
      );
      const scanRows = Math.min(c1LastRow, 50);
      const c1Values = scanRows > 0 ? chart1Sheet.getRange(1, 1, scanRows, 2).getValues() : [];
      let headerRow = 3;
      for (let r = 0; r < c1Values.length; r++) {
        const cellA = String(c1Values[r][0] || '')
          .trim()
          .toLowerCase();
        if (cellA === 'game title') {
          headerRow = r + 1;
          break;
        }
      }
      chart1Summary.headerRow = headerRow;

      const existingTitleSet = {};
      for (let r = headerRow; r < c1Values.length; r++) {
        const title = String(c1Values[r][0] || '').trim();
        if (title) {
          chart1Summary.existingTitles.push(title);
          existingTitleSet[title.toLowerCase()] = true;
        }
      }

      const modeRows = ACTIVE_ANALYTICS_GAME_MODES.map((mode) => {
        if (!existingTitleSet[mode.title.toLowerCase()]) {
          chart1Summary.missingModes.push(mode.id);
        }
        const formula =
          '=COUNTIFS(Events!$' +
          eventNameColLetter +
          '$2:$' +
          eventNameColLetter +
          ',"game_start",Events!$' +
          gameIdColLetter +
          '$2:$' +
          gameIdColLetter +
          ',"' +
          mode.id +
          '")';
        return [mode.title, formula];
      });

      if (!dryRun) {
        const tableRows = [['Game Title', 'Total Starts']].concat(modeRows);
        chart1Sheet.getRange(headerRow, 1, tableRows.length, 2).setValues(tableRows);
        chart1Summary.rowsUpdated = modeRows.length;

        const endRow = headerRow + modeRows.length;
        if (c1LastRow > endRow) {
          const extraRange = chart1Sheet.getRange(endRow + 1, 1, c1LastRow - endRow, 2);
          if (extraRange && typeof extraRange.clearContent === 'function') {
            extraRange.clearContent();
          } else if (extraRange && typeof extraRange.setValues === 'function') {
            const blanks = [];
            for (let b = 0; b < c1LastRow - endRow; b++) {
              blanks.push(['', '']);
            }
            extraRange.setValues(blanks);
          }
        }

        if (
          typeof chart1Sheet.getCharts === 'function' &&
          typeof chart1Sheet.updateChart === 'function'
        ) {
          try {
            const targetRange = chart1Sheet.getRange(headerRow, 1, tableRows.length, 2);
            const charts = chart1Sheet.getCharts() || [];
            for (let ci = 0; ci < charts.length; ci++) {
              const chart = charts[ci];
              if (chart && typeof chart.modify === 'function') {
                const builder = chart.modify();
                if (
                  builder &&
                  typeof builder.clearRanges === 'function' &&
                  typeof builder.addRange === 'function' &&
                  typeof builder.build === 'function'
                ) {
                  builder.clearRanges().addRange(targetRange);
                  chart1Sheet.updateChart(builder.build());
                  chart1Summary.chartsUpdated++;
                }
              }
            }
          } catch (chartErr) {
            Logger.log('[repairAnalyticsCharts] Embedded Chart1 range update skipped: ' + chartErr);
          }
        }
      }
    }

    // 2. Repair [Chart2] Visitor & Session Stats Column I (7-Day Moving Average) & detect date gaps
    const chart2Sheet = doc ? doc.getSheetByName(CHART2_VISITOR_STATS_SHEET_NAME) : null;
    const chart2Summary = {
      sheetName: CHART2_VISITOR_STATS_SHEET_NAME,
      found: Boolean(chart2Sheet),
      dateColLetter: 'G',
      visitorsColLetter: 'H',
      movingAvgColLetter: 'I',
      dateRowCount: 0,
      firstDate: '',
      lastDate: '',
      formulasMissingBefore: 0,
      firstMissingFormulaDate: '',
      formulasRestored: 0,
      missingDateRanges: [],
      totalMissingDates: 0,
      backfilledDateCount: 0,
      backfillSkippedReason: '',
    };

    if (chart2Sheet) {
      const c2LastRow = typeof chart2Sheet.getLastRow === 'function' ? chart2Sheet.getLastRow() : 0;
      const c2LastCol = Math.max(
        typeof chart2Sheet.getLastColumn === 'function' ? chart2Sheet.getLastColumn() : 0,
        9
      );
      if (c2LastRow >= 1) {
        const c2HeaderRow = chart2Sheet.getRange(1, 1, 1, c2LastCol).getValues()[0] || [];
        const c2HeaderMap = buildHeaderIndexMap_(c2HeaderRow);
        const dateColIdx = resolveHeaderIdx_(c2HeaderMap, ['date'], 6);
        const visitorsColIdx = resolveHeaderIdx_(
          c2HeaderMap,
          ['unique visitors', 'unique_visitors'],
          7
        );
        const movingAvgColIdx = resolveHeaderIdx_(
          c2HeaderMap,
          ['7-day moving average', '7 day moving average', '7_day_moving_average'],
          8
        );

        chart2Summary.dateColLetter = columnIndexToA1Letter_(dateColIdx);
        chart2Summary.visitorsColLetter = columnIndexToA1Letter_(visitorsColIdx);
        chart2Summary.movingAvgColLetter = columnIndexToA1Letter_(movingAvgColIdx);

        if (c2LastRow >= 2) {
          const dataRowCount = c2LastRow - 1;
          const dateRange = chart2Sheet.getRange(2, dateColIdx + 1, dataRowCount, 1);
          const dateValues = dateRange.getValues();
          const visitorRange = chart2Sheet.getRange(2, visitorsColIdx + 1, dataRowCount, 1);
          const visitorValues = visitorRange.getValues();
          const visitorFormulas =
            typeof visitorRange.getFormulas === 'function' ? visitorRange.getFormulas() : null;
          const movingAvgRange = chart2Sheet.getRange(2, movingAvgColIdx + 1, dataRowCount, 1);
          const movingAvgValues = movingAvgRange.getValues();
          const movingAvgFormulas =
            typeof movingAvgRange.getFormulas === 'function' ? movingAvgRange.getFormulas() : null;

          const parsedRows = [];
          for (let r = 0; r < dataRowCount; r++) {
            const isoDate = normalizeChartDateCell_(dateValues[r][0], tz);
            if (!isoDate) continue;
            parsedRows.push({
              sheetRow: r + 2,
              date: isoDate,
              visitors: visitorValues[r][0],
              movingAvgVal: movingAvgValues[r][0],
              movingAvgFormula:
                movingAvgFormulas && movingAvgFormulas[r] ? movingAvgFormulas[r][0] : '',
            });
          }

          chart2Summary.dateRowCount = parsedRows.length;
          if (parsedRows.length > 0) {
            chart2Summary.firstDate = parsedRows[0].date;
            chart2Summary.lastDate = parsedRows[parsedRows.length - 1].date;
          }

          for (let i = 0; i < parsedRows.length; i++) {
            const entry = parsedRows[i];
            const hasMovingAvg =
              isNonEmptySheetCell_(entry.movingAvgVal) ||
              isNonEmptySheetCell_(entry.movingAvgFormula);
            if (!hasMovingAvg) {
              chart2Summary.formulasMissingBefore++;
              if (!chart2Summary.firstMissingFormulaDate) {
                chart2Summary.firstMissingFormulaDate = entry.date;
              }
            }
            if (i > 0) {
              const missingDates = enumerateMissingIsoDates_(parsedRows[i - 1].date, entry.date);
              if (missingDates.length > 0) {
                chart2Summary.missingDateRanges.push({
                  afterDate: parsedRows[i - 1].date,
                  beforeDate: entry.date,
                  missingDays: missingDates.length,
                  missingDates: missingDates,
                });
                chart2Summary.totalMissingDates += missingDates.length;
              }
            }
          }

          let didBackfill = false;
          let backfilledRowCount = 0;
          if (backfillMissingDates && chart2Summary.totalMissingDates > 0 && !dryRun) {
            const firstDateRange = chart2Sheet.getRange(2, dateColIdx + 1, 1, 1);
            const firstDateFormula =
              typeof firstDateRange.getFormula === 'function'
                ? firstDateRange.getFormula()
                : typeof firstDateRange.getFormulas === 'function'
                  ? firstDateRange.getFormulas()[0][0]
                  : '';
            let hasVisitorFormulas = false;
            if (Array.isArray(visitorFormulas)) {
              for (let r = 0; r < visitorFormulas.length; r++) {
                if (visitorFormulas[r] && String(visitorFormulas[r][0] || '').trim() !== '') {
                  hasVisitorFormulas = true;
                  break;
                }
              }
            }
            if (firstDateFormula) {
              chart2Summary.backfillSkippedReason = 'formula_driven_date_column';
            } else if (hasVisitorFormulas) {
              chart2Summary.backfillSkippedReason = 'formula_driven_visitors_column';
            } else {
              const filledDates = [];
              const filledVisitors = [];
              for (let i = 0; i < parsedRows.length; i++) {
                if (i > 0) {
                  const missingDates = enumerateMissingIsoDates_(
                    parsedRows[i - 1].date,
                    parsedRows[i].date
                  );
                  for (let m = 0; m < missingDates.length; m++) {
                    filledDates.push([missingDates[m]]);
                    filledVisitors.push([0]);
                    chart2Summary.backfilledDateCount++;
                  }
                }
                filledDates.push([parsedRows[i].date]);
                filledVisitors.push([parsedRows[i].visitors]);
              }
              chart2Sheet.getRange(2, dateColIdx + 1, filledDates.length, 1).setValues(filledDates);
              chart2Sheet
                .getRange(2, visitorsColIdx + 1, filledVisitors.length, 1)
                .setValues(filledVisitors);
              didBackfill = true;
              backfilledRowCount = filledDates.length;
              chart2Summary.dateRowCount = backfilledRowCount;
            }
          }

          if (!dryRun) {
            const buildMovingAvgFormula = (rowNum) => {
              const windowStart = Math.max(2, rowNum - 6);
              return (
                '=IF(' +
                chart2Summary.dateColLetter +
                rowNum +
                '="","",AVERAGE(' +
                chart2Summary.visitorsColLetter +
                windowStart +
                ':' +
                chart2Summary.visitorsColLetter +
                rowNum +
                '))'
              );
            };
            const targetSheetRows = didBackfill
              ? Array.from({ length: backfilledRowCount }, (_, idx) => idx + 2)
              : parsedRows.map((entry) => entry.sheetRow);

            if (targetSheetRows.length > 0) {
              let runStartRow = targetSheetRows[0];
              let runFormulas = [[buildMovingAvgFormula(runStartRow)]];
              const flushMovingAvgRun = () => {
                const targetMaRange = chart2Sheet.getRange(
                  runStartRow,
                  movingAvgColIdx + 1,
                  runFormulas.length,
                  1
                );
                if (typeof targetMaRange.setFormulas === 'function') {
                  targetMaRange.setFormulas(runFormulas);
                } else {
                  targetMaRange.setValues(runFormulas);
                }
              };
              for (let i = 1; i < targetSheetRows.length; i++) {
                const rowNum = targetSheetRows[i];
                if (rowNum === runStartRow + runFormulas.length) {
                  runFormulas.push([buildMovingAvgFormula(rowNum)]);
                } else {
                  flushMovingAvgRun();
                  runStartRow = rowNum;
                  runFormulas = [[buildMovingAvgFormula(rowNum)]];
                }
              }
              flushMovingAvgRun();
              chart2Summary.formulasRestored = targetSheetRows.length;
            }
          }
        }
      }
    }

    const result = {
      status: 'success',
      dryRun: dryRun,
      backfillMissingDates: backfillMissingDates,
      chart1: chart1Summary,
      chart2: chart2Summary,
    };
    Logger.log(JSON.stringify(result));
    return result;
  } catch (err) {
    Logger.log('Error repairing analytics charts: ' + err.toString());
    return {
      status: 'error',
      dryRun: dryRun,
      message: err.toString(),
    };
  } finally {
    if (lockHandle) {
      releaseSheetWriteLock_(lockHandle, 'Analytics chart repair');
    }
  }
}

/**
 * Editor-only wrapper that executes repairAnalyticsCharts({ dryRun: false }).
 * Take a full spreadsheet backup and run repairAnalyticsCharts() in dry-run mode first.
 * Intentionally editor-only and never exposed over HTTP doGet or doPost.
 */
function repairAnalyticsChartsApply() {
  return repairAnalyticsCharts({ dryRun: false });
}

/**
 * Robust JSON parser for VAR model responses.
 * Handles markdown code fences, embedded reasoning text, and extracts pure JSON object.
 */
function parseVarJsonResponse(text) {
  if (!text || typeof text !== 'string') return null;
  let clean = text.trim();
  // Strip markdown code fences if present: ```json ... ``` or ``` ... ```
  clean = clean
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(clean);
  } catch (e1) {
    // Extract outermost JSON object substring {...}
    const firstOpen = clean.indexOf('{');
    const lastClose = clean.lastIndexOf('}');
    if (firstOpen !== -1 && lastClose !== -1 && lastClose > firstOpen) {
      const candidate = clean.substring(firstOpen, lastClose + 1);
      try {
        return JSON.parse(candidate);
      } catch (e2) {
        return null;
      }
    }
    return null;
  }
}

/**
 * Normalizes thousands-separator commas and European decimal commas in fee text.
 */
function normalizeFeeCommas_(text) {
  return String(text || '')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2');
}

/**
 * Formats a euro fee with lossless precision so rejected fees never display the same rounded string as the cutoff.
 */
function formatFeeForReason_(fee) {
  const rounded = Math.round(Number(fee));
  if (!Number.isFinite(rounded) || rounded <= 0) return '€0';
  if (rounded >= 1000000) {
    const millions = (rounded / 1000000)
      .toFixed(6)
      .replace(/(\.\d*?[1-9])0+$/, '$1')
      .replace(/\.0+$/, '.0');
    return '€' + millions + 'M';
  }
  if (rounded >= 1000) {
    const thousands = (rounded / 1000).toFixed(3).replace(/\.?0+$/, '');
    return '€' + thousands + 'K';
  }
  return '€' + rounded;
}

/**
 * Scales a regex match ([_, numericText, unitText]) into a positive finite euro amount, or 0.
 */
function scaleMatchedFee_(match) {
  if (!match) return 0;
  let v = parseFloat(match[1]);
  if (!Number.isFinite(v) || v <= 0) return 0;
  const u = (match[2] || '').toLowerCase();
  if (u.startsWith('b')) v *= 1000000000;
  else if (u.startsWith('m')) v *= 1000000;
  else if (u.startsWith('k')) v *= 1000;
  else if (v < 1000) v *= 1000000;
  v = Math.round(v);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Parses numeric transfer fee from number or string representation with units (e.g. 17500000, "€17.5M", "approx. €60,5M", "35m").
 */
function parseNumericFee(feeVal, textFallback) {
  const parseTextFallbackFee = (allowUnitWithoutEuro) => {
    if (!textFallback || typeof textFallback !== 'string') return 0;
    const cleanFallback = normalizeFeeCommas_(textFallback);
    const mText =
      cleanFallback.match(/€\s*(\d+(?:\.\d+)?)\s*(m(?:illion)?|k|b(?:illion)?)?/i) ||
      (allowUnitWithoutEuro
        ? cleanFallback.match(/(\d+(?:\.\d+)?)\s*(m(?:illion)?|k|b(?:illion)?)\b/i)
        : null);
    return scaleMatchedFee_(mText);
  };

  if (typeof feeVal === 'number' && Number.isFinite(feeVal) && feeVal > 0) {
    if (feeVal >= 1000) return Math.round(feeVal);
    const fallbackFee = parseTextFallbackFee(true);
    if (fallbackFee > 0) return fallbackFee;
    return Math.round(feeVal * 1000000);
  }
  if (typeof feeVal === 'string' && feeVal.trim() !== '') {
    const str = normalizeFeeCommas_(feeVal.trim().toLowerCase());
    const m =
      str.match(/€\s*(\d+(?:\.\d+)?)\s*(m(?:illion)?|k|b(?:illion)?)?/i) ||
      str.match(/(\d+(?:\.\d+)?)\s*(m(?:illion)?|k|b(?:illion)?)?/i);
    const scaled = scaleMatchedFee_(m);
    if (scaled > 0) return scaled;
  }
  return parseTextFallbackFee(false);
}

/**
 * Extracts 10th-place cutoff fee in euros from Extra Context string.
 */
function parseCutoffFeeFromContext(contextStr) {
  if (!contextStr || typeof contextStr !== 'string') return 0;
  const cleanCtx = normalizeFeeCommas_(contextStr);
  const m = cleanCtx.match(
    /cutoff\s*(?:fee)?\s*(?:is|:)?\s*(?:(?:approx\.?|about|around|circa|ca\.?|~)\s*)?€?\s*(\d+(?:\.\d+)?)\s*(m(?:illion)?|k|b(?:illion)?)?/i
  );
  return scaleMatchedFee_(m);
}

/**
 * Extracts 10th-place goals cutoff integer from Extra Context string.
 */
function parseCutoffGoalsFromContext(contextStr) {
  if (!contextStr || typeof contextStr !== 'string') return 0;
  const m = contextStr.match(/cutoff\s*(?:goals?)?\s*(?:is|:)?\s*(\d+)\s*goals?/i);
  if (m) {
    return parseInt(m[1], 10);
  }
  return 0;
}

const VAR_NON_DECOMPOSING_LATIN_MAP_ = {
  ø: 'o',
  Ø: 'o',
  ł: 'l',
  Ł: 'l',
  ß: 'ss',
  ẞ: 'ss',
  đ: 'd',
  Đ: 'd',
  ð: 'd',
  Ð: 'd',
  ı: 'i',
  İ: 'i',
  æ: 'ae',
  Æ: 'ae',
  œ: 'oe',
  Œ: 'oe',
  þ: 'th',
  Þ: 'th',
};

/**
 * Sanitizes an optional array of short strings from a structured VAR payload.
 */
function sanitizeVarStringArray_(arr, maxItems, maxItemLen) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  const limit = maxItems || 10;
  const itemLen = maxItemLen || 120;
  for (let i = 0; i < arr.length && out.length < limit; i++) {
    const cleaned = sanitizeVarText(
      arr[i] !== undefined && arr[i] !== null ? String(arr[i]) : '',
      itemLen
    );
    if (cleaned) {
      out.push(cleaned);
    }
  }
  return out;
}

/**
 * Parses Player Chain required clubs from free-text context when cached clients omit payload.clubs.
 * Preserves abbreviations with periods (e.g. "E. Frankfurt", "Vit. Guimarães") and known ampersand
 * club names (e.g. "Brighton & Hove Albion").
 */
function parsePlayerChainClubsFromContext_(contextStr) {
  if (!contextStr || typeof contextStr !== 'string') return [];
  const clubsMatch = contextStr.match(/(?:played\s+for|active\s+clubs\s*:)\s*(.+?)\.?$/i);
  if (!clubsMatch || !clubsMatch[1]) return [];
  const rawList = clubsMatch[1].trim();
  if (!rawList) return [];
  const protectedAmpersandClubs = [
    {
      re: /Brighton\s*(?:&|\band\b)\s*Hove\s+Albion/gi,
      token: '__AMP_BRIGHTON_HOVE_ALBION__',
      value: 'Brighton & Hove Albion',
    },
    {
      re: /Brighton\s*(?:&|\band\b)\s*Hove/gi,
      token: '__AMP_BRIGHTON_HOVE__',
      value: 'Brighton & Hove',
    },
    {
      re: /Rushden\s*(?:&|\band\b)\s*Diamonds/gi,
      token: '__AMP_RUSHDEN_DIAMONDS__',
      value: 'Rushden & Diamonds',
    },
    {
      re: /Tooting\s*(?:&|\band\b)\s*Mitcham/gi,
      token: '__AMP_TOOTING_MITCHAM__',
      value: 'Tooting & Mitcham',
    },
    {
      re: /Dagenham\s*(?:&|\band\b)\s*Redbridge/gi,
      token: '__AMP_DAG_RED__',
      value: 'Dagenham & Redbridge',
    },
    { re: /Dag\s*(?:&|\band\b)\s*Red/gi, token: '__AMP_DAG_RED_SHORT__', value: 'Dag & Red' },
    {
      re: /Hayes\s*(?:&|\band\b)\s*Yeading/gi,
      token: '__AMP_HAYES_YEADING__',
      value: 'Hayes & Yeading',
    },
    {
      re: /Havant\s*(?:&|\band\b)\s*Water(?:looville)?/gi,
      token: '__AMP_HAVANT_WATER__',
      value: 'Havant & Waterlooville',
    },
    {
      re: /Hampton\s*(?:&|\band\b)\s*Rich(?:mond)?/gi,
      token: '__AMP_HAMPTON_RICH__',
      value: 'Hampton & Richmond',
    },
    {
      re: /Bowers\s*(?:&|\band\b)\s*Pitsea/gi,
      token: '__AMP_BOWERS_PITSEA__',
      value: 'Bowers & Pitsea',
    },
    {
      re: /Bosnia\s*(?:&|\band\b)\s*Herzegovina/gi,
      token: '__AND_BOSNIA_HERZEGOVINA__',
      value: 'Bosnia and Herzegovina',
    },
    {
      re: /Trinidad\s*(?:&|\band\b)\s*Tobago/gi,
      token: '__AND_TRINIDAD_TOBAGO__',
      value: 'Trinidad and Tobago',
    },
    {
      re: /Antigua\s*(?:&|\band\b)\s*Barbuda/gi,
      token: '__AND_ANTIGUA_BARBUDA__',
      value: 'Antigua and Barbuda',
    },
    {
      re: /(?:Saint|St\.?)\s+Kitts\s*(?:&|\band\b)\s*Nevis/gi,
      token: '__AND_SAINT_KITTS_NEVIS__',
      value: 'Saint Kitts and Nevis',
    },
    {
      re: /(?:Saint|St\.?)\s+Vincent\s*(?:&|\band\b)\s*the\s+Grenadines/gi,
      token: '__AND_SAINT_VINCENT_GRENADINES__',
      value: 'Saint Vincent and the Grenadines',
    },
    {
      re: /S[aã]o\s+Tom[eé]\s*(?:&|\band\b)\s*Pr[ií]ncipe/gi,
      token: '__AND_SAO_TOME_PRINCIPE__',
      value: 'São Tomé and Príncipe',
    },
    {
      re: /Turks\s*(?:&|\band\b)\s*Caicos(?:\s+Islands)?/gi,
      token: '__AND_TURKS_CAICOS__',
      value: 'Turks and Caicos Islands',
    },
  ];
  let masked = rawList;
  for (let i = 0; i < protectedAmpersandClubs.length; i++) {
    masked = masked.replace(protectedAmpersandClubs[i].re, protectedAmpersandClubs[i].token);
  }
  return masked
    .split(/\s*(?:&|,|\band\b)\s*/i)
    .map((part) => {
      let restored = part.trim().replace(/\.+$/, '').trim();
      for (let j = 0; j < protectedAmpersandClubs.length; j++) {
        if (restored.includes(protectedAmpersandClubs[j].token)) {
          restored = restored
            .split(protectedAmpersandClubs[j].token)
            .join(protectedAmpersandClubs[j].value);
        }
      }
      return restored;
    })
    .filter((c) => {
      return c.length > 0;
    });
}

/**
 * Parses Club Connect player names from free-text context for backward compatibility when
 * cached clients omit payload.players.
 */
function parseClubConnectPlayersFromContext_(contextStr) {
  if (!contextStr || typeof contextStr !== 'string') return [];
  const m = contextStr.match(
    /hint\s+players\s*\([^)]*\)\s*:\s*(.+?)(?:(?<!\b(?:St|Atl|Apol|Bor|Din|Vit|Indep|Ph|Germ|Recr|[A-Za-z0-9]))\.(?=\s|$)|$)/i
  );
  if (!m || !m[1]) return [];
  return m[1]
    .split(',')
    .map((p) => {
      return sanitizeVarText(p, 120);
    })
    .filter((p) => {
      return p.length > 0;
    });
}

/**
 * Parses Transfer Destination target (TO) club from free-text context when cached clients omit
 * payload.destination_club.
 */
function parseTransferDestinationClubFromContext_(contextStr) {
  if (!contextStr || typeof contextStr !== 'string') return '';
  const m =
    contextStr.match(/transferred\s+TO\s+(.+?)\.\s+Player\s+guessed\b/i) ||
    contextStr.match(/before\s+joining\s+(.+?)\.?$/i) ||
    contextStr.match(
      /transferred\s+TO\s+(.+?)(?:(?<!\b(?:St|Atl|Apol|Bor|Din|Vit|Indep|Ph|Germ|Recr|[A-Za-z0-9]))\.(?=\s|$)|$)/i
    );
  return m && m[1] ? sanitizeVarText(m[1], 120) : '';
}

/**
 * Normalizes text for deterministic VAR entity comparison (non-decomposing Latin folded,
 * diacritic-stripped, lowercase, alphanumeric, matching src/footy-ui/js/normalization.js).
 */
function normalizeVarText_(str) {
  let s = String(str || '').replace(/[øØłŁßẞđĐðÐıİæÆœŒþÞ]/g, (ch) => {
    return VAR_NON_DECOMPOSING_LATIN_MAP_[ch] || ch;
  });
  if (typeof s.normalize === 'function') {
    s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  return s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips trailing/inline parenthetical disbandment markers such as "(-2020)" on raw club text
 * before punctuation normalization so bare founding years (e.g. "1907") remain intact.
 */
function stripClubDisbandmentSuffix_(str) {
  return String(str || '')
    .replace(/\s*\(\s*-\d{4}\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips common club prefixes/suffixes (FC, CF, AFC, etc.) for resilient club comparison.
 */
function stripClubAffixes_(normStr) {
  const norm = normalizeVarText_(stripClubDisbandmentSuffix_(normStr));
  if (!norm) return '';
  const base =
    norm.replace(VAR_CLUB_AFFIX_PREFIX_RE_, '').replace(VAR_CLUB_AFFIX_SUFFIX_RE_, '').trim() ||
    norm;
  return base
    .replace(
      /\b(?:fc|cf|cfc|afc|sc|ac|ssc|as|rc|cd|ud|sd|sv|vfb|vfl|rb|tsg|fk|sk|club|de|futbol)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

// BEGIN GENERATED: VAR_CLUB_ALIASES_ (from data/aliases_config.json — run `npm run build:runtime`)
const VAR_CLUB_ALIASES_ = (() => {
  const spec =
    '1 fc koln|cologne|koln;1 fc nurnberg|nuremberg|nurnberg;a salzburg|salzburg a;' +
    'abha|abha club;ac milan|milan;acf fiorentina|fiorentina;' +
    'ae kifisias|athlitiki enosi kifisias|kifisia;ae larisa|athlitiki enosi larisas;' +
    'aek athens|aek|athlitiki enosi konstantinoupoleos|pae aek;afc ajax|ajax|ajax amsterdam;' +
    'akhmat grozny|rfk akhmat grozny;al ahli doha|al ahli sc doha;' +
    'al ettifaq|al ettifaq football club;al fateh|al fateh club;al hazem|al hazem sport club;' +
    'al hilal|al hilal saudi;al ittihad alexandria|ittihad alex;' +
    'al ittihad|al ittihad club|al ittihad jeddah;al khaleej|al khaleej club saihat;' +
    'al kholood|al kholood club;al najma|al najma sport club;al okhdood|al okhdood club;' +
    'al riyadh|al riyadh saudi club;al taawoun|al taawoun football club;' +
    'alaves|deportivo alaves;america coapa|america premier;ankara bb|bb ankara;' +
    'anzhi|anzhi makhachkala;apol limassol|apollon limassol;' +
    'argentinos jrs|argentinos juniors|asociacion atletica argentinos juniors;' +
    'arsenal de sarandi|arsenal sarandi;as monaco|association sportive de monaco|monaco;' +
    'as roma|associazione sportiva roma|roma;asteras tripolis|a g s asteras tripolis;' +
    'aston villa;atalanta|atalanta bergamasca calcio s p a;' +
    'athletic bilbao|athletic|athletic club|bilbao;' +
    'athletico pr|athletico paranaense|atletico paranaense|atletico pr|clube atletico paranaense;' +
    'atl nacional|atletico nacional;atlanta united|atlanta united football club;' +
    'atletico madrid b|atl madrileno|atletico madrileno;' +
    'atletico madrid|atl madrid|atleti|atletico|atletico de madrid;' +
    'atletico mg|atletico mineiro|clube atletico mineiro;atromitos|aps atromitos athinon;' +
    'augsburg|fussball club augsburg 1907;bangu rj|bangu;banik ostrava|banik ostrava a s;' +
    'barcelona sc|barcelona guayaquil|barcelona sporting club|guayaquil|guayaquil city|ldu guayaquil;' +
    'barcelona|barca|futbol barcelona;basel|basel 1893|basel 1893 ag|fcc basel;' +
    'batman belediye|belediye batman;' +
    'bayer leverkusen|b leverkusen|bayer 04 leverkusen|bayer 04 leverkusen fussball|leverkusen;' +
    'bayern munich|bayern|bayern munchen;' +
    'beerschot|beerschot v a|beerschot va|g beerschot|germ beerschot|kfco beerschot|vac beerschot;' +
    'bingol belediye|belediye bingol;birmingham|birmingham city;' +
    'boca juniors|atletico boca juniors;bodo glimt|fotballklubben bodo glimt;' +
    'bohemians 1905|bohemians praha|bohemians praha 1905 a s;bologna|bologna fc 1909;' +
    'borussia dortmund|b dortmund|bor dortmund|dortmund;' +
    'borussia monchengladbach|borussia m gladbach|m gladbach|monchengladbach;' +
    'brighton and hove albion|brighton|brighton hove albion;buca 1928|1928 buca;' +
    'bucaspor 1928|1928 bucaspor;c rizespor|caykur rizespor|caykur rizespor kulubu|rizespor;' +
    'cardiff city|cardiff;celta vigo|celta|celta de vigo|real celta de vigo s a d;' +
    'cercle brugge|cercle brugge koninklijke sportvereniging;' +
    'chapecoense|associacao chapecoense de futebol;charlotte|charlotte football club;' +
    'chelsea|in chelsea;chicago fire|chicago fire soccer club;chivas|deportivo guadalajara;' +
    'cincinnati|football club cincinnati;ciudad nueva|nueva ciudad;clermont foot 63|clermont;' +
    'club brugge|bruges|brugge|brugge koninklijke voetbalvereniging;como 1907|como;' +
    'coventry|coventry city;cska moscow|pfk cska moskva;damac|damac football club;' +
    'darmstadt 98|darmstadt;dep la coruna|deportivo de la coruna|deportivo la coruna;' +
    'derince bld|bld derince;dijon|dijon fco;' +
    'dinamo zagreb|croatia zagreb|d zagreb|din zagreb|gnk dinamo zagreb;' +
    'dnipro|dnipro dnipropetrovsk|dnipro dnipropetrovsk 2020;dundee united|dundee utd;' +
    'dynamo moscow|dinamo moscow|dinamo moskva;ec bahia|bahia;' +
    'ec vitoria|esporte clube vitoria|vitoria;eintracht frankfurt|e frankfurt|frankfurt;' +
    'elversberg|sv 07 elversberg;emirates|emirates club;erzurum bb|bb erzurum;' +
    'espanyol|espanyol barcelona|rcd espanyol de barcelona|reial deportiu espanyol de barcelona s a d;' +
    'estoril|estoril praia|gd estoril praia|grupo desportivo estoril praia;' +
    'estudiantes lp|estudiantes de la plata;eto gyor|eto;fc copenhagen|copenhagen;' +
    'fc porto|porto;fcsb|fotbal fcsb sa|steaua|steaua bucharest|steaua bucuresti;' +
    'fenerbahce|fenerbahce sk;feyenoord rotterdam|feyenoord;flamengo|cr flamengo;' +
    'g bordeaux|girondins bordeaux|girondins de bordeaux;galatasaray|galatasaray sk;' +
    'genclerbirligi|genclerbirligi spor kulubu;gremio|gremio foot ball porto alegrense;' +
    'gz r and f|guangzhou r and f;hamburger|hamburg;hannover 96|hannover;' +
    'hanoi t and t|t and t hanoi;heidenheim|1 fussballclub heidenheim 1846;' +
    'hertha berlin|hertha bsc;hull city|hull;indep santa fe|independiente santa fe;' +
    'industriya borovs|индустрия боровс;industriya obnins|индустрия обнинс;' +
    'ingolstadt 04|ingolstadt;inter miami;' +
    'inter milan|fc internazionale milano|football internazionale milano s p a|inter|internazionale;' +
    'ipswich town|ipswich;junior|atletico junior;juventus|juve|juve e;kapan|капан;' +
    'la galaxy|los angeles galaxy;lafc|los angeles football club;lask|lask linz;' +
    'lausanne sport|football club lausanne sport|lausanne|sport lausanne;leeds united|leeds;' +
    'legia warszawa|legia warsaw|legia warszawa spolka akcyjna;' +
    'leicester city|leicester|leicester sa;lens|racing club de lens;' +
    'lille osc|lille|losc lille;liverpool montevideo;livorno|livorno 1915;' +
    'loko moscow|loko moskau;' +
    'lokomotiv moscow|lokomotiv moskva|футбольныи клуб локомотив москва;lommel|lommel sk;' +
    'los angeles;luton|luton town;lyngby|lyngby boldklub;' +
    'lyon|lyon decines|ol|ol lyon|olymp lyon|olympique lyon|olympique lyonnais;' +
    'mainz 05|mainz;mallorca|real deportivo mallorca s a d;malmo ff|malmo fotbollforening;' +
    'manchester city|man city;manchester united|man united|man utd;' +
    'marseille|olympique de marseille|olympique marseille|om;' +
    'mechelen|yellow red koninklijke voetbalclub mechelen;metallurg metizn|металлург метизн;' +
    'metallurg mtsop|mtsop metallurg;minnesota|minnesota united;montpellier hsc|montpellier;' +
    'new york city;new york red bulls;newcastle jets|newcastle united jets;' +
    'newcastle united|newcastle;nk slavonac|slavonac nk;norwich city|norwich;' +
    'nottingham forest|forest|nott m forest|nottingham|nottm forest;novi grad s|s novi grad;' +
    'novi|rfk novi;olympiacos|olympiakos|olympiakos syndesmos filathlon peiraios;' +
    'orlando|orlando city;paderborn 07|paderborn;' +
    'paok|panthessalonikios athlitikos omilos konstantinoupoliton|paok salonika|paok saloniki;' +
    'paris saint germain|paris sg|psg;parma|parma calcio 1913;pescara|delfino pescara 1936;' +
    'peterborough|peterborough united;pisa|pisa sporting;polatli 1926|1926 polatli;' +
    'psv eindhoven|eindhovense voetbalvereniging philips sport vereniging|psv|psv 35;' +
    'queens park rangers;' +
    'r strasbourg|racing club de strasbourg|racing strasbourg|strasbourg|strasbourg alsace;' +
    'racing club;racing santander|real racing club de santander;' +
    'rayo vallecano|rayo vallecano de madrid s a d;rb leipzig|leipzig|rasenballsport leipzig;' +
    'real betis|betis|real betis balompie;real madrid|real madrid dep;' +
    'real sociedad|r sociedad|real sociedad de futbol s a d;' +
    'recr huelva|recreativo de huelva|recreativo huelva;' +
    'red bull salzburg|rb salzburg|salzburg;' +
    'red star|crvena zvezda|fudbalski klub crvena zvezda beograd|red star belgrade;' +
    'rio grande|grande rio;royal charleroi sporting|charleroi;saarbrucken|fv saarbrucken;' +
    'saint pierroise|js saint pierroise;salernitana|salernitana 1919;' +
    'san martin san juan|san martin de san juan;schalke 04|schalke;' +
    'shakhtar d|shakhtar donetsk;sheffield united|sheff utd;shrewsbury|shrewsbury town;' +
    'skd|скд;sl benfica|benfica;slavia prague|slavia praha;spartak moscow|spartak moskva;' +
    'spartak peresvet|спартак пересвет;spezia|spezia calcio;' +
    'sporting cp|sporting|sporting lisbon;sporting gijon|sporting de gijon;' +
    'sr brasov|brasov sr;ss lazio|lazio;ssc napoli|napoli;' +
    'st louis city|st louis city soccer club;st martin m|m st martin;' +
    'stade brestois 29|stade brestois;stade reims|stade de reims;stade rennais|rennes;' +
    'stoke city|stoke;sturm graz|sportklub puntigamer sturm graz;swansea city|swansea;' +
    'tecos uag|uag tecos;tianjin tianhai|tianjin quanjian|tj quanjian|tj tianhai;' +
    'tijuana|club tijuana;toluca|deportivo toluca;tottenham hotspur|spurs|tottenham;' +
    'tsg hoffenheim|1899 hoffenheim|hoffenheim;u catolica|universidad catolica;' +
    'u craiova|univ craiova;unam pumas|pumas|pumas unam|unam;union sg|union saint gilloise;' +
    'uta arad|asociatia fotbal uta arad;verona|hellas verona;' +
    'vfb stuttgart|stuttgart|verein fur bewegungsspiele stuttgart 1893;' +
    'vfl wolfsburg|wolfsburg;vicenza|lr vicenza;viking fotballklubb|viking fk;' +
    'vit guimaraes|vitoria de guimaraes|vitoria guimaraes|vitoria sc;' +
    'west brom|west bromwich albion;west ham united|west ham;wigan|wigan athletic;' +
    'willem ii|willem;wolverhampton wanderers|wolverhampton|wolves;' +
    'zavolzhye engels|заволжье энгельс;' +
    'zenit s pb|ao fk zenit sankt peterburg|ao zenit sankt peterburg|zenit saint petersburg';
  const out = {};
  const groups = spec.split(';');
  for (let gi = 0; gi < groups.length; gi++) {
    const parts = groups[gi].split('|');
    const canon = parts[0];
    if (!canon) continue;
    for (let pi = 0; pi < parts.length; pi++) {
      if (parts[pi]) out[parts[pi]] = canon;
    }
  }
  return out;
})();
// END GENERATED: VAR_CLUB_ALIASES_

// BEGIN GENERATED: VAR_NATIONALITY_MAP_ (from data/nationality_taxonomy.json — run `npm run build:runtime`)
const VAR_NATIONALITY_MAP_ = (() => {
  const spec =
    'afghanistan|afghan;albania|albanian;algeria|algerian;american samoa|american samoan;' +
    'american virgin islands|u s virgin islands|united states virgin islands|us virgin islander|us virgin islands|virgin islands u s;' +
    'andorra|andorran;angola|angolan;anguilla|anguillan;antigua and barbuda|antiguan;' +
    'argentina|argentine|argentinian;armenia|armenian;aruba|aruban;australia|australian;' +
    'austria|austrian;azerbaijan|azerbaijani;bahamas|bahamian|the bahamas;bahrain|bahraini;' +
    'bangladesh|bangladeshi;barbados|barbadian;belarus|belarusian;belgium|belgian;' +
    'belize|belizean;benin|beninese;bermuda|bermudian;bhutan|bhutanese;bolivia|bolivian;' +
    'bonaire|bonaire sint eustatius and saba|bonairean;' +
    'bosnia and herzegovina|bosnia|bosnia herzegovina|bosnian;botswana|motswana;' +
    'brazil|brasil|brazilian;' +
    'british virgin islands|british virgin islander|virgin islands british;' +
    'brunei darussalam|brunei|bruneian;bulgaria|bulgarian;burkina faso|burkinabe;' +
    'burundi|burundian;cambodia|cambodian;cameroon|cameroonian;canada|canadian;' +
    'cape verde|cabo verde|cape verdean;cayman islands|caymanian;' +
    'central african republic|central african;chad|chadian;chile|chilean;' +
    'china|china pr|chinese|people s republic of china;chinese taipei|taiwan|taiwanese;' +
    'colombia|colombian;comoros|comorian;' +
    'congo|congo brazzaville|congolese|republic of the congo;cook islands|cook islander;' +
    'costa rica|costa rican;croatia|croatian;cuba|cuban;curacao|curacaoan;cyprus|cypriot;' +
    'czech republic|czech|czechia;denmark|danish;djibouti|djiboutian;' +
    'dominican republic|dominican;dominica|dominican;' +
    'dr congo|congo dr|congo kinshasa|democratic republic of the congo|dr congolese|zaire;' +
    'ecuador|ecuadorian;egypt|egyptian;el salvador|salvadoran;england|english;' +
    'equatorial guinea|equatoguinean;eritrea|eritrean;estonia|estonian;' +
    'eswatini|swazi|swaziland;ethiopia|ethiopian;falkland islands|falkland islander;' +
    'faroe islands|faroese;fiji|fijian;finland|finnish;france|french;' +
    'french guiana|french guianese;gabon|gabonese;georgia|georgian;' +
    'germany|east germany|german|west germany;ghana|ghanaian;gibraltar|gibraltarian;' +
    'greece|greek;grenada|grenadian;guadeloupe|guadeloupean;guam|guamanian;' +
    'guatemala|guatemalan;guinea bissau|bissau guinean;guinea|guinean;guyana|guyanese;' +
    'haiti|haitian;honduras|honduran;hong kong|hong kong china|hong konger|hongkong;' +
    'hungary|hungarian;iceland|icelandic;india|indian;indonesia|indonesian;' +
    'iran|ir iran|iranian|islamic republic of iran;iraq|iraqi;' +
    'ireland|irish|republic of ireland;isle of man|manx;israel|israeli;italy|italian;' +
    'ivory coast|cote d ivoire|ivorian;jamaica|jamaican;japan|japanese;jersey|jerseyman;' +
    'jordan|jordanian;kazakhstan|kazakh|kazakhstani;kenya|kenyan;kiribati|i kiribati;' +
    'kosovo|kosovan;kuwait|kuwaiti;kyrgyzstan|kyrgyz|kyrgyz republic;laos|lao pdr|laotian;' +
    'latvia|latvian;lebanon|lebanese;lesotho|basotho;liberia|liberian;libya|libyan;' +
    'liechtenstein|liechtensteiner;lithuania|lithuanian;luxembourg|luxembourgish;' +
    'macao|macanese|macau;madagascar|malagasy;malawi|malawian;malaysia|malaysian;' +
    'maldives|maldivian;mali|malian;malta|maltese;marshall islands|marshallese;' +
    'martinique|martiniquais;mauritania|mauritanian;mauritius|mauritian;mexico|mexican;' +
    'micronesia|federated states of micronesia|micronesian;moldova|moldovan;' +
    'monaco|monegasque;mongolia|mongolian;montenegro|montenegrin;montserrat|montserratian;' +
    'morocco|moroccan;mozambique|mozambican;myanmar|burma|burmese;namibia|namibian;' +
    'nauru|nauruan;nepal|nepalese;netherlands|dutch|holland|the netherlands;' +
    'new caledonia|neukaledonien|new caledonian;new zealand|new zealander;' +
    'nicaragua|nicaraguan;nigeria|nigerian;niger|nigerien;' +
    'north korea|dpr korea|korea dpr|korea north|north korean;' +
    'north macedonia|fyr macedonia|macedonia|macedonian|north macedonian;' +
    'northern ireland|northern irish;norway|norwegian;oman|omani;pakistan|pakistani;' +
    'palau|palauan;palestine|palestinian;panama|panamanian;' +
    'papua new guinea|papua new guinean;paraguay|paraguayan;peru|peruvian;' +
    'philippines|filipino;poland|polish;portugal|portuguese;puerto rico|puerto rican;' +
    'qatar|qatari;reunion|reunionese;romania|romanian;' +
    'russia|russian|russian federation|soviet union|ussr;rwanda|rwandan;' +
    'saint martin|saint martinoise;samoa|samoan;san marino|sammarinese;' +
    'sao tome and principe|sao tomean;saudi arabia|saudi|saudi arabian;scotland|scottish;' +
    'senegal|senegalese;serbia|serbia and montenegro|serbian|yugoslavia;' +
    'seychelles|seychellois;sierra leone|sierra leonean;singapore|singaporean;' +
    'sint maarten|sint maartener;slovakia|slovak|slovakian;slovenia|slovene|slovenian;' +
    'solomon islands|solomon islander;somalia|somali;south africa|south african;' +
    'south korea|korea republic|korea south|republic of korea|south korean;' +
    'south sudan|south sudanese|southern sudan;spain|spanish;sri lanka|sri lankan;' +
    'st kitts and nevis|kittitian|saint kitts and nevis;st lucia|saint lucia|saint lucian;' +
    'st vincent and the grenadines|saint vincent and the grenadines|st vincent and grenadinen|st vincent and grenadines|vincentian;' +
    'sudan|sudanese;suriname|surinamese;sweden|swedish;switzerland|swiss;' +
    'syria|syrian|syrian arab republic;tahiti|french polynesia|tahitian;tajikistan|tajik;' +
    'tanzania|tanzanian;thailand|thai;the gambia|gambia|gambian;' +
    'timor leste|east timor|timorese;togo|togolese;tonga|tongan;' +
    'trinidad and tobago|trinidadian;tunisia|tunisian;turkey|turkish|turkiye;' +
    'turkmenistan|turkmen;' +
    'turks and caicos islands|turks and caicos islander|turks and caicosinseln;' +
    'tuvalu|tuvaluan;uganda|ugandan;ukraine|ukrainian;united arab emirates|emirati|u a e|uae;' +
    'united kingdom|british|great britain|uk;' +
    'united states|american|u s a|united states of america|usa;uruguay|uruguayan;' +
    'uzbekistan|uzbek;vanuatu|ni vanuatu;vatican city|holy see|vatican;venezuela|venezuelan;' +
    'vietnam|viet nam|vietnamese;wales|welsh;yemen|yemeni;zambia|zambian;zimbabwe|zimbabwean';
  const out = {};
  const groups = spec.split(';');
  for (let gi = 0; gi < groups.length; gi++) {
    const parts = groups[gi].split('|');
    const canon = parts[0];
    if (!canon) continue;
    for (let pi = 0; pi < parts.length; pi++) {
      const key = parts[pi];
      if (!key) continue;
      if (!out[key]) out[key] = [canon];
      else if (out[key].indexOf(canon) === -1) out[key].push(canon);
    }
  }
  return out;
})();
// END GENERATED: VAR_NATIONALITY_MAP_

// BEGIN GENERATED: CLUB_AFFIX_RULES (from scripts/build_runtime.js — run `npm run build:runtime`)
const VAR_CLUB_AFFIX_PREFIX_RE_ =
  /^(1\s+fc|1\s+fsv|fussball\s+club|fussballclub|associazione\s+calcio|societa\s+sportiva\s+calcio|societa\s+sportiva|unione\s+sportiva|sport\s+club|sportclub|sportklub|sportverein|turn\s+und\s+sportgemeinschaft|verein\s+fur\s+leibesubungen|verein\s+fur\s+bewegungsspiele|esporte\s+clube|sociedade\s+esportiva|clube\s+de\s+regatas\s+do|s\s+a\s+f|fc|cf|ac|as|ss|sv|sc|sd|cd|ud|rc|rcd|fk|sk|bk|if|ifk|ogc|us|afc|ca|vfb|vfl|tsg|bsc|fsv|sl|ssc|acf|rsc|krc|hnk|uc|kv|ao|pfk|aps)\s+/;
const VAR_CLUB_AFFIX_SUFFIX_RE_ =
  /\s+(s\s+a\s+de\s+c\s+v|s\s+a\s+d|s\s+p\s+a|s\s+a\s+f|esporte\s+clube|futebol\s+clube|fussball\s+spielbetriebs|union\s+deportiva|jimnastik\s+kulubu|athlitikos\s+omilos|calcio|fc|cf|cfc|sc|bk|sv|ac|sd|ud|rc|afc|bc|cp|osc|fk|kv)$/;
const VAR_AMBIGUOUS_CLUB_AFFIX_STEMS_ = {
  atletico: true,
  inter: true,
  sporting: true,
  athletic: true,
  vitoria: true,
  spezia: true,
};
// END GENERATED: CLUB_AFFIX_RULES

/**
 * Canonicalizes a club name using exact alias lookup before affix stripping so
 * distinct homonyms (e.g. FC Barcelona vs Barcelona SC, AC Milan vs Inter Milan)
 * never collapse into one another.
 */
function canonicalVarClub_(clubName) {
  if (!clubName) return '';
  const raw = stripClubDisbandmentSuffix_(clubName);
  const norm = normalizeVarText_(raw);
  if (!norm) return '';
  if (VAR_CLUB_ALIASES_[norm]) return VAR_CLUB_ALIASES_[norm];
  // Preserve Brazilian state suffixes like -SC, -AC, -SP, -MG, -RJ, -BA, -RS, -PR, -PE, -CE, -GO
  if (/-[A-Z]{2}$/.test(raw)) return norm;
  const stripped = norm
    .replace(VAR_CLUB_AFFIX_PREFIX_RE_, '')
    .replace(VAR_CLUB_AFFIX_SUFFIX_RE_, '')
    .trim();
  if (
    stripped &&
    stripped !== norm &&
    VAR_AMBIGUOUS_CLUB_AFFIX_STEMS_[stripped] &&
    VAR_CLUB_ALIASES_[stripped] &&
    VAR_CLUB_ALIASES_[stripped] !== stripped
  ) {
    return norm;
  }
  if (VAR_CLUB_ALIASES_[stripped]) return VAR_CLUB_ALIASES_[stripped];
  return stripped || norm;
}

/**
 * Extracts explicit "from Club A to Club B" transfer club pairs from a VAR reason string,
 * ignoring non-club year or currency ranges (e.g. "from 2019 to 2021", "from €20M to €25M").
 */
function extractTransferClubPairsFromReason_(reason) {
  const text = String(reason || '').trim();
  if (!text) return [];
  const pairs = [];
  const pattern =
    /\bfrom\s+((?:[^,;!?()\n.]|\.(?=\s*(?:FC|CF|SC|AC|AS|SV|BV|VfB|VfL|TSG|FSV|Pauli|Étienne|Etienne|Germain|Gallen|Truiden|Pölten|Polten|Johnstone|Mirren|Albans|Kilda|Louis|Gilloise|[A-Z]\.)))+?)\s+to\s+((?:[^,;!?()\n.]|\.(?=\s*(?:FC|CF|SC|AC|AS|SV|BV|VfB|VfL|TSG|FSV|Pauli|Étienne|Etienne|Germain|Gallen|Truiden|Pölten|Polten|Johnstone|Mirren|Albans|Kilda|Louis|Gilloise|[A-Z]\.)))+?)(?=\s+(?:in|for|on|during|at|worth|after|before|exceeding|meeting|surpassing|which|where|with|as|when|and|but|however|although|while)\b|[,;!?()]|\.(?:\s|$)|$)/gi;
  let m;
  while ((m = pattern.exec(text)) !== null) {
    const rawFrom = m[1].replace(/\.+$/, '').trim();
    const rawTo = m[2].replace(/\.+$/, '').trim();
    if (!rawFrom || !rawTo) continue;
    if (rawFrom.length > 60 || rawTo.length > 60) continue;
    // Ignore year ranges (e.g. "from 2019 to 2021") and fee/numeric ranges (e.g. "from €20M to €25M")
    const nonClubRe = /^(?:(?:19|20)\d{2}(?:\/\d{2,4})?|[€$£]\s*\d|\d+(?:[.,]\d+)?\s*[mkb]?\b)/i;
    if (nonClubRe.test(rawFrom) || nonClubRe.test(rawTo)) continue;
    pairs.push({ fromClub: rawFrom, toClub: rawTo });
  }
  return pairs;
}

/**
 * Returns true if the VAR reason explicitly cites one or more "from Club A to Club B"
 * transfer pairs and NONE of them match the structured (fromClub, toClub) values via clubMatchesTheme_.
 */
function hasContradictoryTransferClubsInReason_(reason, fromClub, toClub) {
  const pairs = extractTransferClubPairsFromReason_(reason);
  if (pairs.length === 0) return false;
  for (let i = 0; i < pairs.length; i++) {
    if (
      clubMatchesTheme_(pairs[i].fromClub, fromClub) &&
      clubMatchesTheme_(pairs[i].toClub, toClub)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Deterministically rejects club_span Top Scorers approvals whose stat or reason
 * cites excluded second-tier/lower-division leagues, domestic cups,
 * or unfiltered all-competitions totals as the basis for the goal tally.
 */
function validateClubSpanCompetitionScope_(statStr, reasonStr) {
  const foldDiacritics = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

  const statText = foldDiacritics(statStr);
  // Strip explicit exclusion clauses in reason (e.g. "excluding FA Cup and Championship goals")
  // so valid responses echoing the exclusion rule are not falsely rejected.
  const reasonText = foldDiacritics(reasonStr).replace(
    /\b(?:exclud(?:ing|ed|es)|not\s+(?:counting|including)|without|minus)\s+[^.;,)]+/gi,
    ' '
  );

  const excludedCompRe =
    /\b(?:(?:efl\s+)?championship|2\.?\s*bundesliga|zweite\s+bundesliga|segunda\s+division|la\s*liga\s*(?:2|hypermotion|smartbank)|serie\s+b|ligue\s+2|efl\s+league\s+(?:one|two)|league\s+(?:one|two)|3\.?\s*liga|second[\s-]+(?:tier|division)|lower[\s-]+(?:tier|division)|fa\s+cup|efl\s+cup|carabao\s+cup|(?:football\s+)?league\s+cup|dfb[\s-]*pokal|copa\s+del\s+rey|coppa\s+italia|coupe\s+de\s+france|coupe\s+de\s+la\s+ligue|domestic\s+cups?)\b/i;

  const statExcludedMatch = statText.match(excludedCompRe);
  if (statExcludedMatch) {
    const params = { comp: statExcludedMatch[0] };
    return {
      valid: false,
      code: 'ts_excluded_comp',
      params: params,
      reason: formatVarReason_('en', 'ts_excluded_comp', params),
    };
  }

  const reasonExcludedMatch = reasonText.match(excludedCompRe);
  if (reasonExcludedMatch) {
    const params = { comp: reasonExcludedMatch[0] };
    return {
      valid: false,
      code: 'ts_excluded_comp',
      params: params,
      reason: formatVarReason_('en', 'ts_excluded_comp', params),
    };
  }

  const allCompRe =
    /\b(?:across\s+all\s+competitions|in\s+all\s+competitions|all[\s-]+competitions?\s+(?:totals?|goals?))\b/i;
  if (allCompRe.test(statText) || allCompRe.test(reasonText)) {
    return {
      valid: false,
      code: 'ts_all_comp',
      params: {},
      reason: formatVarReason_('en', 'ts_all_comp'),
    };
  }

  return { valid: true, reason: '' };
}

/**
 * Validates varResult.year and any year spans/seasons in rawParsedReason against
 * [startYear, endYear] for top_scorers club_span puzzles. Rejects missing/out-of-window
 * years, pre-startYear career spans or standalone years that lack an explicit in-window
 * subtraction/subtotal, full-career totals without subtraction, and ungrounded fallback
 * responses that omit explicit qualifying competition and in-window season evidence.
 */
function validateClubSpanYearWindow_(yearStr, reasonStr, startYearStr, endYearStr, options) {
  const startY = parseInt(startYearStr, 10);
  const endY = parseInt(endYearStr, 10);
  if (!Number.isFinite(startY) || !Number.isFinite(endY) || startY > endY) {
    return {
      valid: false,
      code: 'ts_invalid_window',
      params: {},
      reason: formatVarReason_('en', 'ts_invalid_window'),
    };
  }

  const opts = options && typeof options === 'object' ? options : {};
  const isUngrounded = opts.isUngrounded === true;
  const statText = String(opts.stat || '');

  const yearMatches = String(yearStr || '').match(/\b(?:19|20)\d{2}\b/g);
  if (!yearMatches || yearMatches.length === 0) {
    const params = { startY: startY, endY: endY };
    return {
      valid: false,
      code: 'ts_missing_year',
      params: params,
      reason: formatVarReason_('en', 'ts_missing_year', params),
    };
  }
  for (let i = 0; i < yearMatches.length; i++) {
    const y = parseInt(yearMatches[i], 10);
    if (!Number.isFinite(y) || y < startY || y > endY) {
      const params = { year: yearMatches[i], startY: startY, endY: endY };
      return {
        valid: false,
        code: 'ts_year_outside',
        params: params,
        reason: formatVarReason_('en', 'ts_year_outside', params),
      };
    }
  }

  const reason = String(reasonStr || '').trim();
  if (!reason) {
    if (isUngrounded) {
      const params = { startY: startY, endY: endY };
      return {
        valid: false,
        code: 'ts_ungrounded_missing_evidence',
        params: params,
        reason: formatVarReason_('en', 'ts_ungrounded_missing_evidence', params),
      };
    }
    return { valid: true, reason: '' };
  }

  const spans = [];
  const dashOrToRe =
    /\b((?:19|20)\d{2})(?:\/\d{2,4})?\s*(?:[-–—]|\bto\b|\bthrough\b|\buntil\b)\s*((?:19|20)\d{2})(?:\/\d{2,4})?\b/gi;
  let sm;
  while ((sm = dashOrToRe.exec(reason)) !== null) {
    spans.push({ start: parseInt(sm[1], 10), end: parseInt(sm[2], 10) });
  }
  const betweenRe =
    /\bbetween\s+((?:19|20)\d{2})(?:\/\d{2,4})?\s+and\s+((?:19|20)\d{2})(?:\/\d{2,4})?\b/gi;
  while ((sm = betweenRe.exec(reason)) !== null) {
    spans.push({ start: parseInt(sm[1], 10), end: parseInt(sm[2], 10) });
  }

  const seasonTokens = [];
  const seasonRe = /\b((?:19|20)\d{2})\s*[/–-]\s*(\d{2})\b/g;
  let ssm;
  while ((ssm = seasonRe.exec(reason)) !== null) {
    const sy = parseInt(ssm[1], 10);
    if (Number.isFinite(sy)) {
      seasonTokens.push(sy);
    }
  }

  const hasExplicitInWindowSpan =
    spans.some((sp) => {
      return sp.start >= startY && sp.end <= endY && sp.start <= sp.end;
    }) ||
    seasonTokens.some((sy) => {
      return sy >= startY && sy <= endY;
    });

  const hasExplicitSubtractionLanguage =
    /\b(?:subtract(?:ed|ing)?|exclud(?:ed|ing)?|pre-(?:19|20)\d{2}|in-window|after\s+(?:19|20)\d{2}|from\s+(?:19|20)\d{2}\s+onward|since\s+(?:19|20)\d{2}|post-(?:19|20)\d{2})\b/i.test(
      reason
    );
  const hasExplicitInWindowSubtotal = hasExplicitSubtractionLanguage && hasExplicitInWindowSpan;

  const hasQualifyingCompetitionEvidence =
    /\b(?:premier\s+league|la\s*liga|serie\s+a|bundesliga|ligue\s+1|belgian\s+(?:pro\s+league|first\s+division(?:\s+a)?)|jupiler\s+pro\s+league|pro\s+league|eredivisie|primeira\s+liga|liga\s+portugal|scottish\s+premiership|s[uü]per\s+lig|first\s+division|top[\s-]*flight|big[\s-]*5|(?:uefa\s+)?champions\s+league|\bucl\b|(?:uefa\s+)?europa\s+league|\buel\b|(?:uefa\s+)?(?:europa\s+)?conference\s+league|\buecl\b)\b/i.test(
      statText + ' ' + reason
    );

  const hasFullCareerLanguage =
    /\b(?:full\s+(?:club\s+)?career|career\s+totals?|career\s+goals?|all[\s-]*time|in\s+his\s+(?:club\s+)?career|overall\s+(?:club\s+)?totals?|total\s+goals?\s+for\s+the\s+club)\b/i.test(
      statText + ' ' + reason
    );

  if (hasFullCareerLanguage && !hasExplicitInWindowSubtotal) {
    const params = { startY: startY };
    return {
      valid: false,
      code: 'ts_full_career',
      params: params,
      reason: formatVarReason_('en', 'ts_full_career', params),
    };
  }

  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i];
    if (sp.end < startY || sp.start > endY) {
      const params = { spStart: sp.start, spEnd: sp.end, startY: startY, endY: endY };
      return {
        valid: false,
        code: 'ts_span_outside',
        params: params,
        reason: formatVarReason_('en', 'ts_span_outside', params),
      };
    }
    if (sp.start < startY && !hasExplicitInWindowSubtotal) {
      const params = { spStart: sp.start, spEnd: sp.end, startY: startY };
      return {
        valid: false,
        code: 'ts_span_before',
        params: params,
        reason: formatVarReason_('en', 'ts_span_before', params),
      };
    }
    if (sp.end > endY && !hasExplicitInWindowSubtotal) {
      const params = { spStart: sp.start, spEnd: sp.end, endY: endY };
      return {
        valid: false,
        code: 'ts_span_beyond',
        params: params,
        reason: formatVarReason_('en', 'ts_span_beyond', params),
      };
    }
  }

  // Catch standalone pre-startYear years (e.g. "joined in 2010", "2010/11") that did not form a YYYY-YYYY span
  const allReasonYears = reason.match(/\b(?:19|20)\d{2}\b/g) || [];
  let earliestPreStartYear = null;
  for (let i = 0; i < allReasonYears.length; i++) {
    const ry = parseInt(allReasonYears[i], 10);
    if (Number.isFinite(ry) && ry < startY) {
      if (earliestPreStartYear === null || ry < earliestPreStartYear) {
        earliestPreStartYear = ry;
      }
    }
  }
  if (earliestPreStartYear !== null && !hasExplicitInWindowSubtotal) {
    const params = { startY: startY, earliest: earliestPreStartYear };
    return {
      valid: false,
      code: 'ts_pre_start_tenure',
      params: params,
      reason: formatVarReason_('en', 'ts_pre_start_tenure', params),
    };
  }

  if (isUngrounded) {
    if (!hasQualifyingCompetitionEvidence) {
      return {
        valid: false,
        code: 'ts_ungrounded_no_comp',
        params: {},
        reason: formatVarReason_('en', 'ts_ungrounded_no_comp'),
      };
    }
    if (!hasExplicitInWindowSpan) {
      const params = { startY: startY, endY: endY };
      return {
        valid: false,
        code: 'ts_ungrounded_no_span',
        params: params,
        reason: formatVarReason_('en', 'ts_ungrounded_no_span', params),
      };
    }
  }

  return { valid: true, reason: '' };
}

/**
 * Checks whether a returned club name matches a required target/theme club name
 * using normalized exact equality, stripped-affix equality, and canonical aliases
 * (without unconstrained substring fallback).
 */
function clubMatchesTheme_(clubName, themeName) {
  const cleanClub = stripClubDisbandmentSuffix_(clubName);
  const cleanTheme = stripClubDisbandmentSuffix_(themeName);
  const normClub = normalizeVarText_(cleanClub);
  const normTheme = normalizeVarText_(cleanTheme);
  if (!normClub || !normTheme) return false;
  if (normClub === normTheme) return true;
  const canonClub = canonicalVarClub_(cleanClub);
  const canonTheme = canonicalVarClub_(cleanTheme);
  if (canonClub && canonTheme && canonClub === canonTheme) return true;
  return false;
}

/**
 * Checks whether a free-text evidence string mentions a required club name using
 * word-boundary token matching across canonical aliases while masking competing
 * multi-word clubs to prevent cross-club collisions (e.g. Inter Milan vs AC Milan).
 */
function prepareVarClubEvidence_(evidenceStr, requiredClub) {
  const cleanEvidence = stripClubDisbandmentSuffix_(evidenceStr);
  const cleanClub = stripClubDisbandmentSuffix_(requiredClub);
  const normEvidence = normalizeVarText_(cleanEvidence);
  const normClub = normalizeVarText_(cleanClub);
  if (!normEvidence || !normClub) return null;

  const targetCanon = canonicalVarClub_(cleanClub);
  let paddedEvidence = ' ' + normEvidence + ' ';

  const abbrevMatch = !VAR_CLUB_ALIASES_[normClub]
    ? normClub.match(/^([a-z]|atl|bor|dep|din|germ|indep|ph|vit)\s+([a-z]{2,}(?:\s+[a-z]{2,})?)$/)
    : null;
  const abbrevPrefix = abbrevMatch && abbrevMatch[2].length >= 5 ? abbrevMatch[1] : '';
  const abbrevSuffix = abbrevMatch && abbrevMatch[2].length >= 5 ? abbrevMatch[2] : '';

  const aliasKeys = Object.keys(VAR_CLUB_ALIASES_);
  const candidates = [normClub];
  if (targetCanon) {
    for (let i = 0; i < aliasKeys.length; i++) {
      const k = aliasKeys[i];
      if (VAR_CLUB_ALIASES_[k] === targetCanon && candidates.indexOf(k) === -1) {
        candidates.push(k);
      }
    }
  }
  if (!VAR_CLUB_ALIASES_[normClub] && !/-[A-Z]{2}$/.test(cleanClub)) {
    const coreClub = stripClubAffixes_(normClub);
    if (
      coreClub &&
      coreClub.length >= 3 &&
      !(
        coreClub !== normClub &&
        VAR_AMBIGUOUS_CLUB_AFFIX_STEMS_[coreClub] &&
        VAR_CLUB_ALIASES_[coreClub] &&
        VAR_CLUB_ALIASES_[coreClub] !== targetCanon
      ) &&
      (!VAR_CLUB_ALIASES_[coreClub] || VAR_CLUB_ALIASES_[coreClub] === targetCanon) &&
      candidates.indexOf(coreClub) === -1
    ) {
      candidates.push(coreClub);
    }
  }

  // Mask competing multi-word club aliases belonging to a different canonical group
  // (longest first) so e.g. "Inter Milan" never matches AC Milan's "milan" alias,
  // while skipping full-name expansions that match an unmapped abbreviated club prefix+suffix
  // and skipping shorter competing keys contained in a longer target candidate present in evidence.
  const competingMulti = [];
  for (let i = 0; i < aliasKeys.length; i++) {
    const k = aliasKeys[i];
    if (k.indexOf(' ') !== -1 && VAR_CLUB_ALIASES_[k] !== targetCanon) {
      if (
        abbrevSuffix &&
        k.indexOf(abbrevPrefix) === 0 &&
        k.slice(-(abbrevSuffix.length + 1)) === ' ' + abbrevSuffix
      ) {
        continue;
      }
      if (paddedEvidence.indexOf(' ' + k + ' ') !== -1) {
        let coveredByTarget = false;
        for (let ci = 0; ci < candidates.length; ci++) {
          const cand = candidates[ci];
          if (
            cand.length > k.length &&
            (' ' + cand + ' ').indexOf(' ' + k + ' ') !== -1 &&
            paddedEvidence.indexOf(' ' + cand + ' ') !== -1
          ) {
            coveredByTarget = true;
            break;
          }
        }
        if (!coveredByTarget) {
          competingMulti.push(k);
        }
      }
    }
  }
  if (competingMulti.length > 0) {
    competingMulti.sort((a, b) => b.length - a.length);
    for (let i = 0; i < competingMulti.length; i++) {
      paddedEvidence = paddedEvidence.split(' ' + competingMulti[i] + ' ').join(' ');
    }
  }

  candidates.sort((a, b) => b.length - a.length);

  return {
    normClub: normClub,
    paddedEvidence: paddedEvidence,
    candidates: candidates,
    abbrevSuffix: abbrevSuffix,
  };
}

function isTokenSpanCovered_(spanStart, spanEnd, spans) {
  for (let i = 0; i < spans.length; i++) {
    if (spanStart >= spans[i][0] && spanEnd <= spans[i][1]) {
      return true;
    }
  }
  return false;
}

function buildDisallowedClubQualifiersMap_(normClub, qualifierTokens) {
  const paddedNormClub = ' ' + normClub + ' ';
  const disallowed = {};
  for (let qi = 0; qi < qualifierTokens.length; qi++) {
    const q = qualifierTokens[qi];
    if (paddedNormClub.indexOf(' ' + q + ' ') === -1) {
      disallowed[q] = true;
    }
  }
  return disallowed;
}

function hasAdjacentDisallowedClubQualifier_(beforeText, afterText, disallowedQualifiers) {
  const beforeTrim = beforeText.trim();
  const afterTrim = afterText.trim();
  const effectiveAfter = afterTrim.replace(/^s(?:\s+|$)/, '');
  const prevTok = beforeTrim ? beforeTrim.slice(beforeTrim.lastIndexOf(' ') + 1) : '';
  const nextSpace = effectiveAfter.indexOf(' ');
  const nextTok = effectiveAfter
    ? nextSpace === -1
      ? effectiveAfter
      : effectiveAfter.slice(0, nextSpace)
    : '';
  if ((prevTok && disallowedQualifiers[prevTok]) || (nextTok && disallowedQualifiers[nextTok])) {
    return true;
  }
  const prevHyphenAge = beforeTrim.match(/(?:^|\s)u\s+(23|21|19|18)$/);
  if (prevHyphenAge && disallowedQualifiers['u' + prevHyphenAge[1]]) {
    return true;
  }
  const nextHyphenAge = effectiveAfter.match(/^u\s+(23|21|19|18)(?:\s|$)/);
  if (nextHyphenAge && disallowedQualifiers['u' + nextHyphenAge[1]]) {
    return true;
  }
  return false;
}

function evidenceMentionsClub_(evidenceStr, requiredClub) {
  const prepared = prepareVarClubEvidence_(evidenceStr, requiredClub);
  if (!prepared) return false;
  const { normClub, paddedEvidence, candidates, abbrevSuffix } = prepared;

  const clubQualifierTokens = [
    'b',
    'ii',
    'castilla',
    'atletic',
    'u23',
    'u21',
    'u19',
    'u18',
    'youth',
    'academy',
    'reserves',
    'juvenil',
    'women',
    'ladies',
    'femenino',
    'feminines',
    'femminile',
    'frauen',
    'wfc',
  ];
  const disallowedQualifiers = buildDisallowedClubQualifiersMap_(normClub, clubQualifierTokens);
  const disqualifiedSpans = [];

  for (let i = 0; i < candidates.length; i++) {
    const needle = ' ' + candidates[i] + ' ';
    let pos = paddedEvidence.indexOf(needle, 0);
    while (pos !== -1) {
      const spanStart = pos + 1;
      const spanEnd = pos + needle.length - 1;
      if (!isTokenSpanCovered_(spanStart, spanEnd, disqualifiedSpans)) {
        if (
          !hasAdjacentDisallowedClubQualifier_(
            paddedEvidence.slice(0, pos),
            paddedEvidence.slice(pos + needle.length),
            disallowedQualifiers
          )
        ) {
          return true;
        }
        disqualifiedSpans.push([spanStart, spanEnd]);
      }
      pos = paddedEvidence.indexOf(needle, pos + 1);
    }
  }

  // Support abbreviated dotted club prefixes such as "E. Frankfurt" -> "Eintracht Frankfurt",
  // "F. Düsseldorf" -> "Fortuna Düsseldorf", "G. Bordeaux" -> "Girondins de Bordeaux",
  // "Vit. Guimarães" -> "Vitória Guimarães", "Indep. Santa Fe" -> "Independiente Santa Fe",
  // "Ph. Union Acad" -> "Philadelphia Union Academy".
  if (abbrevSuffix) {
    const abbrevNeedle = ' ' + abbrevSuffix;
    let pos = paddedEvidence.indexOf(abbrevNeedle, 0);
    while (pos !== -1) {
      const afterStart = paddedEvidence.indexOf(' ', pos + abbrevNeedle.length);
      const afterSlice = afterStart === -1 ? '' : paddedEvidence.slice(afterStart + 1);
      const spanStart = pos + 1;
      const spanEnd = afterStart === -1 ? paddedEvidence.length - 1 : afterStart;
      if (!isTokenSpanCovered_(spanStart, spanEnd, disqualifiedSpans)) {
        if (
          !hasAdjacentDisallowedClubQualifier_(
            paddedEvidence.slice(0, pos),
            afterSlice,
            disallowedQualifiers
          )
        ) {
          return true;
        }
        disqualifiedSpans.push([spanStart, spanEnd]);
      }
      pos = paddedEvidence.indexOf(abbrevNeedle, pos + 1);
    }
  }
  return false;
}

/**
 * Checks whether a substantive evidence field ties a required club to a non-senior squad
 * (Castilla, Youth, Academy, Reserves, B, II, U18, U19, U21, U23, Juvenil, or Youth Graduate),
 * ignoring qualifier tokens that belong to the required club's own canonical name.
 */
function evidenceTiesClubToNonSeniorSquad_(evidenceStr, requiredClub) {
  const prepared = prepareVarClubEvidence_(evidenceStr, requiredClub);
  if (!prepared) return false;
  const { normClub, paddedEvidence, candidates, abbrevSuffix } = prepared;

  const nonSeniorQualifierTokens = [
    'castilla',
    'youth',
    'academy',
    'reserves',
    'b',
    'ii',
    'u18',
    'u19',
    'u21',
    'u23',
    'juvenil',
  ];
  const disallowedNonSenior = buildDisallowedClubQualifiersMap_(normClub, nonSeniorQualifierTokens);

  const isTiedAt = (beforeText, afterText) => {
    if (hasAdjacentDisallowedClubQualifier_(beforeText, afterText, disallowedNonSenior)) {
      return true;
    }
    const beforeTrim = beforeText.trim();
    const prepMatch = beforeTrim.match(
      /(?:^|\s)(youth|academy|reserves|castilla|juvenil|u\s*(?:18|19|21|23))(?:\s+(?:team|squad|academy|graduate|product|system|ranks|setup|side))?\s+(?:of|at|for|with|from)$/
    );
    if (prepMatch) {
      const qKey = prepMatch[1].replace(/\s+/g, '');
      if (disallowedNonSenior[qKey]) {
        return true;
      }
    }
    return false;
  };

  for (let i = 0; i < candidates.length; i++) {
    const needle = ' ' + candidates[i] + ' ';
    let pos = paddedEvidence.indexOf(needle, 0);
    while (pos !== -1) {
      if (isTiedAt(paddedEvidence.slice(0, pos), paddedEvidence.slice(pos + needle.length))) {
        return true;
      }
      pos = paddedEvidence.indexOf(needle, pos + 1);
    }
  }

  if (abbrevSuffix) {
    const abbrevNeedle = ' ' + abbrevSuffix;
    let pos = paddedEvidence.indexOf(abbrevNeedle, 0);
    while (pos !== -1) {
      const afterStart = paddedEvidence.indexOf(' ', pos + abbrevNeedle.length);
      const afterSlice = afterStart === -1 ? '' : paddedEvidence.slice(afterStart + 1);
      if (isTiedAt(paddedEvidence.slice(0, pos), afterSlice)) {
        return true;
      }
      pos = paddedEvidence.indexOf(abbrevNeedle, pos + 1);
    }
  }

  return false;
}

/**
 * Checks whether a substantive evidence field explicitly substantiates non-negated senior
 * first-team appearances for a required club in the same clause as an unflagged club mention.
 */
function evidenceSubstantiatesSeniorClubAppearances_(evidenceStr, requiredClub) {
  const raw = String(evidenceStr || '').trim();
  if (!raw || !requiredClub) return false;

  const clubQualifierTokens = [
    'b',
    'ii',
    'castilla',
    'atletic',
    'u23',
    'u21',
    'u19',
    'u18',
    'youth',
    'academy',
    'reserves',
    'juvenil',
    'women',
    'ladies',
    'femenino',
    'feminines',
    'femminile',
    'frauen',
    'wfc',
  ];
  const seniorTermRe =
    /\b(?:senior|first\s+team|primer\s+equipo|equipo\s+principal|equipe\s+principal)\b/;
  const negationRe =
    /\b(?:never|no|not|without|failed\s+to|zero|0|didn\s+t|did\s+not|nunca|sin|sem|nao)\b/;
  const clauseBreakRe = /\b(?:and|but|before|after|while|whereas|then|until|though|although)\b/;

  const sentences = raw.split(/[.!?;]+/);
  for (let si = 0; si < sentences.length; si++) {
    const sentence = sentences[si].trim();
    if (!sentence) continue;
    const prepared = prepareVarClubEvidence_(sentence, requiredClub);
    if (!prepared) continue;
    const { normClub, paddedEvidence, candidates, abbrevSuffix } = prepared;
    const disallowedQualifiers = buildDisallowedClubQualifiersMap_(normClub, clubQualifierTokens);
    const disqualifiedSpans = [];

    const checkUnflaggedMatch = (beforeText, afterText, spanStart, spanEnd) => {
      if (isTokenSpanCovered_(spanStart, spanEnd, disqualifiedSpans)) {
        return false;
      }
      if (hasAdjacentDisallowedClubQualifier_(beforeText, afterText, disallowedQualifiers)) {
        disqualifiedSpans.push([spanStart, spanEnd]);
        return false;
      }
      const beforeParts = beforeText.trim().split(clauseBreakRe);
      const beforeClause = beforeParts[beforeParts.length - 1].trim();
      const beforeWords = beforeClause ? beforeClause.split(/\s+/).slice(-10).join(' ') : '';
      if (beforeWords && seniorTermRe.test(beforeWords) && !negationRe.test(beforeWords)) {
        return true;
      }

      const afterParts = afterText.trim().split(clauseBreakRe);
      const afterClause = afterParts[0].trim();
      const afterWords = afterClause ? afterClause.split(/\s+/).slice(0, 6).join(' ') : '';
      if (
        afterWords &&
        seniorTermRe.test(afterWords) &&
        !negationRe.test(afterWords) &&
        !negationRe.test(beforeWords)
      ) {
        return true;
      }
      return false;
    };

    for (let i = 0; i < candidates.length; i++) {
      const needle = ' ' + candidates[i] + ' ';
      let pos = paddedEvidence.indexOf(needle, 0);
      while (pos !== -1) {
        if (
          checkUnflaggedMatch(
            paddedEvidence.slice(0, pos),
            paddedEvidence.slice(pos + needle.length),
            pos + 1,
            pos + needle.length - 1
          )
        ) {
          return true;
        }
        pos = paddedEvidence.indexOf(needle, pos + 1);
      }
    }

    if (abbrevSuffix) {
      const abbrevNeedle = ' ' + abbrevSuffix;
      let pos = paddedEvidence.indexOf(abbrevNeedle, 0);
      while (pos !== -1) {
        const afterStart = paddedEvidence.indexOf(' ', pos + abbrevNeedle.length);
        const afterSlice = afterStart === -1 ? '' : paddedEvidence.slice(afterStart + 1);
        const spanStart = pos + 1;
        const spanEnd = afterStart === -1 ? paddedEvidence.length - 1 : afterStart;
        if (checkUnflaggedMatch(paddedEvidence.slice(0, pos), afterSlice, spanStart, spanEnd)) {
          return true;
        }
        pos = paddedEvidence.indexOf(abbrevNeedle, pos + 1);
      }
    }
  }

  return false;
}

/**
 * Checks whether a returned nationality matches a required nationality using exact
 * canonical lookup across data/nationality_taxonomy.json (no substring fallback).
 */
function nationalityMatches_(returnedNat, requiredNat) {
  const a = normalizeVarText_(returnedNat);
  const b = normalizeVarText_(requiredNat);
  if (!a || !b) return false;
  if (a === b) return true;
  const setA = VAR_NATIONALITY_MAP_[a];
  const setB = VAR_NATIONALITY_MAP_[b];
  if (!setA || !setB) return false;
  for (let i = 0; i < setA.length; i++) {
    if (setB.indexOf(setA[i]) !== -1) return true;
  }
  return false;
}

/**
 * Checks whether a free-text evidence string mentions a required nationality using
 * word-boundary token matching across canonical aliases and demonyms while masking
 * competing multi-word nationalities (e.g. Northern Ireland vs Ireland) and ignoring
 * youth age-group mentions (e.g. Spain U21) when a senior national team is required.
 */
function evidenceMentionsNationality_(evidenceStr, requiredNat) {
  const normEvidence = normalizeVarText_(evidenceStr);
  const normNat = normalizeVarText_(requiredNat);
  if (!normEvidence || !normNat) return false;
  const targetCanons = VAR_NATIONALITY_MAP_[normNat];
  if (!targetCanons || targetCanons.length === 0) return false;

  const sharesCanon = (canons) => {
    if (!canons) return false;
    for (let j = 0; j < targetCanons.length; j++) {
      if (canons.indexOf(targetCanons[j]) !== -1) return true;
    }
    return false;
  };

  let paddedEvidence = ' ' + normEvidence + ' ';
  const natKeys = Object.keys(VAR_NATIONALITY_MAP_);
  const competingMulti = [];
  for (let i = 0; i < natKeys.length; i++) {
    const k = natKeys[i];
    if (k.indexOf(' ') !== -1 && !sharesCanon(VAR_NATIONALITY_MAP_[k])) {
      if (paddedEvidence.indexOf(' ' + k + ' ') !== -1) {
        competingMulti.push(k);
      }
    }
  }
  if (competingMulti.length > 0) {
    competingMulti.sort((a, b) => b.length - a.length);
    for (let i = 0; i < competingMulti.length; i++) {
      paddedEvidence = paddedEvidence.split(' ' + competingMulti[i] + ' ').join(' ');
    }
  }

  const requireSeniorNat =
    !/\b(?:u\s*(?:23|21|20|19|18|17)|under\s+(?:23|21|20|19|18|17)|youth)\b/.test(normNat);
  const youthNatBeforeRe =
    /(?:^|\s)(?:u\s*(?:23|21|20|19|18|17)|under\s+(?:23|21|20|19|18|17)|youth)$/;
  const youthNatAfterRe =
    /^(?:u\s*(?:23|21|20|19|18|17)|under\s+(?:23|21|20|19|18|17)|youth)(?:\s|$)/;
  const hasSeniorNatMention = (phrase) => {
    const needle = ' ' + phrase + ' ';
    let pos = paddedEvidence.indexOf(needle, 0);
    while (pos !== -1) {
      if (!requireSeniorNat) {
        return true;
      }
      const before = paddedEvidence.slice(0, pos).trim();
      const after = paddedEvidence.slice(pos + needle.length).trim();
      if (!youthNatBeforeRe.test(before) && !youthNatAfterRe.test(after)) {
        return true;
      }
      pos = paddedEvidence.indexOf(needle, pos + 1);
    }
    return false;
  };

  if (hasSeniorNatMention(normNat)) {
    return true;
  }
  for (let i = 0; i < natKeys.length; i++) {
    const k = natKeys[i];
    if (sharesCanon(VAR_NATIONALITY_MAP_[k]) && hasSeniorNatMention(k)) {
      return true;
    }
  }
  return false;
}

// ── Cookieless Outreach Referrals & Closed-Loop Attribution Rollup ─────────

const PROD_PLAYMAKER_HOST_RE = /^(?:www\.)?playmaker\.best$/i;
const ISO_UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const OUTREACH_CONVERSION_EVENTS = {
  page_view: 'consented_visits',
  game_start: 'game_starts',
  press_kit_download: 'press_kit_downloads',
};

/**
 * Normalizes an outreach UTM slug (matches gas_outreach/Code.js normalizeProspectSlug).
 */
function normalizeOutreachSlug_(value, maxLen) {
  const limit = typeof maxLen === 'number' && maxLen > 0 ? maxLen : 120;
  let slug = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (slug.length > limit) {
    slug = slug.slice(0, limit).replace(/_+$/, '');
  }
  return slug;
}

/**
 * Normalizes a route path for aggregate cookieless outreach referral rows (no query/hash).
 */
function normalizeOutreachPath_(rawPath) {
  let normalized = String(rawPath || '/')
    .trim()
    .split(/[?#]/)[0];
  if (!normalized) return '/';
  if (!normalized.startsWith('/')) normalized = '/' + normalized;
  normalized = normalized.replace(/\/{2,}/g, '/');
  return normalized.slice(0, 200);
}

/**
 * Validates that an outreach_referral payload originates from production playmaker.best
 * and does not reference template paths.
 */
function isProductionOutreachPayload_(payload) {
  const rawUrl = String(payload.url || '')
    .trim()
    .toLowerCase();
  const rawHost = String(payload.host || '')
    .trim()
    .toLowerCase();
  const rawPath = String(payload.path || '')
    .trim()
    .toLowerCase();

  if (
    rawPath.includes('/templates/') ||
    rawPath.includes('_template.html') ||
    rawUrl.includes('/templates/') ||
    rawUrl.includes('_template.html')
  ) {
    return false;
  }

  if (rawUrl) {
    const match = rawUrl.match(/^https?:\/\/([^/?#:]+)/);
    const urlHost = match ? match[1] : '';
    if (!PROD_PLAYMAKER_HOST_RE.test(urlHost)) {
      return false;
    }
  }

  if (rawHost) {
    if (!PROD_PLAYMAKER_HOST_RE.test(rawHost)) {
      return false;
    }
  }

  if (!rawUrl && !rawHost) {
    return false;
  }

  return true;
}

const SERIAL_DATE_TZ_FORMATTERS_ = {};

function getSerialDateTzFormatter_(timeZone) {
  if (Object.prototype.hasOwnProperty.call(SERIAL_DATE_TZ_FORMATTERS_, timeZone)) {
    return SERIAL_DATE_TZ_FORMATTERS_[timeZone];
  }
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    SERIAL_DATE_TZ_FORMATTERS_[timeZone] = formatter;
    return formatter;
  } catch (_) {
    SERIAL_DATE_TZ_FORMATTERS_[timeZone] = null;
    return null;
  }
}

function getTimeZoneOffsetMs_(utcMs, formatter) {
  const parts = formatter.formatToParts(new Date(utcMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === 'year') year = parseInt(p.value, 10);
    else if (p.type === 'month') month = parseInt(p.value, 10);
    else if (p.type === 'day') day = parseInt(p.value, 10);
    else if (p.type === 'hour') hour = parseInt(p.value, 10) % 24;
    else if (p.type === 'minute') minute = parseInt(p.value, 10);
    else if (p.type === 'second') second = parseInt(p.value, 10);
  }
  const msRemainder = ((utcMs % 1000) + 1000) % 1000;
  const utcWholeSecMs = utcMs - msRemainder;
  const localAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  return localAsUtcMs - utcWholeSecMs;
}

/**
 * Converts a cell value (Date object, numeric Google Sheets serial date, or string)
 * into an ISO-8601 UTC timestamp string.
 * Numeric Sheets serial dates represent wall-clock time in the spreadsheet timezone.
 */
function toIsoTimestampCellString_(val, timeZone) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 0) return '';
    const wallMs = Math.round((val - 25569) * 86400000);
    if (!Number.isFinite(wallMs)) return '';
    const tz = String(timeZone || getSpreadsheetTimeZoneSafe_() || 'UTC').trim() || 'UTC';
    let utcMs = wallMs;
    if (tz !== 'UTC' && tz !== 'Etc/UTC' && tz !== 'GMT' && typeof Intl !== 'undefined') {
      const formatter = getSerialDateTzFormatter_(tz);
      if (formatter) {
        const offset1 = getTimeZoneOffsetMs_(wallMs, formatter);
        const guess1 = wallMs - offset1;
        const offset2 = getTimeZoneOffsetMs_(guess1, formatter);
        utcMs = wallMs - offset2;
      }
    }
    const serialDate = new Date(utcMs);
    if (!isNaN(serialDate.getTime())) {
      return serialDate.toISOString();
    }
    return '';
  }
  const str = String(val || '').trim();
  if (!str) return '';
  if (ISO_UTC_DATE_RE.test(str)) {
    return str + 'T00:00:00.000Z';
  }
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }
  return str;
}

const OUTREACH_REFERRALS_SHEET_HEADER_CONFIG_ = {
  cacheKey: SHEET_HEADERS_CACHE_KEY_OUTREACH_REFERRALS,
  fontColor: '#39ff14',
  defaultHeaders: OUTREACH_REFERRALS_HEADERS,
  expectedCols: [
    { name: 'UTC Date', exact: ['utc date', 'utc_date'] },
    { name: 'UTM Source', exact: ['utm source', 'utm_source'] },
    { name: 'UTM Medium', exact: ['utm medium', 'utm_medium'] },
    { name: 'UTM Campaign', exact: ['utm campaign', 'utm_campaign'] },
    { name: 'UTM Content', exact: ['utm content', 'utm_content'] },
    { name: 'Locale', exact: ['locale'] },
    { name: 'Path', exact: ['path'] },
    { name: 'Landings', exact: ['landings'] },
    { name: 'Last Updated', exact: ['last updated', 'last_updated'] },
    { name: 'First Seen', exact: ['first seen', 'first_seen'] },
  ],
};

/**
 * Ensures the Outreach_Referrals sheet has the standard aggregate header row.
 */
function ensureOutreachReferralsHeaders_(sheet, options) {
  return ensureSheetHeaders_(sheet, OUTREACH_REFERRALS_SHEET_HEADER_CONFIG_, options);
}

/**
 * Maps outreach referral fields into an array matching the live Outreach_Referrals header order.
 */
function buildOutreachReferralRow_(headers, fields) {
  const effectiveHeaders =
    Array.isArray(headers) && headers.length > 0 ? headers : OUTREACH_REFERRALS_HEADERS;
  return effectiveHeaders.map((header) => {
    const h = normalizeHeaderName_(header);
    if (h === 'utc date' || h === 'utc_date') return fields.utcDate;
    if (h === 'utm source' || h === 'utm_source') return fields.utmSource;
    if (h === 'utm medium' || h === 'utm_medium') return fields.utmMedium;
    if (h === 'utm campaign' || h === 'utm_campaign') return fields.utmCampaign;
    if (h === 'utm content' || h === 'utm_content') return fields.utmContent;
    if (h === 'locale') return fields.locale;
    if (h === 'path') return fields.routePath;
    if (h === 'landings') return fields.landings;
    if (h === 'last updated' || h === 'last_updated') return fields.lastUpdated;
    if (h === 'first seen' || h === 'first_seen')
      return fields.firstSeen || fields.lastUpdated || '';
    return '';
  });
}

/**
 * Handles type: "outreach_referral" cookieless aggregate counter increments.
 * Stores strictly non-identifying aggregate counters in Outreach_Referrals.
 */
function handleOutreachReferral(payload) {
  if (!isProductionOutreachPayload_(payload)) {
    return jsonResponse_({ status: 'ignored', reason: 'Non-production or template URL' });
  }

  const utmMedium = String(payload.utm_medium || payload.utmMedium || '')
    .trim()
    .toLowerCase();
  const utmCampaign = normalizeOutreachSlug_(payload.utm_campaign || payload.utmCampaign);
  if (!isSupportedOutreachAttribution_(utmMedium, utmCampaign)) {
    return jsonResponse_({ status: 'ignored', reason: 'Unsupported utm_medium' });
  }

  const utmSource = normalizeOutreachSlug_(payload.utm_source || payload.utmSource);
  if (!utmSource) {
    return jsonResponse_({ status: 'ignored', reason: 'Missing utm_source' });
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const utcDate = nowIso.slice(0, 10);
  const utmContent = normalizeOutreachSlug_(payload.utm_content || payload.utmContent);
  const locale = normalizeSupportedLocale_(payload.locale);
  const routePath = normalizeOutreachPath_(payload.path);
  const referralFields = {
    utcDate: utcDate,
    utmSource: utmSource,
    utmMedium: utmMedium,
    utmCampaign: utmCampaign,
    utmContent: utmContent,
    locale: locale,
    routePath: routePath,
    landings: 1,
    lastUpdated: nowIso,
    firstSeen: nowIso,
  };

  const fastResult = tryAppendRowsViaSheetsV4_(
    OUTREACH_REFERRALS_SHEET_NAME,
    OUTREACH_REFERRALS_SHEET_HEADER_CONFIG_,
    (headers) => [sanitizeRow(buildOutreachReferralRow_(headers, referralFields))],
    'outreach referral append'
  );
  if (fastResult.ok) {
    return jsonResponse_({ status: 'success', landings: 1 });
  }

  const doc = getActiveSpreadsheetAndPersistId_();

  const lockHandle = acquireSheetWriteLock_(5000);
  if (!lockHandle.acquired) {
    return jsonResponse_({
      status: 'error',
      code: 'lock_timeout',
      retryable: true,
      message: 'Server busy, please retry',
    });
  }
  try {
    let sheet = doc.getSheetByName(OUTREACH_REFERRALS_SHEET_NAME);
    if (!sheet) {
      sheet = doc.insertSheet(OUTREACH_REFERRALS_SHEET_NAME);
    }
    const headers = ensureOutreachReferralsHeaders_(sheet, { lockHeld: true });
    const headerMap = buildHeaderIndexMap_(headers);
    const dateColIdx =
      headerMap['utc date'] !== undefined
        ? headerMap['utc date']
        : headerMap['utc_date'] !== undefined
          ? headerMap['utc_date']
          : 0;
    const targetRow = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() + 1 : 0;
    if (targetRow >= 2 && typeof sheet.getRange === 'function') {
      const dateCell = sheet.getRange(targetRow, dateColIdx + 1, 1, 1);
      if (dateCell && typeof dateCell.setNumberFormat === 'function') {
        dateCell.setNumberFormat('@');
      }
    }
    sheet.appendRow(sanitizeRow(buildOutreachReferralRow_(headers, referralFields)));

    return jsonResponse_({ status: 'success', landings: 1 });
  } finally {
    releaseSheetWriteLock_(lockHandle, 'Outreach referral');
  }
}

/**
 * Converts a 0-based column index into an A1 notation column letter (e.g. 0 -> 'A', 26 -> 'AA').
 */
function columnIndexToA1Letter_(colIndex) {
  let num = colIndex + 1;
  let letters = '';
  while (num > 0) {
    const rem = (num - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    num = Math.floor((num - 1) / 26);
  }
  return letters;
}

/**
 * Resolves the spreadsheet ID from persisted cache/properties or spreadsheet.getId().
 */
function resolveSpreadsheetIdForSheetsApi_(spreadsheet) {
  let spreadsheetId = getPersistedSpreadsheetId_();
  if (!spreadsheetId && spreadsheet && typeof spreadsheet.getId === 'function') {
    spreadsheetId = String(spreadsheet.getId() || '').trim();
    if (spreadsheetId) {
      persistSpreadsheetId_(spreadsheetId);
    }
  }
  return spreadsheetId;
}

/**
 * Reads row 1 of the Events sheet only, reusing cached headers from
 * SHEET_HEADERS_CACHE_KEY_EVENTS when valid.
 */
function readEventsHeaderRow_(eventsSheet, spreadsheetId) {
  const cachedHeaders = safeCacheGetJson_(SHEET_HEADERS_CACHE_KEY_EVENTS);
  if (Array.isArray(cachedHeaders) && cachedHeaders.length > 0) {
    return cachedHeaders.slice();
  }

  const sheetName =
    eventsSheet && typeof eventsSheet.getName === 'function'
      ? eventsSheet.getName() || 'Events'
      : 'Events';
  const escapedSheetName = sheetName.replace(/'/g, "''");
  let headers = null;

  if (spreadsheetId && hasSheetsValuesMethod_('get')) {
    try {
      const headerResp = Sheets.Spreadsheets.Values.get(
        spreadsheetId,
        "'" + escapedSheetName + "'!1:1"
      );
      if (
        headerResp &&
        Array.isArray(headerResp.values) &&
        Array.isArray(headerResp.values[0]) &&
        headerResp.values[0].length > 0
      ) {
        headers = headerResp.values[0].slice();
      }
    } catch (headerErr) {
      console.warn(
        'Sheets v4 header read failed for Events; falling back to SpreadsheetApp row 1:',
        headerErr
      );
    }
  }

  if (!headers && eventsSheet) {
    const lastCol =
      typeof eventsSheet.getLastColumn === 'function' ? eventsSheet.getLastColumn() : 0;
    if (lastCol > 0) {
      headers = eventsSheet.getRange(1, 1, 1, lastCol).getValues()[0] || [];
    } else {
      headers = [];
    }
  }

  if (
    Array.isArray(headers) &&
    headers.length > 0 &&
    hasValidSheetHeaders_(headers, getEventsSheetHeaderConfig_())
  ) {
    safeCachePutJson_(SHEET_HEADERS_CACHE_KEY_EVENTS, headers, SHEET_HEADERS_CACHE_TTL_SECONDS);
  }

  return Array.isArray(headers) ? headers : [];
}

/**
 * Reads only the requested 0-based column indices (from row 2 downward) from Events.
 * Uses a single Sheets v4 batchGet call with majorDimension: 'COLUMNS' when available,
 * falling back to column-scoped SpreadsheetApp getRange calls. Never calls getDataRange().
 */
function readProjectedEventsColumns_(eventsSheet, spreadsheetId, lastRow, colIndices, startRow) {
  const uniqueCols = [];
  const seen = {};
  for (let i = 0; i < colIndices.length; i++) {
    const idx = colIndices[i];
    if (typeof idx === 'number' && idx >= 0 && !seen[idx]) {
      seen[idx] = true;
      uniqueCols.push(idx);
    }
  }

  const effectiveStartRow =
    typeof startRow === 'number' && Number.isFinite(startRow) && startRow >= 2
      ? Math.floor(startRow)
      : 2;

  const columnsByIndex = {};
  if (uniqueCols.length === 0 || lastRow <= 1 || effectiveStartRow > lastRow) {
    return {
      columnsByIndex: columnsByIndex,
      rowCount: 0,
      startRow: effectiveStartRow,
      endRow: lastRow,
    };
  }

  const maxRows = lastRow - effectiveStartRow + 1;
  const sheetName =
    eventsSheet && typeof eventsSheet.getName === 'function'
      ? eventsSheet.getName() || 'Events'
      : 'Events';
  const escapedSheetName = sheetName.replace(/'/g, "''");

  if (spreadsheetId && hasSheetsValuesMethod_('batchGet')) {
    const ranges = uniqueCols.map((colIdx) => {
      const colLetter = columnIndexToA1Letter_(colIdx);
      if (effectiveStartRow === 2) {
        return "'" + escapedSheetName + "'!" + colLetter + '2:' + colLetter;
      }
      return (
        "'" + escapedSheetName + "'!" + colLetter + effectiveStartRow + ':' + colLetter + lastRow
      );
    });
    try {
      const batch = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
        ranges: ranges,
        majorDimension: 'COLUMNS',
        valueRenderOption: 'UNFORMATTED_VALUE',
        dateTimeRenderOption: 'SERIAL_NUMBER',
      });
      if (
        batch &&
        Array.isArray(batch.valueRanges) &&
        batch.valueRanges.length === uniqueCols.length
      ) {
        let rowCount = 0;
        for (let k = 0; k < uniqueCols.length; k++) {
          const vr = batch.valueRanges[k];
          let colValues =
            vr && Array.isArray(vr.values) && Array.isArray(vr.values[0]) ? vr.values[0] : [];
          if (colValues.length > maxRows) {
            colValues = colValues.slice(0, maxRows);
          }
          columnsByIndex[uniqueCols[k]] = colValues;
          if (colValues.length > rowCount) {
            rowCount = colValues.length;
          }
        }
        return {
          columnsByIndex: columnsByIndex,
          rowCount: rowCount,
          startRow: effectiveStartRow,
          endRow: lastRow,
        };
      }
    } catch (batchErr) {
      console.warn(
        'Sheets v4 batchGet failed for Events attribution projection; falling back to column-scoped getRange:',
        batchErr
      );
    }
  }

  const numRows = maxRows;
  for (let k = 0; k < uniqueCols.length; k++) {
    const colIdx = uniqueCols[k];
    const rawCol = eventsSheet.getRange(effectiveStartRow, colIdx + 1, numRows, 1).getValues();
    const flatCol = new Array(rawCol.length);
    for (let r = 0; r < rawCol.length; r++) {
      flatCol[r] = rawCol[r] ? rawCol[r][0] : '';
    }
    columnsByIndex[colIdx] = flatCol;
  }
  return {
    columnsByIndex: columnsByIndex,
    rowCount: numRows,
    startRow: effectiveStartRow,
    endRow: lastRow,
  };
}

/**
 * Validates a cached outreach attribution rollup object read from ScriptCache.
 */
function isValidOutreachAttributionRollup_(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    typeof value.generatedAt === 'string' &&
    value.totals &&
    typeof value.totals === 'object' &&
    value.byPartner &&
    typeof value.byPartner === 'object' &&
    Array.isArray(value.partners) &&
    Array.isArray(value.bySegment)
  );
}

/**
 * Loads persisted Outreach_Attribution_Rollup Events-derived counts (consented_visits,
 * game_starts, press_kit_downloads, filtered_events_bot_landings, and last_referral_at)
 * as an incremental baseline.
 * Cookieless landings and Outreach_Referrals bot landings are intentionally excluded because
 * they are recomputed fresh from Outreach_Referrals (which is losslessly compacted rather
 * than TTL-pruned).
 */
function loadOutreachRollupBaseline_(
  summarySheet,
  sheetTz,
  ensurePartner,
  ensureSegment,
  activeCampaignSet,
  maxTimestamp
) {
  let latestOverall = '';
  if (!summarySheet || typeof summarySheet.getLastRow !== 'function') {
    return latestOverall;
  }
  const lastRow = summarySheet.getLastRow();
  if (lastRow <= 1) {
    return latestOverall;
  }
  const data = summarySheet.getDataRange().getValues();
  if (!Array.isArray(data) || data.length <= 1) {
    return latestOverall;
  }
  const headerMap = buildHeaderIndexMap_(data[0] || []);
  const hasKnownHeaders =
    headerMap['utm source'] !== undefined || headerMap['consented visits'] !== undefined;
  const sourceIdx = headerMap['utm source'] !== undefined ? headerMap['utm source'] : 0;
  const campaignIdx = headerMap['utm campaign'] !== undefined ? headerMap['utm campaign'] : 1;
  const contentIdx = headerMap['utm content'] !== undefined ? headerMap['utm content'] : 2;
  const consentedIdx =
    headerMap['consented visits'] !== undefined ? headerMap['consented visits'] : 5;
  const startsIdx = headerMap['game starts'] !== undefined ? headerMap['game starts'] : 6;
  const downloadsIdx =
    headerMap['press kit downloads'] !== undefined ? headerMap['press kit downloads'] : 7;
  const lastRefIdx =
    headerMap['last referral at'] !== undefined ? headerMap['last referral at'] : 8;
  const filteredEventsBotsIdx =
    headerMap['filtered events bots'] !== undefined
      ? headerMap['filtered events bots']
      : hasKnownHeaders
        ? -1
        : 10;

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (!Array.isArray(row)) continue;
    const source = normalizeOutreachSlug_(unquoteSheetCell_(row[sourceIdx]));
    if (!source) continue;
    const campaign = normalizeOutreachSlug_(unquoteSheetCell_(row[campaignIdx]));
    const content = normalizeOutreachSlug_(unquoteSheetCell_(row[contentIdx]));
    const consentedVisits = parseInt(row[consentedIdx], 10) || 0;
    const gameStarts = parseInt(row[startsIdx], 10) || 0;
    const pressKitDownloads = parseInt(row[downloadsIdx], 10) || 0;
    const filteredEventsBots =
      filteredEventsBotsIdx >= 0 ? parseInt(row[filteredEventsBotsIdx], 10) || 0 : 0;
    const ts = toIsoTimestampCellString_(row[lastRefIdx], sheetTz);

    if (
      consentedVisits <= 0 &&
      gameStarts <= 0 &&
      pressKitDownloads <= 0 &&
      filteredEventsBots <= 0
    ) {
      continue;
    }

    const hasHumanEvents = consentedVisits > 0 || gameStarts > 0 || pressKitDownloads > 0;
    const partner = ensurePartner(source);
    partner.consented_visits += consentedVisits;
    partner.game_starts += gameStarts;
    partner.press_kit_downloads += pressKitDownloads;
    if (filteredEventsBots > 0) {
      partner.filtered_events_bot_landings =
        (partner.filtered_events_bot_landings || 0) + filteredEventsBots;
      partner.filtered_bot_landings = (partner.filtered_bot_landings || 0) + filteredEventsBots;
    }
    if (hasHumanEvents) {
      partner.last_referral_at = maxTimestamp(partner.last_referral_at, ts);
      if (campaign) {
        partner.campaigns[campaign] = true;
        activeCampaignSet[campaign] = true;
      }
      if (content) partner.contents[content] = true;
    }

    const seg = ensureSegment(source, campaign, content);
    seg.consented_visits += consentedVisits;
    seg.game_starts += gameStarts;
    seg.press_kit_downloads += pressKitDownloads;
    if (filteredEventsBots > 0) {
      seg.filtered_events_bot_landings =
        (seg.filtered_events_bot_landings || 0) + filteredEventsBots;
      seg.filtered_bot_landings = (seg.filtered_bot_landings || 0) + filteredEventsBots;
    }
    if (hasHumanEvents) {
      seg.last_referral_at = maxTimestamp(seg.last_referral_at, ts);
      latestOverall = maxTimestamp(latestOverall, ts);
    }
  }

  return latestOverall;
}

/**
 * Normalizes and optionally prunes an active visitor-touchpoint map to the 7-day attribution window.
 * Accepts both object entries ({ ms, source, campaign, content }) and compact persisted tuples
 * ([ms, source, campaign, content]).
 */
function normalizeOutreachVisitorTouchpoints_(rawMap, refMs) {
  const normalized = {};
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
    return normalized;
  }
  const hasRef = typeof refMs === 'number' && Number.isFinite(refMs);
  const keys = Object.keys(rawMap);
  for (let i = 0; i < keys.length; i++) {
    const visitorId = String(keys[i] || '').trim();
    if (!visitorId) continue;
    const entry = rawMap[keys[i]];
    let ms = NaN;
    let source = '';
    let campaign = '';
    let content = '';
    if (Array.isArray(entry)) {
      ms = Number(entry[0]);
      source = normalizeOutreachSlug_(entry[1]);
      campaign = normalizeOutreachSlug_(entry[2]);
      content = normalizeOutreachSlug_(entry[3]);
    } else if (entry && typeof entry === 'object') {
      ms = Number(entry.ms);
      source = normalizeOutreachSlug_(entry.source);
      campaign = normalizeOutreachSlug_(entry.campaign);
      content = normalizeOutreachSlug_(entry.content);
    }
    if (!Number.isFinite(ms) || !source) continue;
    if (hasRef && refMs - ms > OUTREACH_VISITOR_ATTRIBUTION_WINDOW_MS) {
      continue;
    }
    normalized[visitorId] = {
      ms: ms,
      source: source,
      campaign: campaign,
      content: content,
    };
  }
  return normalized;
}

/**
 * Serializes active visitor touchpoints into a compact tuple map pruned to 7 days
 * and capped in byte size to stay well below Apps Script's 9 KB ScriptProperties limit.
 */
function serializeOutreachVisitorTouchpoints_(touchpoints, refMs) {
  const pruned = normalizeOutreachVisitorTouchpoints_(touchpoints, refMs);
  const entries = Object.keys(pruned)
    .map((visitorId) => ({
      visitorId: visitorId,
      ms: pruned[visitorId].ms,
      tuple: [
        pruned[visitorId].ms,
        pruned[visitorId].source,
        pruned[visitorId].campaign,
        pruned[visitorId].content,
      ],
    }))
    .sort((a, b) => b.ms - a.ms);

  const compact = {};
  let approxBytes = 2; // '{}'
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    const encodedPair = JSON.stringify(item.visitorId) + ':' + JSON.stringify(item.tuple);
    const addedBytes = encodedPair.length + (approxBytes > 2 ? 1 : 0);
    if (approxBytes + addedBytes > OUTREACH_VISITOR_TOUCHPOINTS_MAX_BYTES) {
      break;
    }
    compact[item.visitorId] = item.tuple;
    approxBytes += addedBytes;
  }
  return compact;
}

/**
 * Reads the persisted schema-versioned outreach rollup watermark object from Script Properties.
 * Returns null when unset, malformed, or schemaVersion mismatches.
 */
function readOutreachWatermarkMeta_() {
  const props = getScriptPropertiesSafe_();
  if (!props || typeof props.getProperty !== 'function') {
    return null;
  }
  try {
    const raw = props.getProperty(OUTREACH_ROLLUP_WATERMARK_META_PROP_KEY);
    if (!raw || String(raw).trim() === '') {
      return null;
    }
    const parsed = JSON.parse(String(raw));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    if (parsed.schemaVersion !== OUTREACH_ROLLUP_WATERMARK_SCHEMA_VERSION) {
      return null;
    }
    const lastProcessedRow = parseInt(String(parsed.lastProcessedRow), 10);
    if (!Number.isFinite(lastProcessedRow) || lastProcessedRow < 1) {
      return null;
    }
    return {
      lastProcessedRow: lastProcessedRow,
      boundaryTimestamp: normalizeBenchmarkBoundaryCell_(parsed.boundaryTimestamp),
      boundaryEventName: normalizeBenchmarkBoundaryCell_(parsed.boundaryEventName).toLowerCase(),
      schemaVersion: OUTREACH_ROLLUP_WATERMARK_SCHEMA_VERSION,
      updatedAt: parsed.updatedAt ? String(parsed.updatedAt) : '',
      visitorTouchpoints: normalizeOutreachVisitorTouchpoints_(parsed.vt),
    };
  } catch (_) {
    return null;
  }
}

/**
 * Persists both the schema-versioned outreach watermark metadata object (with boundary row
 * fingerprint and compact pruned 7-day visitor touchpoints) and the numeric row watermark key
 * (used by Events TTL retention compaction).
 */
function writeOutreachWatermark_(rowIndex, fingerprint, updatedAt, visitorTouchpoints, refMs) {
  const normalizedRow = Math.max(1, Math.floor(Number(rowIndex) || 1));
  const fp = fingerprint && typeof fingerprint === 'object' ? fingerprint : {};
  const compactTouchpoints = serializeOutreachVisitorTouchpoints_(visitorTouchpoints, refMs);
  const payload = {
    lastProcessedRow: normalizedRow,
    boundaryTimestamp: normalizedRow >= 2 ? normalizeBenchmarkBoundaryCell_(fp.timestamp) : '',
    boundaryEventName:
      normalizedRow >= 2 ? normalizeBenchmarkBoundaryCell_(fp.eventName).toLowerCase() : '',
    schemaVersion: OUTREACH_ROLLUP_WATERMARK_SCHEMA_VERSION,
    updatedAt: updatedAt ? String(updatedAt) : '',
    vt: compactTouchpoints,
  };
  const props = getScriptPropertiesSafe_();
  if (props && typeof props.setProperty === 'function') {
    try {
      props.setProperty(OUTREACH_ROLLUP_WATERMARK_META_PROP_KEY, JSON.stringify(payload));
    } catch (err) {
      console.warn(
        'Failed to persist Outreach watermark metadata ' +
          OUTREACH_ROLLUP_WATERMARK_META_PROP_KEY +
          ':',
        err
      );
    }
  }
  return writeEventsWatermark_(OUTREACH_ROLLUP_EVENTS_WATERMARK_PROP_KEY, normalizedRow);
}

/**
 * Clears both the numeric outreach Events watermark and its boundary-fingerprint metadata
 * so the next outreach rollup performs a full scan after in-place Events row deletion.
 */
function clearOutreachEventsWatermark_() {
  const props = getScriptPropertiesSafe_();
  if (!props) return false;
  const keys = [OUTREACH_ROLLUP_EVENTS_WATERMARK_PROP_KEY, OUTREACH_ROLLUP_WATERMARK_META_PROP_KEY];
  let cleared = false;
  for (let i = 0; i < keys.length; i++) {
    try {
      if (typeof props.deleteProperty === 'function') {
        props.deleteProperty(keys[i]);
        cleared = true;
      } else if (typeof props.setProperty === 'function') {
        props.setProperty(keys[i], '');
        cleared = true;
      }
    } catch (err) {
      console.warn('Failed to clear Outreach watermark property ' + keys[i] + ':', err);
    }
  }
  return cleared;
}

/**
 * Updates the persisted Outreach watermark metadata after Events TTL pruning
 * shifts row indices downward.
 */
function shiftOutreachWatermarkAfterPrune_(eventsSheet, spreadsheetId, newWatermarkRow, headerMap) {
  const normalizedRow = Math.max(1, Math.floor(Number(newWatermarkRow) || 1));
  let fp = { timestamp: '', eventName: '' };
  if (normalizedRow >= 2 && eventsSheet) {
    const tsCol = headerMap && headerMap['timestamp'] !== undefined ? headerMap['timestamp'] : 0;
    const eventCol =
      headerMap && headerMap['event name'] !== undefined
        ? headerMap['event name']
        : headerMap && headerMap['event'] !== undefined
          ? headerMap['event']
          : headerMap && headerMap['event_name'] !== undefined
            ? headerMap['event_name']
            : headerMap && headerMap['eventname'] !== undefined
              ? headerMap['eventname']
              : 1;
    fp = readEventsBoundaryFingerprint_(eventsSheet, spreadsheetId, normalizedRow, tsCol, eventCol);
  }
  const existingMeta = readOutreachWatermarkMeta_();
  const preservedTouchpoints =
    existingMeta && existingMeta.visitorTouchpoints ? existingMeta.visitorTouchpoints : {};
  return writeOutreachWatermark_(normalizedRow, fp, new Date().toISOString(), preservedTouchpoints);
}

/**
 * Parses a spreadsheet timestamp cell into epoch milliseconds only when it carries
 * sub-day time precision (ignoring bare YYYY-MM-DD date strings).
 */
function parsePreciseTimestampMs_(val, sheetTz) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.getTime();
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 0) return NaN;
    if (val >= 1e11) return val;
    const serialIso = toIsoTimestampCellString_(val, sheetTz);
    const serialMs = serialIso ? Date.parse(serialIso) : NaN;
    return Number.isFinite(serialMs) ? serialMs : NaN;
  }
  const str = String(val || '').trim();
  if (!str || ISO_UTC_DATE_RE.test(str)) {
    return NaN;
  }
  const iso = toIsoTimestampCellString_(str, sheetTz);
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : NaN;
}

/**
 * Reads partner Sent Timestamp values from Outreach - English, Outreach - Spanish,
 * and Outreach - Portuguese when those tabs exist in the workbook. Gracefully returns {} when absent.
 */
function readOutreachSentTimestampsByPartner_(spreadsheet, sheetTz) {
  const sentByPartner = {};
  const bouncedByPartner = {};
  const nonBouncedSendByPartner = {};
  if (!spreadsheet || typeof spreadsheet.getSheetByName !== 'function') {
    Object.defineProperty(sentByPartner, '__bouncedPartners', {
      value: {},
      enumerable: false,
      configurable: true,
    });
    return sentByPartner;
  }

  for (let t = 0; t < OUTREACH_PROSPECT_TAB_NAMES.length; t++) {
    const tab = spreadsheet.getSheetByName(OUTREACH_PROSPECT_TAB_NAMES[t]);
    if (!tab || typeof tab.getLastRow !== 'function') continue;
    const lastRow = tab.getLastRow();
    if (lastRow <= 1) continue;
    const lastCol = typeof tab.getLastColumn === 'function' ? tab.getLastColumn() : 0;
    if (lastCol <= 0) continue;

    const headerRow = tab.getRange(1, 1, 1, lastCol).getValues()[0] || [];
    const headers = buildHeaderIndexMap_(headerRow);
    const partnerIdx =
      headers['company / entity'] !== undefined
        ? headers['company / entity']
        : headers['company'] !== undefined
          ? headers['company']
          : headers['entity'] !== undefined
            ? headers['entity']
            : headers['partner'] !== undefined
              ? headers['partner']
              : headers['utm source'] !== undefined
                ? headers['utm source']
                : headers['utm_source'] !== undefined
                  ? headers['utm_source']
                  : -1;
    const sentIdx =
      headers['sent timestamp'] !== undefined
        ? headers['sent timestamp']
        : headers['sent_timestamp'] !== undefined
          ? headers['sent_timestamp']
          : -1;
    const statusIdx = headers['status'] !== undefined ? headers['status'] : -1;
    if (partnerIdx < 0 || partnerIdx >= lastCol) {
      continue;
    }
    const hasSentCol = sentIdx >= 0 && sentIdx < lastCol;
    const hasStatusCol = statusIdx >= 0 && statusIdx < lastCol;
    if (!hasSentCol && !hasStatusCol) {
      continue;
    }

    const numRows = lastRow - 1;
    const partnerCol = tab.getRange(2, partnerIdx + 1, numRows, 1).getValues();
    const sentCol = hasSentCol ? tab.getRange(2, sentIdx + 1, numRows, 1).getValues() : null;
    const statusCol = hasStatusCol ? tab.getRange(2, statusIdx + 1, numRows, 1).getValues() : null;
    for (let r = 0; r < numRows; r++) {
      const slug = normalizeOutreachSlug_(partnerCol[r] ? partnerCol[r][0] : '');
      if (!slug) continue;
      const status = statusCol
        ? String(statusCol[r] ? statusCol[r][0] : '')
            .trim()
            .toUpperCase()
        : '';
      const sentMs = sentCol
        ? parsePreciseTimestampMs_(sentCol[r] ? sentCol[r][0] : '', sheetTz)
        : NaN;
      if (status === 'BOUNCED') {
        bouncedByPartner[slug] = true;
      } else if (
        Number.isFinite(sentMs) ||
        status === 'SENT' ||
        status === 'REPLIED' ||
        status.indexOf('SENT') !== -1
      ) {
        nonBouncedSendByPartner[slug] = true;
      }
      if (!Number.isFinite(sentMs)) continue;
      if (!Object.prototype.hasOwnProperty.call(sentByPartner, slug)) {
        sentByPartner[slug] = [];
      }
      sentByPartner[slug].push(sentMs);
    }
  }

  const bouncedOnlyPartners = {};
  const bouncedSlugs = Object.keys(bouncedByPartner);
  for (let i = 0; i < bouncedSlugs.length; i++) {
    const slug = bouncedSlugs[i];
    if (!nonBouncedSendByPartner[slug]) {
      bouncedOnlyPartners[slug] = true;
    }
  }
  Object.defineProperty(sentByPartner, '__bouncedPartners', {
    value: bouncedOnlyPartners,
    enumerable: false,
    configurable: true,
  });

  return sentByPartner;
}

/**
 * Classifies Outreach_Referrals and Events rows belonging to automated email security scanners:
 *  1. outreach_email/email hits for partners whose email lead is BOUNCED with no non-bounced send
 *  2. outreach_email/email hits arriving within 300 seconds (5 minutes) after a partner's Sent Timestamp
 *  3. outreach_email/email hits where 2+ distinct utm_content links for the same utm_source
 *     fire within a 10-second burst window.
 */
function markOutreachScannerRows_(entries, sentTimestampsByPartner) {
  const filtered = new Array(entries.length).fill(false);
  const emailIndicesBySource = {};
  const bouncedPartners =
    sentTimestampsByPartner &&
    sentTimestampsByPartner.__bouncedPartners &&
    typeof sentTimestampsByPartner.__bouncedPartners === 'object'
      ? sentTimestampsByPartner.__bouncedPartners
      : null;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.medium !== 'outreach_email' && entry.medium !== 'email') {
      continue;
    }

    if (
      bouncedPartners &&
      Object.prototype.hasOwnProperty.call(bouncedPartners, entry.source) &&
      bouncedPartners[entry.source]
    ) {
      filtered[i] = true;
      continue;
    }

    if (!Number.isFinite(entry.eventMs)) {
      continue;
    }

    const sentTimes =
      sentTimestampsByPartner &&
      Object.prototype.hasOwnProperty.call(sentTimestampsByPartner, entry.source)
        ? sentTimestampsByPartner[entry.source]
        : null;
    if (Array.isArray(sentTimes)) {
      for (let s = 0; s < sentTimes.length; s++) {
        const deltaMs = entry.eventMs - sentTimes[s];
        if (deltaMs >= 0 && deltaMs <= OUTREACH_SCANNER_POST_SEND_WINDOW_MS) {
          filtered[i] = true;
          break;
        }
      }
    }

    if (!Object.prototype.hasOwnProperty.call(emailIndicesBySource, entry.source)) {
      emailIndicesBySource[entry.source] = [];
    }
    emailIndicesBySource[entry.source].push(i);
  }

  const sources = Object.keys(emailIndicesBySource);
  for (let s = 0; s < sources.length; s++) {
    const idxs = emailIndicesBySource[sources[s]];
    if (idxs.length < 2) continue;
    idxs.sort((a, b) => entries[a].eventMs - entries[b].eventMs);
    for (let i = 0; i < idxs.length; i++) {
      const aIdx = idxs[i];
      const a = entries[aIdx];
      for (let j = i + 1; j < idxs.length; j++) {
        const bIdx = idxs[j];
        const b = entries[bIdx];
        if (b.eventMs - a.eventMs > OUTREACH_SCANNER_BURST_WINDOW_MS) {
          break;
        }
        if (a.content !== b.content) {
          filtered[aIdx] = true;
          filtered[bIdx] = true;
        }
      }
    }
  }

  return filtered;
}

/**
 * Aggregates Outreach_Referrals cookieless landings and consented Events
 * (page_view, game_start, press_kit_download) where UTM Medium is a supported outreach medium.
 * Supports incremental Events watermark reads using Outreach_Attribution_Rollup as baseline
 * and cooperative execution time-budget checks via options.timer.
 * Keeps cookieless_landings strictly separate from consented_visits and filters email
 * security scanner bursts into filtered_bot_landings without deleting raw rows.
 */
function computeOutreachAttributionRollup(doc, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const timer = opts.timer || null;
  const forceFullScan = Boolean(opts.forceFullScan);
  const spreadsheet = doc || getActiveSpreadsheetAndPersistId_();
  const sheetTz = getSpreadsheetTimeZoneSafe_(spreadsheet);
  const generatedAt = new Date().toISOString();
  const partnerMap = {};
  const segmentMap = {};
  const activeCampaignSet = {};
  let latestOverall = '';
  let partial = false;
  let referralsComplete = true;

  const maxTimestamp = (a, b) => {
    if (!a) return b || '';
    if (!b) return a;
    return b > a ? b : a;
  };

  const ensurePartner = (slug) => {
    if (!partnerMap[slug]) {
      partnerMap[slug] = {
        utm_source: slug,
        cookieless_landings: 0,
        filtered_bot_landings: 0,
        filtered_events_bot_landings: 0,
        consented_visits: 0,
        game_starts: 0,
        press_kit_downloads: 0,
        last_referral_at: '',
        campaigns: {},
        contents: {},
      };
    }
    return partnerMap[slug];
  };

  const ensureSegment = (slug, campaign, content) => {
    const key = [slug, campaign, content].join('|');
    if (!segmentMap[key]) {
      segmentMap[key] = {
        utm_source: slug,
        utm_campaign: campaign,
        utm_content: content,
        cookieless_landings: 0,
        filtered_bot_landings: 0,
        filtered_events_bot_landings: 0,
        consented_visits: 0,
        game_starts: 0,
        press_kit_downloads: 0,
        last_referral_at: '',
      };
    }
    return segmentMap[key];
  };

  const spreadsheetId = resolveSpreadsheetIdForSheetsApi_(spreadsheet);
  let cachedSentTimestampsByPartner = null;
  const getSentTimestampsByPartner = () => {
    if (cachedSentTimestampsByPartner === null) {
      cachedSentTimestampsByPartner = readOutreachSentTimestampsByPartner_(spreadsheet, sheetTz);
    }
    return cachedSentTimestampsByPartner;
  };
  const eventsSheet = spreadsheet ? spreadsheet.getSheetByName('Events') : null;
  const eventsLastRow = eventsSheet ? eventsSheet.getLastRow() : 0;
  const summarySheet = spreadsheet ? spreadsheet.getSheetByName(OUTREACH_ROLLUP_SHEET_NAME) : null;
  const summaryLastRow =
    summarySheet && typeof summarySheet.getLastRow === 'function' ? summarySheet.getLastRow() : 0;
  const baseWatermark = forceFullScan
    ? null
    : readEventsWatermark_(OUTREACH_ROLLUP_EVENTS_WATERMARK_PROP_KEY);
  const watermarkMeta = forceFullScan ? null : readOutreachWatermarkMeta_();
  let useIncremental = Boolean(
    !forceFullScan &&
    baseWatermark !== null &&
    watermarkMeta !== null &&
    watermarkMeta.lastProcessedRow === baseWatermark &&
    baseWatermark <= Math.max(1, eventsLastRow) &&
    summaryLastRow > 1
  );

  let cachedEvHeaderRow = null;
  let cachedEvHeaders = null;
  let cachedTsIdx = 0;
  let cachedEventNameIdx = 1;
  const resolveEvHeaders = () => {
    if (cachedEvHeaders !== null) return cachedEvHeaders;
    cachedEvHeaderRow = eventsSheet ? readEventsHeaderRow_(eventsSheet, spreadsheetId) : [];
    cachedEvHeaders = buildHeaderIndexMap_(cachedEvHeaderRow);
    cachedTsIdx = cachedEvHeaders['timestamp'] !== undefined ? cachedEvHeaders['timestamp'] : 0;
    cachedEventNameIdx =
      cachedEvHeaders['event name'] !== undefined
        ? cachedEvHeaders['event name']
        : cachedEvHeaders['event'] !== undefined
          ? cachedEvHeaders['event']
          : 1;
    return cachedEvHeaders;
  };

  // Validate boundary-row fingerprint before trusting an incremental scan
  if (useIncremental && baseWatermark >= 2 && eventsSheet) {
    resolveEvHeaders();
    const liveBoundary = readEventsBoundaryFingerprint_(
      eventsSheet,
      spreadsheetId,
      baseWatermark,
      cachedTsIdx,
      cachedEventNameIdx,
      watermarkMeta.boundaryTimestamp
    );
    if (
      liveBoundary.timestamp !== watermarkMeta.boundaryTimestamp ||
      liveBoundary.eventName !== watermarkMeta.boundaryEventName
    ) {
      useIncremental = false;
    }
  }

  const eventsStartRow = useIncremental ? baseWatermark + 1 : 2;
  let lastProcessedRow = useIncremental ? baseWatermark : Math.max(1, eventsLastRow);
  let eventsRowsProcessed = 0;
  let boundaryFingerprint =
    useIncremental && watermarkMeta
      ? {
          timestamp: watermarkMeta.boundaryTimestamp,
          eventName: watermarkMeta.boundaryEventName,
        }
      : { timestamp: '', eventName: '' };

  if (useIncremental) {
    latestOverall = maxTimestamp(
      latestOverall,
      loadOutreachRollupBaseline_(
        summarySheet,
        sheetTz,
        ensurePartner,
        ensureSegment,
        activeCampaignSet,
        maxTimestamp
      )
    );
  }

  // 1. Aggregate cookieless Outreach_Referrals landings (read only required columns)
  const referralsSheet = spreadsheet
    ? spreadsheet.getSheetByName(OUTREACH_REFERRALS_SHEET_NAME)
    : null;
  const refLastRow = referralsSheet ? referralsSheet.getLastRow() : 0;
  if (referralsSheet && refLastRow > 1) {
    if (timer && timer.isExpired()) {
      partial = true;
      referralsComplete = false;
    } else {
      const refLastCol =
        typeof referralsSheet.getLastColumn === 'function'
          ? referralsSheet.getLastColumn()
          : OUTREACH_REFERRALS_HEADERS.length;
      const refHeaderRow =
        refLastCol > 0 ? referralsSheet.getRange(1, 1, 1, refLastCol).getValues()[0] || [] : [];
      const refHeaders = buildHeaderIndexMap_(refHeaderRow);
      const dateIdx =
        refHeaders['utc date'] !== undefined
          ? refHeaders['utc date']
          : refHeaders['utc_date'] !== undefined
            ? refHeaders['utc_date']
            : 0;
      const sourceIdx =
        refHeaders['utm source'] !== undefined
          ? refHeaders['utm source']
          : refHeaders['utm_source'] !== undefined
            ? refHeaders['utm_source']
            : 1;
      const mediumIdx =
        refHeaders['utm medium'] !== undefined
          ? refHeaders['utm medium']
          : refHeaders['utm_medium'] !== undefined
            ? refHeaders['utm_medium']
            : 2;
      const campaignIdx =
        refHeaders['utm campaign'] !== undefined
          ? refHeaders['utm campaign']
          : refHeaders['utm_campaign'] !== undefined
            ? refHeaders['utm_campaign']
            : 3;
      const contentIdx =
        refHeaders['utm content'] !== undefined
          ? refHeaders['utm content']
          : refHeaders['utm_content'] !== undefined
            ? refHeaders['utm_content']
            : 4;
      const landingsIdx = refHeaders['landings'] !== undefined ? refHeaders['landings'] : 7;
      const updatedIdx =
        refHeaders['last updated'] !== undefined
          ? refHeaders['last updated']
          : refHeaders['last_updated'] !== undefined
            ? refHeaders['last_updated']
            : 8;
      const firstSeenIdx =
        refHeaders['first seen'] !== undefined
          ? refHeaders['first seen']
          : refHeaders['first_seen'] !== undefined
            ? refHeaders['first_seen']
            : -1;

      const refNumRows = refLastRow - 1;
      const requiredRefCols = [
        dateIdx,
        sourceIdx,
        mediumIdx,
        campaignIdx,
        contentIdx,
        landingsIdx,
        updatedIdx,
        firstSeenIdx,
      ];
      const refColsByIdx = {};
      for (let c = 0; c < requiredRefCols.length; c++) {
        const colIdx = requiredRefCols[c];
        if (colIdx < 0 || Object.prototype.hasOwnProperty.call(refColsByIdx, colIdx)) continue;
        if (colIdx < refLastCol) {
          const rawCol = referralsSheet.getRange(1, colIdx + 1, refLastRow, 1).getValues();
          const flatCol = new Array(Math.max(0, rawCol.length - 1));
          for (let r = 1; r < rawCol.length; r++) {
            flatCol[r - 1] = rawCol[r] ? rawCol[r][0] : '';
          }
          refColsByIdx[colIdx] = flatCol;
        } else {
          refColsByIdx[colIdx] = [];
        }
      }

      const dateCol = refColsByIdx[dateIdx] || [];
      const sourceCol = refColsByIdx[sourceIdx] || [];
      const mediumCol = refColsByIdx[mediumIdx] || [];
      const campaignCol = refColsByIdx[campaignIdx] || [];
      const contentCol = refColsByIdx[contentIdx] || [];
      const landingsCol = refColsByIdx[landingsIdx] || [];
      const updatedCol = refColsByIdx[updatedIdx] || [];
      const firstSeenCol = firstSeenIdx >= 0 ? refColsByIdx[firstSeenIdx] || [] : [];

      const referralEntries = [];
      for (let i = 0; i < refNumRows; i++) {
        if (timer && timer.isExpired()) {
          partial = true;
          referralsComplete = false;
          break;
        }
        const medium = String(mediumCol[i] || '')
          .trim()
          .toLowerCase();
        const campaign = normalizeOutreachSlug_(campaignCol[i]);
        if (medium && !isSupportedOutreachAttribution_(medium, campaign)) continue;

        const source = normalizeOutreachSlug_(sourceCol[i]);
        if (!source) continue;

        const content = normalizeOutreachSlug_(contentCol[i]);
        const landings = parseInt(landingsCol[i], 10) || 0;
        if (landings <= 0) continue;

        const updatedIso = toIsoTimestampCellString_(updatedCol[i], sheetTz);
        const firstSeenIso =
          firstSeenIdx >= 0 ? toIsoTimestampCellString_(firstSeenCol[i], sheetTz) : '';
        const ts = updatedIso || firstSeenIso || toIsoTimestampCellString_(dateCol[i], sheetTz);
        const updatedMs = parsePreciseTimestampMs_(updatedCol[i], sheetTz);
        const firstSeenMs =
          firstSeenIdx >= 0 ? parsePreciseTimestampMs_(firstSeenCol[i], sheetTz) : NaN;
        const eventMs =
          Number.isFinite(firstSeenMs) && Number.isFinite(updatedMs)
            ? Math.min(firstSeenMs, updatedMs)
            : Number.isFinite(firstSeenMs)
              ? firstSeenMs
              : updatedMs;

        referralEntries.push({
          source: source,
          medium: medium,
          campaign: campaign,
          content: content,
          landings: landings,
          ts: ts,
          eventMs: eventMs,
        });
      }

      if (referralEntries.length > 0) {
        const sentTimestampsByPartner = getSentTimestampsByPartner();
        const scannerFlags = markOutreachScannerRows_(referralEntries, sentTimestampsByPartner);

        for (let i = 0; i < referralEntries.length; i++) {
          const entry = referralEntries[i];
          const partner = ensurePartner(entry.source);
          const seg = ensureSegment(entry.source, entry.campaign, entry.content);

          if (scannerFlags[i]) {
            partner.filtered_bot_landings += entry.landings;
            seg.filtered_bot_landings += entry.landings;
            continue;
          }

          partner.cookieless_landings += entry.landings;
          partner.last_referral_at = maxTimestamp(partner.last_referral_at, entry.ts);
          if (entry.campaign) {
            partner.campaigns[entry.campaign] = true;
            activeCampaignSet[entry.campaign] = true;
          }
          if (entry.content) partner.contents[entry.content] = true;

          seg.cookieless_landings += entry.landings;
          seg.last_referral_at = maxTimestamp(seg.last_referral_at, entry.ts);
          latestOverall = maxTimestamp(latestOverall, entry.ts);
        }
      }
    }
  }

  // 2. Aggregate consented Events rows (direct outreach UTMs + 7-day Visitor ID last-touch join)
  const visitorTouchpoints =
    useIncremental && watermarkMeta && watermarkMeta.visitorTouchpoints
      ? normalizeOutreachVisitorTouchpoints_(watermarkMeta.visitorTouchpoints)
      : {};
  let latestEventMs = NaN;
  const existingTpKeys = Object.keys(visitorTouchpoints);
  for (let i = 0; i < existingTpKeys.length; i++) {
    const tpMs = visitorTouchpoints[existingTpKeys[i]].ms;
    if (Number.isFinite(tpMs) && (!Number.isFinite(latestEventMs) || tpMs > latestEventMs)) {
      latestEventMs = tpMs;
    }
  }

  if (!partial && eventsSheet && eventsLastRow >= eventsStartRow) {
    if (timer && timer.isExpired()) {
      partial = true;
      lastProcessedRow = eventsStartRow - 1;
      eventsRowsProcessed = 0;
    } else {
      const evHeaders = resolveEvHeaders();
      const tsIdx = cachedTsIdx;
      const eventNameIdx = cachedEventNameIdx;
      const sourceIdx =
        evHeaders['url source'] !== undefined
          ? evHeaders['url source']
          : evHeaders['source'] !== undefined
            ? evHeaders['source']
            : evHeaders['traffic source'] !== undefined
              ? evHeaders['traffic source']
              : -1;
      const mediumIdx =
        evHeaders['utm medium'] !== undefined
          ? evHeaders['utm medium']
          : evHeaders['utm_medium'] !== undefined
            ? evHeaders['utm_medium']
            : -1;
      const campaignIdx =
        evHeaders['utm campaign'] !== undefined
          ? evHeaders['utm campaign']
          : evHeaders['utm_campaign'] !== undefined
            ? evHeaders['utm_campaign']
            : -1;
      const contentIdx =
        evHeaders['utm content'] !== undefined
          ? evHeaders['utm content']
          : evHeaders['utm_content'] !== undefined
            ? evHeaders['utm_content']
            : -1;
      const visitorIdIdx =
        evHeaders['visitor id'] !== undefined
          ? evHeaders['visitor id']
          : evHeaders['visitor_id'] !== undefined
            ? evHeaders['visitor_id']
            : -1;

      if (mediumIdx >= 0 && sourceIdx >= 0) {
        const projected = readProjectedEventsColumns_(
          eventsSheet,
          spreadsheetId,
          eventsLastRow,
          [tsIdx, eventNameIdx, sourceIdx, mediumIdx, campaignIdx, contentIdx, visitorIdIdx],
          eventsStartRow
        );
        const cols = projected.columnsByIndex;
        const tsCol = cols[tsIdx] || [];
        const eventNameCol = cols[eventNameIdx] || [];
        const sourceCol = cols[sourceIdx] || [];
        const mediumCol = cols[mediumIdx] || [];
        const campaignCol = campaignIdx >= 0 ? cols[campaignIdx] || [] : null;
        const contentCol = contentIdx >= 0 ? cols[contentIdx] || [] : null;
        const visitorIdCol = visitorIdIdx >= 0 ? cols[visitorIdIdx] || [] : null;

        const directOutreachCandidates = [];
        const eventRowsToProcess = [];
        for (let i = 0; i < projected.rowCount; i++) {
          if (timer && timer.isExpired()) {
            partial = true;
            lastProcessedRow = eventsStartRow + i - 1;
            eventsRowsProcessed = i;
            break;
          }
          const medium = String(mediumCol[i] || '')
            .trim()
            .toLowerCase();
          const campaign = campaignCol ? normalizeOutreachSlug_(campaignCol[i]) : '';
          const source = normalizeOutreachSlug_(sourceCol[i]);
          const content = contentCol ? normalizeOutreachSlug_(contentCol[i]) : '';
          const eventName = String(eventNameCol[i] || '')
            .trim()
            .toLowerCase();
          const visitorId = visitorIdCol ? String(visitorIdCol[i] || '').trim() : '';
          const eventMs = parsePreciseTimestampMs_(tsCol[i], sheetTz);
          if (
            Number.isFinite(eventMs) &&
            (!Number.isFinite(latestEventMs) || eventMs > latestEventMs)
          ) {
            latestEventMs = eventMs;
          }

          const isDirectOutreach =
            isSupportedOutreachAttribution_(medium, campaign) && Boolean(source);
          if (isDirectOutreach) {
            const candidateIdx = directOutreachCandidates.length;
            directOutreachCandidates.push({
              source: source,
              medium: medium,
              campaign: campaign,
              content: content,
              eventMs: eventMs,
            });
            eventRowsToProcess.push({
              isDirectOutreach: true,
              candidateIdx: candidateIdx,
              rowIdx: i,
              source: source,
              campaign: campaign,
              content: content,
              eventName: eventName,
              visitorId: visitorId,
              eventMs: eventMs,
            });
          } else if (
            (eventName === 'game_start' ||
              eventName === 'press_kit_download' ||
              (eventName === 'page_view' && !source && !medium)) &&
            visitorId &&
            Number.isFinite(eventMs)
          ) {
            eventRowsToProcess.push({
              isDirectOutreach: false,
              candidateIdx: -1,
              rowIdx: i,
              source: source,
              campaign: campaign,
              content: content,
              eventName: eventName,
              visitorId: visitorId,
              eventMs: eventMs,
            });
          }
        }

        const eventScannerFlags =
          directOutreachCandidates.length > 0
            ? markOutreachScannerRows_(directOutreachCandidates, getSentTimestampsByPartner())
            : [];

        for (let idx = 0; idx < eventRowsToProcess.length; idx++) {
          const ev = eventRowsToProcess[idx];
          if (ev.isDirectOutreach) {
            if (eventScannerFlags[ev.candidateIdx]) {
              if (OUTREACH_CONVERSION_EVENTS[ev.eventName]) {
                const partner = ensurePartner(ev.source);
                partner.filtered_bot_landings += 1;
                partner.filtered_events_bot_landings += 1;
                const seg = ensureSegment(ev.source, ev.campaign, ev.content);
                seg.filtered_bot_landings += 1;
                seg.filtered_events_bot_landings += 1;
              }
              continue;
            }

            if (ev.visitorId && Number.isFinite(ev.eventMs)) {
              const existingTp = Object.prototype.hasOwnProperty.call(
                visitorTouchpoints,
                ev.visitorId
              )
                ? visitorTouchpoints[ev.visitorId]
                : null;
              if (!existingTp || ev.eventMs >= existingTp.ms) {
                visitorTouchpoints[ev.visitorId] = {
                  ms: ev.eventMs,
                  source: ev.source,
                  campaign: ev.campaign,
                  content: ev.content,
                };
              }
            }

            const metricField = OUTREACH_CONVERSION_EVENTS[ev.eventName];
            if (!metricField) continue;

            const ts = toIsoTimestampCellString_(tsCol[ev.rowIdx], sheetTz);
            const partner = ensurePartner(ev.source);
            partner[metricField] += 1;
            partner.last_referral_at = maxTimestamp(partner.last_referral_at, ts);
            if (ev.campaign) {
              partner.campaigns[ev.campaign] = true;
              activeCampaignSet[ev.campaign] = true;
            }
            if (ev.content) partner.contents[ev.content] = true;

            const seg = ensureSegment(ev.source, ev.campaign, ev.content);
            seg[metricField] += 1;
            seg.last_referral_at = maxTimestamp(seg.last_referral_at, ts);
            latestOverall = maxTimestamp(latestOverall, ts);
          } else {
            if (!Object.prototype.hasOwnProperty.call(visitorTouchpoints, ev.visitorId)) {
              continue;
            }
            const tp = visitorTouchpoints[ev.visitorId];
            const deltaMs = ev.eventMs - tp.ms;
            if (deltaMs < 0 || deltaMs > OUTREACH_VISITOR_ATTRIBUTION_WINDOW_MS) {
              continue;
            }

            const metricField = OUTREACH_CONVERSION_EVENTS[ev.eventName];
            const ts = toIsoTimestampCellString_(tsCol[ev.rowIdx], sheetTz);
            const partner = ensurePartner(tp.source);
            partner[metricField] += 1;
            partner.last_referral_at = maxTimestamp(partner.last_referral_at, ts);
            if (tp.campaign) {
              partner.campaigns[tp.campaign] = true;
              activeCampaignSet[tp.campaign] = true;
            }
            if (tp.content) partner.contents[tp.content] = true;

            const seg = ensureSegment(tp.source, tp.campaign, tp.content);
            seg[metricField] += 1;
            seg.last_referral_at = maxTimestamp(seg.last_referral_at, ts);
            latestOverall = maxTimestamp(latestOverall, ts);
          }
        }

        if (!partial) {
          lastProcessedRow = eventsLastRow;
          eventsRowsProcessed = eventsLastRow - eventsStartRow + 1;
        }
        if (lastProcessedRow >= eventsStartRow) {
          const boundaryOffset = lastProcessedRow - eventsStartRow;
          if (boundaryOffset >= 0 && boundaryOffset < projected.rowCount) {
            boundaryFingerprint = {
              timestamp: normalizeBenchmarkBoundaryCell_(tsCol[boundaryOffset]),
              eventName: normalizeBenchmarkBoundaryCell_(
                eventNameCol[boundaryOffset]
              ).toLowerCase(),
            };
          }
        }
      } else {
        lastProcessedRow = eventsLastRow;
        eventsRowsProcessed = eventsLastRow - eventsStartRow + 1;
        if (lastProcessedRow >= 2) {
          boundaryFingerprint = readEventsBoundaryFingerprint_(
            eventsSheet,
            spreadsheetId,
            lastProcessedRow,
            tsIdx,
            eventNameIdx
          );
        }
      }
    }
  }

  const byPartner = {};
  const partners = [];
  const totals = {
    cookieless_landings: 0,
    filtered_bot_landings: 0,
    filtered_events_bot_landings: 0,
    consented_visits: 0,
    game_starts: 0,
    press_kit_downloads: 0,
    active_partners: 0,
    active_campaigns: Object.keys(activeCampaignSet).length,
    last_referral_at: latestOverall,
  };

  const partnerKeys = Object.keys(partnerMap).sort();
  for (let i = 0; i < partnerKeys.length; i++) {
    const p = partnerMap[partnerKeys[i]];
    const normalizedPartner = {
      utm_source: p.utm_source,
      cookieless_landings: p.cookieless_landings,
      filtered_bot_landings: p.filtered_bot_landings,
      filtered_events_bot_landings: p.filtered_events_bot_landings,
      consented_visits: p.consented_visits,
      game_starts: p.game_starts,
      press_kit_downloads: p.press_kit_downloads,
      last_referral_at: p.last_referral_at,
      campaigns: Object.keys(p.campaigns).sort(),
      contents: Object.keys(p.contents).sort(),
    };
    byPartner[p.utm_source] = normalizedPartner;
    partners.push(normalizedPartner);
    totals.cookieless_landings += p.cookieless_landings;
    totals.filtered_bot_landings += p.filtered_bot_landings;
    totals.filtered_events_bot_landings += p.filtered_events_bot_landings;
    totals.consented_visits += p.consented_visits;
    totals.game_starts += p.game_starts;
    totals.press_kit_downloads += p.press_kit_downloads;
    if (
      p.cookieless_landings > 0 ||
      p.consented_visits > 0 ||
      p.game_starts > 0 ||
      p.press_kit_downloads > 0
    ) {
      totals.active_partners += 1;
    }
  }

  const bySegment = Object.keys(segmentMap)
    .sort()
    .map((k) => segmentMap[k]);

  const visitorTouchpointsRefMs = Number.isFinite(latestEventMs) ? latestEventMs : Date.now();
  const prunedVisitorTouchpoints = normalizeOutreachVisitorTouchpoints_(
    visitorTouchpoints,
    visitorTouchpointsRefMs
  );

  return {
    generatedAt: generatedAt,
    totals: totals,
    byPartner: byPartner,
    partners: partners,
    bySegment: bySegment,
    partial: partial,
    incremental: useIncremental,
    referralsComplete: referralsComplete,
    baseWatermark: baseWatermark,
    lastProcessedRow: lastProcessedRow,
    boundaryFingerprint: boundaryFingerprint,
    eventsStartRow: eventsStartRow,
    eventsRowsProcessed: eventsRowsProcessed,
    visitorTouchpoints: prunedVisitorTouchpoints,
    visitorTouchpointsRefMs: visitorTouchpointsRefMs,
  };
}

/**
 * Admin endpoint handler returning the outreach attribution rollup (with ScriptCache).
 * Pass { forceRefresh: true } to bypass the cache and recompute fresh totals.
 */
function handleGetOutreachAttribution(payload) {
  const forceRefresh = Boolean(payload && payload.forceRefresh);
  let rollup = null;
  if (!forceRefresh) {
    const cached = safeCacheGetJson_(OUTREACH_ATTRIBUTION_CACHE_KEY);
    if (isValidOutreachAttributionRollup_(cached)) {
      rollup = cached;
    }
  }
  if (!rollup) {
    rollup = computeOutreachAttributionRollup(getActiveSpreadsheetAndPersistId_());
    safeCachePutJson_(
      OUTREACH_ATTRIBUTION_CACHE_KEY,
      rollup,
      OUTREACH_ATTRIBUTION_CACHE_TTL_SECONDS
    );
  }
  return jsonResponse_({
    status: 'success',
    generatedAt: rollup.generatedAt,
    totals: rollup.totals,
    byPartner: rollup.byPartner,
    partners: rollup.partners,
    bySegment: rollup.bySegment,
  });
}

const OUTREACH_SYNC_MAX_RETRIES = 4;
const OUTREACH_SYNC_INITIAL_BACKOFF_MS = 2000;
const OUTREACH_SYNC_MAX_BACKOFF_MS = 20000;
const OUTREACH_SYNC_MAX_TOTAL_BACKOFF_MS = 45000;
const OUTREACH_SYNC_MAX_ELAPSED_MS = 90000;

/**
 * Normalizes a UTC date cell value into YYYY-MM-DD when possible.
 * Formats SpreadsheetApp Date objects in sheetTz so positive-UTC-offset sheets
 * never shift local-midnight dates backward by one day.
 */
function normalizeOutreachReferralDateCell_(val, sheetTz) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    const tz = String(sheetTz || getSpreadsheetTimeZoneSafe_() || 'UTC').trim() || 'UTC';
    if (typeof Intl !== 'undefined') {
      const formatter = getSerialDateTzFormatter_(tz);
      if (formatter) {
        const parts = formatter.formatToParts(val);
        let year = '';
        let month = '';
        let day = '';
        for (let i = 0; i < parts.length; i++) {
          if (parts[i].type === 'year') year = parts[i].value;
          else if (parts[i].type === 'month') month = parts[i].value;
          else if (parts[i].type === 'day') day = parts[i].value;
        }
        if (year && month && day) {
          const formatted = year + '-' + month + '-' + day;
          if (ISO_UTC_DATE_RE.test(formatted)) {
            return formatted;
          }
        }
      }
    }
    if (
      typeof Utilities !== 'undefined' &&
      Utilities &&
      typeof Utilities.formatDate === 'function'
    ) {
      const utilFormatted = Utilities.formatDate(val, tz, 'yyyy-MM-dd');
      if (ISO_UTC_DATE_RE.test(utilFormatted)) {
        return utilFormatted;
      }
    }
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    const serialDate = new Date(Math.round((val - 25569) * 86400000));
    if (!isNaN(serialDate.getTime())) {
      return serialDate.toISOString().slice(0, 10);
    }
  }
  const raw = String(val || '').trim();
  if (ISO_UTC_DATE_RE.test(raw)) {
    return raw;
  }
  const iso = toIsoTimestampCellString_(val, sheetTz);
  if (iso && iso.length >= 10 && ISO_UTC_DATE_RE.test(iso.slice(0, 10))) {
    return iso.slice(0, 10);
  }
  return raw;
}

/**
 * Losslessly compacts duplicate daily rows in Outreach_Referrals while the caller holds
 * acquireSheetWriteLock_. Groups by (utcDate, utmSource, utmMedium, utmCampaign, utmContent,
 * locale, path), reconciles drifted UTC Date values against valid ISO First Seen prefixes,
 * sums numeric landings, retains the earliest First Seen timestamp (min) alongside the
 * maximum Last Updated ISO timestamp, migrates missing First Seen headers, and formats
 * UTC Date as plain text (@). Skips rewriting when no rows are removed, repaired, or migrated.
 */
function compactOutreachReferralsSheet_(doc, sheetTz, options) {
  const referralsSheet = doc ? doc.getSheetByName(OUTREACH_REFERRALS_SHEET_NAME) : null;
  if (!referralsSheet) {
    return { compacted: false, rowsBefore: 0, rowsAfter: 0, rowsRemoved: 0, datesRepaired: 0 };
  }
  const initialLastRow = referralsSheet.getLastRow();
  if (initialLastRow <= 1) {
    ensureOutreachReferralsHeaders_(referralsSheet, { lockHeld: true });
    return {
      compacted: false,
      rowsBefore: 0,
      rowsAfter: 0,
      rowsRemoved: 0,
      datesRepaired: 0,
    };
  }

  const opts = options && typeof options === 'object' ? options : {};
  return withSheetMaintenanceWriteFreeze_(
    OUTREACH_REFERRALS_SHEET_NAME,
    () => {
      const tz = sheetTz || getSpreadsheetTimeZoneSafe_(doc);
      const refData = referralsSheet.getDataRange().getValues();
      const rawHeaderRow =
        Array.isArray(refData[0]) && refData[0].length > 0
          ? refData[0].slice()
          : OUTREACH_REFERRALS_HEADERS.slice();
      const refHeaders = buildHeaderIndexMap_(rawHeaderRow);

      const dateIdx =
        refHeaders['utc date'] !== undefined
          ? refHeaders['utc date']
          : refHeaders['utc_date'] !== undefined
            ? refHeaders['utc_date']
            : 0;
      const sourceIdx =
        refHeaders['utm source'] !== undefined
          ? refHeaders['utm source']
          : refHeaders['utm_source'] !== undefined
            ? refHeaders['utm_source']
            : 1;
      const mediumIdx =
        refHeaders['utm medium'] !== undefined
          ? refHeaders['utm medium']
          : refHeaders['utm_medium'] !== undefined
            ? refHeaders['utm_medium']
            : 2;
      const campaignIdx =
        refHeaders['utm campaign'] !== undefined
          ? refHeaders['utm campaign']
          : refHeaders['utm_campaign'] !== undefined
            ? refHeaders['utm_campaign']
            : 3;
      const contentIdx =
        refHeaders['utm content'] !== undefined
          ? refHeaders['utm content']
          : refHeaders['utm_content'] !== undefined
            ? refHeaders['utm_content']
            : 4;
      const localeIdx = refHeaders['locale'] !== undefined ? refHeaders['locale'] : 5;
      const pathIdx = refHeaders['path'] !== undefined ? refHeaders['path'] : 6;
      const landingsIdx = refHeaders['landings'] !== undefined ? refHeaders['landings'] : 7;
      const updatedIdx =
        refHeaders['last updated'] !== undefined
          ? refHeaders['last updated']
          : refHeaders['last_updated'] !== undefined
            ? refHeaders['last_updated']
            : 8;
      const firstSeenIdx =
        refHeaders['first seen'] !== undefined
          ? refHeaders['first seen']
          : refHeaders['first_seen'] !== undefined
            ? refHeaders['first_seen']
            : -1;

      const needsFirstSeenHeader = firstSeenIdx < 0;
      const headerRow = needsFirstSeenHeader ? rawHeaderRow.concat(['First Seen']) : rawHeaderRow;
      const numCols = headerRow.length || OUTREACH_REFERRALS_HEADERS.length;

      const groupedByKey = {};
      const orderedEntries = [];
      const rowsBefore = Math.max(0, refData.length - 1);
      let datesRepaired = 0;

      for (let i = 1; i < refData.length; i++) {
        const row = refData[i] || [];
        const utmSource = normalizeOutreachSlug_(row[sourceIdx]);
        if (!utmSource) {
          orderedEntries.push({ rawRow: row });
          continue;
        }

        const rawDateCell = row[dateIdx];
        const rawDateIsNonString =
          (rawDateCell instanceof Date && !isNaN(rawDateCell.getTime())) ||
          (typeof rawDateCell === 'number' && Number.isFinite(rawDateCell) && rawDateCell > 0);
        let utcDate = normalizeOutreachReferralDateCell_(rawDateCell, tz);
        const utmMedium = String(row[mediumIdx] || '')
          .trim()
          .toLowerCase();
        const utmCampaign = normalizeOutreachSlug_(row[campaignIdx]);
        const utmContent = normalizeOutreachSlug_(row[contentIdx]);
        const locale = String(row[localeIdx] || '')
          .trim()
          .toLowerCase()
          .slice(0, 8);
        const routePath = normalizeOutreachPath_(row[pathIdx]);
        const landings = parseInt(row[landingsIdx], 10) || 0;
        const lastUpdated = toIsoTimestampCellString_(row[updatedIdx], tz);
        const rawFirstSeen =
          firstSeenIdx >= 0 ? toIsoTimestampCellString_(row[firstSeenIdx], tz) : '';
        const firstSeen =
          rawFirstSeen && lastUpdated
            ? rawFirstSeen < lastUpdated
              ? rawFirstSeen
              : lastUpdated
            : rawFirstSeen || lastUpdated;

        const firstSeenDatePrefix =
          firstSeen && firstSeen.length >= 10 && ISO_UTC_DATE_RE.test(firstSeen.slice(0, 10))
            ? firstSeen.slice(0, 10)
            : '';
        let dateChanged = false;
        if (firstSeenDatePrefix && utcDate !== firstSeenDatePrefix) {
          utcDate = firstSeenDatePrefix;
          dateChanged = true;
        }
        if (dateChanged || rawDateIsNonString) {
          datesRepaired += 1;
        }

        const key = [
          utcDate,
          utmSource,
          utmMedium,
          utmCampaign,
          utmContent,
          locale,
          routePath,
        ].join('\u0000');
        if (!Object.prototype.hasOwnProperty.call(groupedByKey, key)) {
          const entry = {
            fields: {
              utcDate: utcDate,
              utmSource: utmSource,
              utmMedium: utmMedium,
              utmCampaign: utmCampaign,
              utmContent: utmContent,
              locale: locale,
              routePath: routePath,
              landings: landings,
              lastUpdated: lastUpdated,
              firstSeen: firstSeen,
            },
          };
          groupedByKey[key] = entry;
          orderedEntries.push(entry);
        } else {
          const existing = groupedByKey[key].fields;
          existing.landings += landings;
          if (lastUpdated && (!existing.lastUpdated || lastUpdated > existing.lastUpdated)) {
            existing.lastUpdated = lastUpdated;
          }
          if (firstSeen && (!existing.firstSeen || firstSeen < existing.firstSeen)) {
            existing.firstSeen = firstSeen;
          }
        }
      }

      const rowsAfter = orderedEntries.length;
      const rowsRemoved = rowsBefore - rowsAfter;
      if (rowsRemoved <= 0 && datesRepaired <= 0 && !needsFirstSeenHeader) {
        return {
          compacted: false,
          rowsBefore: rowsBefore,
          rowsAfter: rowsBefore,
          rowsRemoved: 0,
          datesRepaired: 0,
        };
      }

      const compactedRows = orderedEntries.map((entry) => {
        if (entry.rawRow) {
          const padded = entry.rawRow.slice(0, numCols);
          while (padded.length < numCols) padded.push('');
          return sanitizeRow(padded);
        }
        return sanitizeRow(buildOutreachReferralRow_(headerRow, entry.fields));
      });

      if (compactedRows.length > 0) {
        const dateColRange = referralsSheet.getRange(2, dateIdx + 1, compactedRows.length, 1);
        if (dateColRange && typeof dateColRange.setNumberFormat === 'function') {
          dateColRange.setNumberFormat('@');
        }
        if (needsFirstSeenHeader) {
          referralsSheet
            .getRange(1, 1, 1 + compactedRows.length, numCols)
            .setValues([headerRow].concat(compactedRows));
          safeCachePutJson_(
            SHEET_HEADERS_CACHE_KEY_OUTREACH_REFERRALS,
            headerRow,
            SHEET_HEADERS_CACHE_TTL_SECONDS
          );
        } else {
          referralsSheet.getRange(2, 1, compactedRows.length, numCols).setValues(compactedRows);
        }
      } else if (needsFirstSeenHeader) {
        ensureOutreachReferralsHeaders_(referralsSheet, { lockHeld: true });
      }
      if (rowsRemoved > 0) {
        referralsSheet.deleteRows(2 + compactedRows.length, rowsRemoved);
      }

      return {
        compacted: true,
        rowsBefore: rowsBefore,
        rowsAfter: rowsAfter,
        rowsRemoved: rowsRemoved,
        datesRepaired: datesRepaired,
      };
    },
    {
      reason: 'compactOutreachReferralsSheet_',
      timer: opts.timer,
      drainMs: opts.drainMs,
      sleepFn: opts.sleepFn,
      flushLabel: 'Outreach_Referrals compaction',
    }
  );
}

/**
 * Computes a bounded jittered exponential backoff delay in milliseconds.
 */
function computeOutreachSyncBackoffMs_(attemptIndex, remainingBudgetMs) {
  if (remainingBudgetMs <= 0) return 0;
  const baseDelayMs = Math.min(
    OUTREACH_SYNC_INITIAL_BACKOFF_MS * Math.pow(2, attemptIndex),
    OUTREACH_SYNC_MAX_BACKOFF_MS
  );
  const jitterFactor = 0.5 + Math.random() * 0.5;
  const jitteredMs = Math.round(baseDelayMs * jitterFactor);
  return Math.max(1, Math.min(jitteredMs, OUTREACH_SYNC_MAX_BACKOFF_MS, remainingBudgetMs));
}

/**
 * Posts sync_outreach_attribution to gas_outreach with bounded jittered exponential backoff
 * on transient HTTP 429/5xx, fetch exceptions, and retryable lock contention responses.
 */
function postOutreachAttributionSyncWithRetry_(outreachWebhookUrl, outreachApiToken, rollup) {
  const syncStartedAtMs = Date.now();
  const requestPayload = JSON.stringify({
    action: 'sync_outreach_attribution',
    token: outreachApiToken,
    partners: rollup.byPartner,
    generatedAt: rollup.generatedAt,
  });

  let totalBackoffMs = 0;
  let lastResult = {
    synced: false,
    code: 'sync_failed',
    retryable: false,
    attempts: 0,
    error: 'Unknown sync failure',
  };

  for (let attempt = 0; attempt <= OUTREACH_SYNC_MAX_RETRIES; attempt++) {
    const attemptNumber = attempt + 1;
    let shouldRetry;

    try {
      const resp = UrlFetchApp.fetch(outreachWebhookUrl, {
        method: 'post',
        contentType: 'application/json',
        muteHttpExceptions: true,
        payload: requestPayload,
      });
      const statusCode = resp.getResponseCode();
      const rawBody = typeof resp.getContentText === 'function' ? resp.getContentText() : '';
      let parsedBody = null;
      let parseError = '';
      if (rawBody) {
        try {
          parsedBody = JSON.parse(rawBody);
        } catch (jsonErr) {
          parseError = String(jsonErr);
        }
      }

      const isHttpOk = statusCode >= 200 && statusCode < 300;
      const responseStatus =
        parsedBody && typeof parsedBody === 'object' && typeof parsedBody.status === 'string'
          ? parsedBody.status
          : '';
      const responseCode =
        parsedBody && typeof parsedBody === 'object' && typeof parsedBody.code === 'string'
          ? parsedBody.code.trim().toLowerCase()
          : '';
      const payloadRetryable = Boolean(
        parsedBody && typeof parsedBody === 'object' && parsedBody.retryable === true
      );
      const isPayloadOk = responseStatus === 'ok';

      if (isHttpOk && isPayloadOk) {
        return {
          synced: true,
          statusCode: statusCode,
          responseStatus: responseStatus,
          code: 'ok',
          retryable: false,
          attempts: attemptNumber,
        };
      }

      const isRetryableHttp = statusCode === 429 || (statusCode >= 500 && statusCode < 600);
      const isNonRetryableHttp = statusCode === 400 || statusCode === 401 || statusCode === 403;
      const isRetryablePayload =
        !isNonRetryableHttp &&
        (payloadRetryable ||
          responseCode === 'locked' ||
          responseCode === 'busy' ||
          responseCode === 'lock_timeout');
      const isRetryable = isRetryableHttp || isRetryablePayload;

      let effectiveCode = responseCode;
      if (!effectiveCode) {
        if (statusCode === 429 || (statusCode >= 400 && statusCode < 600)) {
          effectiveCode = 'http_' + statusCode;
        } else if (responseStatus) {
          effectiveCode = responseStatus;
        } else if (parseError) {
          effectiveCode = 'invalid_json';
        } else {
          effectiveCode = 'sync_failed';
        }
      }

      lastResult = {
        synced: false,
        statusCode: statusCode,
        code: effectiveCode,
        retryable: isRetryable,
        attempts: attemptNumber,
      };
      if (responseStatus) {
        lastResult.responseStatus = responseStatus;
      }
      if (parsedBody && typeof parsedBody === 'object' && parsedBody.message) {
        lastResult.error = String(parsedBody.message);
      } else if (parseError) {
        lastResult.error = 'Invalid JSON response: ' + parseError;
      } else if (!isHttpOk) {
        lastResult.error = 'HTTP ' + statusCode;
      } else if (responseStatus) {
        lastResult.error = 'Webhook returned status: ' + responseStatus;
      } else {
        lastResult.error = 'Missing or non-ok status in webhook response';
      }

      shouldRetry = isRetryable;
    } catch (fetchErr) {
      lastResult = {
        synced: false,
        code: 'fetch_error',
        retryable: true,
        attempts: attemptNumber,
        error: String(fetchErr),
      };
      shouldRetry = true;
    }

    if (!shouldRetry || attempt >= OUTREACH_SYNC_MAX_RETRIES) {
      break;
    }

    const remainingElapsedMs = OUTREACH_SYNC_MAX_ELAPSED_MS - (Date.now() - syncStartedAtMs);
    if (remainingElapsedMs <= 0) {
      break;
    }

    const remainingBudgetMs = OUTREACH_SYNC_MAX_TOTAL_BACKOFF_MS - totalBackoffMs;
    const delayMs = computeOutreachSyncBackoffMs_(attempt, remainingBudgetMs);
    if (delayMs <= 0 || delayMs >= remainingElapsedMs) {
      break;
    }
    totalBackoffMs += delayMs;
    if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.sleep === 'function') {
      Utilities.sleep(delayMs);
    }
    if (Date.now() - syncStartedAtMs >= OUTREACH_SYNC_MAX_ELAPSED_MS) {
      break;
    }
  }

  return lastResult;
}

/**
 * Scheduled rollup job: computes Outreach_Referrals + consented Events attribution,
 * losslessly compacts Outreach_Referrals and writes the Outreach_Attribution_Rollup summary tab,
 * and optionally syncs to gas_outreach with bounded retries when OUTREACH_WEBHOOK_URL and
 * OUTREACH_API_TOKEN are set in Script Properties.
 */
function runOutreachAttributionRollup() {
  const timer = createExecutionTimer_();
  const doc = getActiveSpreadsheetAndPersistId_();
  const rollup = computeOutreachAttributionRollup(doc, { timer: timer });

  const cannotCommitPartial =
    rollup.partial && (!rollup.referralsComplete || rollup.eventsRowsProcessed === 0);
  if (cannotCommitPartial || (!rollup.partial && timer.isExpired())) {
    return {
      generatedAt: rollup.generatedAt,
      totals: rollup.totals,
      segmentCount: rollup.bySegment.length,
      partnerCount: rollup.partners.length,
      partial: true,
      reason: 'time_budget_exceeded',
      elapsedMs: timer.elapsedMs(),
      watermark: rollup.baseWatermark,
      sync: {
        synced: false,
        reason: 'time_budget_exceeded',
        code: 'time_budget_exceeded',
        retryable: true,
        attempts: 0,
      },
    };
  }

  const lockHandle = acquireSheetWriteLock_(10000);
  if (!lockHandle.acquired) {
    console.warn(
      '[runOutreachAttributionRollup] Skipped due to lock_timeout (could not acquire sheet write lock within 10000ms).'
    );
    return {
      generatedAt: rollup.generatedAt,
      totals: rollup.totals,
      segmentCount: rollup.bySegment.length,
      partnerCount: rollup.partners.length,
      skipped: true,
      reason: 'lock_timeout',
      code: 'lock_timeout',
      retryable: true,
      sync: {
        synced: false,
        reason: 'lock_timeout',
        code: 'lock_timeout',
        retryable: true,
        attempts: 0,
      },
    };
  }
  let compactionResult = {
    compacted: false,
    rowsBefore: 0,
    rowsAfter: 0,
    rowsRemoved: 0,
    datesRepaired: 0,
  };
  let watermarkConflict = false;
  try {
    const currentWatermark = readEventsWatermark_(OUTREACH_ROLLUP_EVENTS_WATERMARK_PROP_KEY);
    if (currentWatermark !== rollup.baseWatermark) {
      watermarkConflict = true;
    } else {
      let referralsSheet = doc.getSheetByName(OUTREACH_REFERRALS_SHEET_NAME);
      if (!referralsSheet) {
        referralsSheet = doc.insertSheet(OUTREACH_REFERRALS_SHEET_NAME);
        ensureOutreachReferralsHeaders_(referralsSheet, { lockHeld: true });
      } else if (
        typeof referralsSheet.getLastColumn === 'function' &&
        referralsSheet.getLastColumn() === 0
      ) {
        ensureOutreachReferralsHeaders_(referralsSheet, { lockHeld: true });
      }

      if (!rollup.partial && !timer.isExpired()) {
        compactionResult = compactOutreachReferralsSheet_(doc, getSpreadsheetTimeZoneSafe_(doc), {
          timer: timer,
        });
      }

      const rows = rollup.bySegment
        .filter(
          (seg) =>
            seg.cookieless_landings > 0 ||
            seg.consented_visits > 0 ||
            seg.game_starts > 0 ||
            seg.press_kit_downloads > 0
        )
        .map((seg) => [
          seg.utm_source,
          seg.utm_campaign,
          seg.utm_content,
          seg.cookieless_landings,
          seg.filtered_bot_landings,
          seg.consented_visits,
          seg.game_starts,
          seg.press_kit_downloads,
          seg.last_referral_at,
          rollup.generatedAt,
          seg.filtered_events_bot_landings,
        ]);
      replaceSummarySheetTable_(
        doc,
        OUTREACH_ROLLUP_SHEET_NAME,
        OUTREACH_ROLLUP_HEADERS,
        rows,
        '#39ff14'
      );

      writeOutreachWatermark_(
        rollup.lastProcessedRow,
        rollup.boundaryFingerprint,
        rollup.generatedAt,
        rollup.visitorTouchpoints,
        rollup.visitorTouchpointsRefMs
      );
    }
  } finally {
    releaseSheetWriteLock_(lockHandle, 'Outreach attribution rollup');
  }

  if (watermarkConflict) {
    return {
      generatedAt: rollup.generatedAt,
      totals: rollup.totals,
      segmentCount: rollup.bySegment.length,
      partnerCount: rollup.partners.length,
      skipped: true,
      reason: 'watermark_changed',
      code: 'watermark_changed',
      retryable: true,
      sync: {
        synced: false,
        reason: 'watermark_changed',
        code: 'watermark_changed',
        retryable: true,
        attempts: 0,
      },
    };
  }

  safeCachePutJson_(OUTREACH_ATTRIBUTION_CACHE_KEY, rollup, OUTREACH_ATTRIBUTION_CACHE_TTL_SECONDS);

  if (rollup.partial || timer.isExpired()) {
    return {
      generatedAt: rollup.generatedAt,
      totals: rollup.totals,
      segmentCount: rollup.bySegment.length,
      partnerCount: rollup.partners.length,
      compaction: compactionResult,
      partial: true,
      reason: 'time_budget_exceeded',
      elapsedMs: timer.elapsedMs(),
      watermark: rollup.lastProcessedRow,
      sync: {
        synced: false,
        reason: 'time_budget_exceeded',
        code: 'time_budget_exceeded',
        retryable: true,
        attempts: 0,
      },
    };
  }

  let syncResult = {
    synced: false,
    reason: 'not_configured',
    code: 'not_configured',
    retryable: false,
    attempts: 0,
  };
  try {
    const props = PropertiesService.getScriptProperties();
    const outreachWebhookUrl = (props.getProperty('OUTREACH_WEBHOOK_URL') || '').trim();
    const outreachApiToken = (props.getProperty('OUTREACH_API_TOKEN') || '').trim();
    if (outreachWebhookUrl && outreachApiToken && typeof UrlFetchApp !== 'undefined') {
      syncResult = postOutreachAttributionSyncWithRetry_(
        outreachWebhookUrl,
        outreachApiToken,
        rollup
      );
    }
  } catch (syncErr) {
    syncResult = {
      synced: false,
      code: 'sync_error',
      retryable: false,
      attempts: 0,
      error: String(syncErr),
    };
  }

  return {
    generatedAt: rollup.generatedAt,
    totals: rollup.totals,
    segmentCount: rollup.bySegment.length,
    partnerCount: rollup.partners.length,
    compaction: compactionResult,
    sync: syncResult,
    partial: false,
    watermark: rollup.lastProcessedRow,
  };
}

/**
 * Installs a daily time-based trigger for runOutreachAttributionRollup() if not already present.
 */
function installOutreachRollupTrigger() {
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'runOutreachAttributionRollup') {
      return { installed: false, reason: 'already_exists' };
    }
  }
  ScriptApp.newTrigger('runOutreachAttributionRollup').timeBased().everyDays(1).atHour(3).create();
  return { installed: true };
}

/**
 * Installs a daily time-based trigger for pruneExpiredOpenChallenges() if not already present.
 */
function installOpenChallengePruneTrigger() {
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'pruneExpiredOpenChallenges') {
      return { installed: false, reason: 'already_exists' };
    }
  }
  ScriptApp.newTrigger('pruneExpiredOpenChallenges').timeBased().everyDays(1).atHour(4).create();
  return { installed: true };
}

/**
 * Installs a daily time-based trigger for pruneExpiredDailyLeaderboardEntries() if not already present.
 */
function installDailyLeaderboardPruneTrigger() {
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'pruneExpiredDailyLeaderboardEntries') {
      return { installed: false, reason: 'already_exists' };
    }
  }
  ScriptApp.newTrigger('pruneExpiredDailyLeaderboardEntries')
    .timeBased()
    .everyDays(1)
    .atHour(4)
    .create();
  return { installed: true };
}

/**
 * Validates that gameId is one of the 12 registered daily modes.
 */
function isValidBenchmarkGameId_(gameId) {
  return Boolean(
    gameId &&
    typeof gameId === 'string' &&
    Object.prototype.hasOwnProperty.call(OPEN_CHALLENGE_GAME_RULES, gameId)
  );
}

/**
 * Parses a truthy boolean flag from a Sheets cell (boolean, string, or numeric).
 */
function parseBenchmarkBool_(val) {
  if (val === true || val === 1) return true;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes';
  }
  return false;
}

/**
 * Normalizes a score histogram object or JSON string into { "<intScore>": positiveIntCount }.
 */
function normalizeBenchmarkHistogram_(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      obj = JSON.parse(trimmed);
    } catch (_) {
      return {};
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const clean = {};
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const scoreNum = Number(keys[i]);
    const countNum = Number(obj[keys[i]]);
    if (Number.isFinite(scoreNum) && scoreNum >= 0 && Number.isFinite(countNum) && countNum > 0) {
      const k = String(Math.round(scoreNum));
      clean[k] = (clean[k] || 0) + Math.round(countNum);
    }
  }
  return clean;
}

/**
 * Builds the CacheService key for a single daily puzzle benchmark.
 */
function getDailyBenchmarkCacheKey_(gameId, puzzleNum) {
  return DAILY_BENCHMARKS_CACHE_PREFIX + gameId + '_' + puzzleNum;
}

/**
 * Parses a per-slot picks JSON string or object from an Events row into
 * { "<slotKey>": ["Player A", ...] } with per-slot deduplication and bounds.
 */
function parseSlotPicksMap_(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch (_) {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const out = Object.create(null);
  const keys = Object.keys(obj);
  let slotCount = 0;
  for (let i = 0; i < keys.length && slotCount < 32; i++) {
    const slotKey = String(keys[i] || '').trim();
    if (!slotKey || slotKey.length > 24) continue;
    const val = obj[keys[i]];
    const picks = [];
    const seen = Object.create(null);
    const addName = (candidate) => {
      if (typeof candidate !== 'string') return;
      const clean = candidate.trim().slice(0, 120);
      if (!clean || seen[clean] || picks.length >= 60) return;
      seen[clean] = true;
      picks.push(clean);
    };
    if (typeof val === 'string') {
      addName(val);
    } else if (Array.isArray(val)) {
      for (let j = 0; j < val.length; j++) addName(val[j]);
    }
    if (picks.length > 0) {
      out[slotKey] = picks;
      slotCount++;
    }
  }
  return slotCount > 0 ? out : null;
}

/**
 * Normalizes and prunes aggregated per-slot pick counts to at most maxCandidates
 * top picked players per slot (sorted by count desc, then name asc).
 */
function normalizeStoredSlotPicks_(raw, maxCandidates) {
  let obj = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      obj = JSON.parse(trimmed);
    } catch (_) {
      return {};
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const cap =
    Number.isFinite(Number(maxCandidates)) && Number(maxCandidates) > 0
      ? Math.round(Number(maxCandidates))
      : DAILY_BENCHMARKS_SLOT_PICKS_MAX_CANDIDATES;
  const clean = {};
  const slotKeys = Object.keys(obj);
  for (let i = 0; i < slotKeys.length && i < 32; i++) {
    const slotKey = String(slotKeys[i] || '').trim();
    const slot = obj[slotKeys[i]];
    if (!slotKey || !slot || typeof slot !== 'object') continue;
    const total = Math.max(0, Math.round(Number(slot.total) || 0));
    if (total <= 0 || !slot.counts || typeof slot.counts !== 'object') continue;
    const entries = [];
    const names = Object.keys(slot.counts);
    for (let j = 0; j < names.length; j++) {
      const name = String(names[j] || '')
        .trim()
        .slice(0, 120);
      const count = Math.round(Number(slot.counts[names[j]]) || 0);
      if (name && count > 0) entries.push([name, count]);
    }
    if (entries.length === 0) continue;
    entries.sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    });
    const prunedCounts = {};
    const limit = Math.min(entries.length, cap);
    for (let j = 0; j < limit; j++) {
      prunedCounts[entries[j][0]] = entries[j][1];
    }
    clean[slotKey] = { total: total, counts: prunedCounts };
  }
  return clean;
}

/**
 * Converts pruned per-slot counts into bounded public pick rates (1..99%)
 * plus the top popular pick per slot.
 */
function buildLiveSlotPicksPayload_(storedSlotPicks, maxCandidates) {
  const normalized = normalizeStoredSlotPicks_(storedSlotPicks, maxCandidates);
  const slotKeys = Object.keys(normalized);
  if (slotKeys.length === 0) return null;
  const out = {};
  for (let i = 0; i < slotKeys.length; i++) {
    const slotKey = slotKeys[i];
    const slot = normalized[slotKey];
    const total = slot.total;
    const names = Object.keys(slot.counts);
    if (total <= 0 || names.length === 0) continue;
    const rates = {};
    let top = null;
    for (let j = 0; j < names.length; j++) {
      const name = names[j];
      const count = slot.counts[name];
      const pct = Math.max(1, Math.min(99, Math.round((count / total) * 100)));
      rates[name] = pct;
      if (!top) {
        top = { name: name, pct: pct };
      }
    }
    if (top) {
      out[slotKey] = {
        total: total,
        top: top,
        rates: rates,
      };
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Formats a pre-aggregated benchmark record into the public API response (zero PII).
 */
function buildDailyBenchmarkResponse_(gameId, puzzleNum, record) {
  const sampleCount =
    record && Number.isFinite(Number(record.sampleCount))
      ? Math.max(0, Math.round(Number(record.sampleCount)))
      : 0;
  if (!record || sampleCount < DAILY_BENCHMARKS_MIN_SAMPLE) {
    return {
      status: 'success',
      ready: false,
      gameId: gameId,
      puzzleNum: puzzleNum,
      sampleCount: sampleCount,
      minSample: DAILY_BENCHMARKS_MIN_SAMPLE,
    };
  }
  const winCount = Math.max(0, Math.round(Number(record.winCount) || 0));
  const partialCount = Math.max(0, Math.round(Number(record.partialCount) || 0));
  const lossCount = Math.max(0, Math.round(Number(record.lossCount) || 0));
  const scoreSum = Number(record.scoreSum) || 0;
  const rule = OPEN_CHALLENGE_GAME_RULES[gameId] || {};
  const maxScore =
    Number.isFinite(Number(record.maxScore)) && Number(record.maxScore) > 0
      ? Math.round(Number(record.maxScore))
      : rule.maxScore || 0;
  const solveTimeSum = Number(record.solveTimeSum) || 0;
  const solveTimeCount = Math.max(0, Math.round(Number(record.solveTimeCount) || 0));
  const winRate = Math.max(0, Math.min(100, Math.round((winCount / sampleCount) * 100)));
  const avgScore = Math.round((scoreSum / sampleCount) * 10) / 10;
  const avgSolveTimeSec = solveTimeCount > 0 ? Math.round(solveTimeSum / solveTimeCount) : null;

  const response = {
    status: 'success',
    ready: true,
    gameId: gameId,
    puzzleNum: puzzleNum,
    sampleCount: sampleCount,
    winCount: winCount,
    partialCount: partialCount,
    lossCount: lossCount,
    winRate: winRate,
    avgScore: avgScore,
    maxScore: maxScore,
    avgSolveTimeSec: avgSolveTimeSec,
    scoreHistogram: normalizeBenchmarkHistogram_(record.scoreHistogram),
    updatedAt: record.updatedAt ? String(record.updatedAt) : '',
  };

  if (
    Object.prototype.hasOwnProperty.call(DAILY_BENCHMARKS_SLOT_PICKS_MODES, gameId) &&
    record.slotPicks
  ) {
    const caps = [DAILY_BENCHMARKS_SLOT_PICKS_MAX_CANDIDATES, 15, 10, 5, 1];
    for (let c = 0; c < caps.length; c++) {
      const slotPicksPayload = buildLiveSlotPicksPayload_(record.slotPicks, caps[c]);
      if (!slotPicksPayload) break;
      response.slotPicks = slotPicksPayload;
      if (getUtf8ByteLength_(JSON.stringify(response)) < CACHE_MAX_BYTES) {
        break;
      }
      delete response.slotPicks;
    }
  }

  return response;
}

/**
 * Normalizes a single Events cell value (timestamp or event name) into a compact,
 * deterministic string for boundary-row watermark fingerprinting.
 */
function normalizeBenchmarkBoundaryCell_(val) {
  if (val === null || val === undefined) {
    return '';
  }
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isFinite(ms) ? val.toISOString() : '';
  }
  return String(val).trim();
}

/**
 * Reads the persisted schema-versioned benchmark rollup watermark object from Script Properties.
 * Returns null when unset, malformed, or schemaVersion mismatches.
 */
function readDailyBenchmarkWatermarkMeta_() {
  const props = getScriptPropertiesSafe_();
  if (!props || typeof props.getProperty !== 'function') {
    return null;
  }
  try {
    const raw = props.getProperty(DAILY_BENCHMARKS_WATERMARK_META_PROP_KEY);
    if (!raw || String(raw).trim() === '') {
      return null;
    }
    const parsed = JSON.parse(String(raw));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    if (parsed.schemaVersion !== DAILY_BENCHMARKS_WATERMARK_SCHEMA_VERSION) {
      return null;
    }
    const lastProcessedRow = parseInt(String(parsed.lastProcessedRow), 10);
    if (!Number.isFinite(lastProcessedRow) || lastProcessedRow < 1) {
      return null;
    }
    return {
      lastProcessedRow: lastProcessedRow,
      boundaryTimestamp: normalizeBenchmarkBoundaryCell_(parsed.boundaryTimestamp),
      boundaryEventName: normalizeBenchmarkBoundaryCell_(parsed.boundaryEventName).toLowerCase(),
      schemaVersion: DAILY_BENCHMARKS_WATERMARK_SCHEMA_VERSION,
      updatedAt: parsed.updatedAt ? String(parsed.updatedAt) : '',
    };
  } catch (_) {
    return null;
  }
}

/**
 * Persists both the schema-versioned watermark metadata object (with boundary row fingerprint)
 * and the numeric row watermark key (used by Events TTL retention compaction).
 */
function writeDailyBenchmarkWatermark_(rowIndex, fingerprint, updatedAt) {
  const normalizedRow = Math.max(1, Math.floor(Number(rowIndex) || 1));
  const fp = fingerprint && typeof fingerprint === 'object' ? fingerprint : {};
  const payload = {
    lastProcessedRow: normalizedRow,
    boundaryTimestamp: normalizedRow >= 2 ? normalizeBenchmarkBoundaryCell_(fp.timestamp) : '',
    boundaryEventName:
      normalizedRow >= 2 ? normalizeBenchmarkBoundaryCell_(fp.eventName).toLowerCase() : '',
    schemaVersion: DAILY_BENCHMARKS_WATERMARK_SCHEMA_VERSION,
    updatedAt: updatedAt ? String(updatedAt) : '',
  };
  const props = getScriptPropertiesSafe_();
  if (props && typeof props.setProperty === 'function') {
    try {
      props.setProperty(DAILY_BENCHMARKS_WATERMARK_META_PROP_KEY, JSON.stringify(payload));
    } catch (err) {
      console.warn(
        'Failed to persist Daily Benchmark watermark metadata ' +
          DAILY_BENCHMARKS_WATERMARK_META_PROP_KEY +
          ':',
        err
      );
    }
  }
  return writeEventsWatermark_(BENCHMARK_ROLLUP_EVENTS_WATERMARK_PROP_KEY, normalizedRow);
}

/**
 * Reads a single cell at (rowNum, colIdx) from Events using Sheets v4 Values.get when available,
 * falling back to a single-cell SpreadsheetApp getRange call. Never calls getDataRange().
 */
function readSingleEventsCell_(eventsSheet, spreadsheetId, rowNum, colIdx, fallbackOnEmpty) {
  if (rowNum < 2 || typeof colIdx !== 'number' || colIdx < 0) {
    return '';
  }
  const sheetName =
    eventsSheet && typeof eventsSheet.getName === 'function'
      ? eventsSheet.getName() || 'Events'
      : 'Events';
  const escapedSheetName = sheetName.replace(/'/g, "''");
  if (spreadsheetId && hasSheetsValuesMethod_('get')) {
    try {
      const colLetter = columnIndexToA1Letter_(colIdx);
      const cellRange =
        "'" + escapedSheetName + "'!" + colLetter + rowNum + ':' + colLetter + rowNum;
      const res = Sheets.Spreadsheets.Values.get(spreadsheetId, cellRange);
      if (res && Array.isArray(res.values)) {
        if (res.values.length > 0 && Array.isArray(res.values[0]) && res.values[0].length > 0) {
          return res.values[0][0];
        }
        if (!fallbackOnEmpty) {
          return '';
        }
      }
    } catch (_) {
      // Fall through to single-cell SpreadsheetApp read
    }
  }
  if (eventsSheet && typeof eventsSheet.getRange === 'function') {
    const grid = eventsSheet.getRange(rowNum, colIdx + 1, 1, 1).getValues();
    return Array.isArray(grid) && Array.isArray(grid[0]) ? grid[0][0] : '';
  }
  return '';
}

/**
 * Reads the lightweight boundary-row fingerprint (timestamp + event name) for a single Events row.
 * Never calls getDataRange().
 */
function readEventsBoundaryFingerprint_(
  eventsSheet,
  spreadsheetId,
  rowNum,
  tsCol,
  eventCol,
  expectedTimestamp
) {
  if (rowNum < 2) {
    return { timestamp: '', eventName: '' };
  }
  const fallbackTsOnEmpty = Boolean(expectedTimestamp);
  const rawTs =
    tsCol >= 0
      ? readSingleEventsCell_(eventsSheet, spreadsheetId, rowNum, tsCol, fallbackTsOnEmpty)
      : '';
  const rawEv =
    eventCol >= 0 ? readSingleEventsCell_(eventsSheet, spreadsheetId, rowNum, eventCol, true) : '';
  return {
    timestamp: normalizeBenchmarkBoundaryCell_(rawTs),
    eventName: normalizeBenchmarkBoundaryCell_(rawEv).toLowerCase(),
  };
}

/**
 * Updates the persisted Daily Benchmark watermark metadata after Events TTL pruning
 * shifts row indices downward.
 */
function shiftDailyBenchmarkWatermarkAfterPrune_(
  eventsSheet,
  spreadsheetId,
  newWatermarkRow,
  headerMap
) {
  const normalizedRow = Math.max(1, Math.floor(Number(newWatermarkRow) || 1));
  let fp = { timestamp: '', eventName: '' };
  if (normalizedRow >= 2 && eventsSheet) {
    const tsCol = headerMap && headerMap['timestamp'] !== undefined ? headerMap['timestamp'] : 0;
    const eventCol =
      headerMap && headerMap['event'] !== undefined
        ? headerMap['event']
        : headerMap && headerMap['event name'] !== undefined
          ? headerMap['event name']
          : headerMap && headerMap['event_name'] !== undefined
            ? headerMap['event_name']
            : headerMap && headerMap['eventname'] !== undefined
              ? headerMap['eventname']
              : 1;
    fp = readEventsBoundaryFingerprint_(eventsSheet, spreadsheetId, normalizedRow, tsCol, eventCol);
  }
  return writeDailyBenchmarkWatermark_(normalizedRow, fp, new Date().toISOString());
}

/**
 * Returns true only when row 1 of Daily_Puzzle_Benchmarks matches DAILY_BENCHMARKS_HEADERS exactly.
 */
function hasExactDailyBenchmarkHeaders_(headerRow) {
  if (!Array.isArray(headerRow) || headerRow.length < DAILY_BENCHMARKS_HEADERS.length) {
    return false;
  }
  for (let c = 0; c < DAILY_BENCHMARKS_HEADERS.length; c++) {
    const existingCell = headerRow[c] !== undefined ? String(headerRow[c]) : '';
    if (existingCell !== String(DAILY_BENCHMARKS_HEADERS[c])) {
      return false;
    }
  }
  return true;
}

/**
 * Reads only row 1 of Daily_Puzzle_Benchmarks (never calls getDataRange()).
 */
function readDailyBenchmarkHeaderRow_(summarySheet, spreadsheetId) {
  const numCols = DAILY_BENCHMARKS_HEADERS.length;
  if (
    spreadsheetId &&
    hasSheetsValuesMethod_('get') &&
    hasSheetsValuesMethod_('batchUpdate') &&
    hasSheetsValuesMethod_('append')
  ) {
    try {
      const quotedSheet = "'" + DAILY_BENCHMARKS_SHEET_NAME + "'";
      const res = Sheets.Spreadsheets.Values.get(spreadsheetId, quotedSheet + '!1:1');
      if (res && Array.isArray(res.values) && Array.isArray(res.values[0])) {
        return res.values[0];
      }
    } catch (_) {
      // Fall through to SpreadsheetApp single-row header read
    }
  }
  if (summarySheet && typeof summarySheet.getRange === 'function') {
    const grid = summarySheet.getRange(1, 1, 1, numCols).getValues();
    return Array.isArray(grid) && Array.isArray(grid[0]) ? grid[0] : [];
  }
  return [];
}

/**
 * Formats a benchmark record into the 13-column DAILY_BENCHMARKS_HEADERS row array.
 */
function buildDailyBenchmarkSheetRow_(rec) {
  return [
    rec.gameId,
    rec.puzzleNum,
    rec.sampleCount,
    rec.winCount,
    rec.partialCount,
    rec.lossCount,
    rec.scoreSum,
    rec.maxScore,
    rec.solveTimeSum,
    rec.solveTimeCount,
    JSON.stringify(rec.scoreHistogram || {}),
    JSON.stringify(rec.slotPicks || {}),
    rec.updatedAt || '',
  ];
}

/**
 * Merges a newly aggregated delta bucket into an existing parsed Daily_Puzzle_Benchmarks record.
 * Note: Incremental merging into top-25 pruned Slot Picks JSON
 * (DAILY_BENCHMARKS_SLOT_PICKS_MAX_CANDIDATES = 25) preserves top picks accurately while
 * rare tail candidates outside the top 25 reconcile on full rebuilds (rebuildDailyBenchmarksFull).
 */
function mergeBenchmarkDeltaIntoRecord_(existingParsed, deltaBucket, generatedAt) {
  const scoreHistogram = Object.create(null);
  if (existingParsed && existingParsed.scoreHistogram) {
    try {
      const rawHist =
        typeof existingParsed.scoreHistogram === 'string'
          ? JSON.parse(existingParsed.scoreHistogram)
          : existingParsed.scoreHistogram;
      if (rawHist && typeof rawHist === 'object') {
        const hKeys = Object.keys(rawHist);
        for (let h = 0; h < hKeys.length; h++) {
          const count = parseInt(rawHist[hKeys[h]], 10);
          if (Number.isFinite(count) && count > 0) {
            scoreHistogram[hKeys[h]] = count;
          }
        }
      }
    } catch (_) {}
  }
  if (deltaBucket.scoreHistogram) {
    const dKeys = Object.keys(deltaBucket.scoreHistogram);
    for (let h = 0; h < dKeys.length; h++) {
      const k = dKeys[h];
      const deltaCount = parseInt(deltaBucket.scoreHistogram[k], 10) || 0;
      if (deltaCount > 0) {
        scoreHistogram[k] = (scoreHistogram[k] || 0) + deltaCount;
      }
    }
  }

  const slotPicks = Object.create(null);
  if (existingParsed && existingParsed.slotPicks) {
    try {
      const rawSlots =
        typeof existingParsed.slotPicks === 'string'
          ? JSON.parse(existingParsed.slotPicks)
          : existingParsed.slotPicks;
      if (rawSlots && typeof rawSlots === 'object') {
        const sKeys = Object.keys(rawSlots);
        for (let s = 0; s < sKeys.length; s++) {
          const sKey = sKeys[s];
          const entry = rawSlots[sKey];
          if (!entry || typeof entry !== 'object') continue;
          const total = parseInt(entry.total, 10) || 0;
          const counts = Object.create(null);
          if (entry.counts && typeof entry.counts === 'object') {
            const cKeys = Object.keys(entry.counts);
            for (let c = 0; c < cKeys.length; c++) {
              const cnt = parseInt(entry.counts[cKeys[c]], 10);
              if (Number.isFinite(cnt) && cnt > 0) {
                counts[cKeys[c]] = cnt;
              }
            }
          }
          if (total > 0 || Object.keys(counts).length > 0) {
            slotPicks[sKey] = { total: total, counts: counts };
          }
        }
      }
    } catch (_) {}
  }
  if (deltaBucket.slotPicks) {
    const dSlotKeys = Object.keys(deltaBucket.slotPicks);
    for (let s = 0; s < dSlotKeys.length; s++) {
      const sKey = dSlotKeys[s];
      const dEntry = deltaBucket.slotPicks[sKey];
      if (!dEntry || typeof dEntry !== 'object') continue;
      let target = slotPicks[sKey];
      if (!target) {
        target = { total: 0, counts: Object.create(null) };
        slotPicks[sKey] = target;
      }
      target.total += parseInt(dEntry.total, 10) || 0;
      if (dEntry.counts && typeof dEntry.counts === 'object') {
        const cKeys = Object.keys(dEntry.counts);
        for (let c = 0; c < cKeys.length; c++) {
          const name = cKeys[c];
          const cnt = parseInt(dEntry.counts[name], 10) || 0;
          if (cnt > 0) {
            target.counts[name] = (target.counts[name] || 0) + cnt;
          }
        }
      }
    }
  }

  return {
    gameId: deltaBucket.gameId,
    puzzleNum: deltaBucket.puzzleNum,
    sampleCount: (existingParsed ? existingParsed.sampleCount : 0) + deltaBucket.sampleCount,
    winCount: (existingParsed ? existingParsed.winCount : 0) + deltaBucket.winCount,
    partialCount: (existingParsed ? existingParsed.partialCount : 0) + deltaBucket.partialCount,
    lossCount: (existingParsed ? existingParsed.lossCount : 0) + deltaBucket.lossCount,
    scoreSum: (existingParsed ? existingParsed.scoreSum : 0) + deltaBucket.scoreSum,
    maxScore: Math.max(existingParsed ? existingParsed.maxScore : 0, deltaBucket.maxScore),
    solveTimeSum: (existingParsed ? existingParsed.solveTimeSum : 0) + deltaBucket.solveTimeSum,
    solveTimeCount:
      (existingParsed ? existingParsed.solveTimeCount : 0) + deltaBucket.solveTimeCount,
    scoreHistogram: scoreHistogram,
    slotPicks: normalizeStoredSlotPicks_(slotPicks, DAILY_BENCHMARKS_SLOT_PICKS_MAX_CANDIDATES),
    updatedAt: generatedAt,
  };
}

/**
 * Targeted lookup for incremental Daily_Puzzle_Benchmarks upserts:
 * 1. Reads only row 1 headers and A2:B key columns to locate matching row numbers.
 * 2. Reads ONLY the specific matched rows (never calls getDataRange()).
 * Uses Sheets v4 batchGet when full v4 read+write methods are available, falling back
 * to targeted SpreadsheetApp getRange calls.
 */
function readTargetedDailyBenchmarkRows_(summarySheet, spreadsheetId, targetKeys) {
  const numCols = DAILY_BENCHMARKS_HEADERS.length;
  const endColLetter = columnIndexToA1Letter_(numCols - 1);
  const quotedSheet = "'" + DAILY_BENCHMARKS_SHEET_NAME + "'";
  const targetKeySet = Object.create(null);
  for (let i = 0; i < targetKeys.length; i++) {
    targetKeySet[targetKeys[i]] = true;
  }

  const useSheetsV4 = Boolean(
    spreadsheetId &&
    hasSheetsValuesMethod_('batchGet') &&
    hasSheetsValuesMethod_('batchUpdate') &&
    hasSheetsValuesMethod_('append')
  );

  if (useSheetsV4) {
    try {
      const keyBatch = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
        ranges: [quotedSheet + '!1:1', quotedSheet + '!A2:B'],
      });
      if (keyBatch && Array.isArray(keyBatch.valueRanges) && keyBatch.valueRanges.length >= 2) {
        const headerValues = Array.isArray(
          keyBatch.valueRanges[0] && keyBatch.valueRanges[0].values
        )
          ? keyBatch.valueRanges[0].values
          : [];
        const headerRow =
          headerValues.length > 0 && Array.isArray(headerValues[0]) ? headerValues[0] : [];
        const headerMap = buildHeaderIndexMap_(headerRow);
        if (hasExactDailyBenchmarkHeaders_(headerRow)) {
          const keyRows = Array.isArray(keyBatch.valueRanges[1] && keyBatch.valueRanges[1].values)
            ? keyBatch.valueRanges[1].values
            : [];
          const rowNumByKey = Object.create(null);
          const matchedEntries = [];
          for (let i = 0; i < keyRows.length; i++) {
            const pair = keyRows[i];
            if (!Array.isArray(pair)) continue;
            const g = String(unquoteSheetCell_(pair[0]) || '')
              .trim()
              .toLowerCase();
            const p = parseInt(String(unquoteSheetCell_(pair[1]) || '').trim(), 10);
            if (!g || !Number.isFinite(p) || p <= 0) continue;
            const key = g + '|' + p;
            if (targetKeySet[key] && !rowNumByKey[key]) {
              const rowNum = i + 2;
              rowNumByKey[key] = rowNum;
              matchedEntries.push({ key: key, rowNum: rowNum });
            }
          }

          const existingByKey = Object.create(null);
          if (matchedEntries.length > 0) {
            const rowRanges = matchedEntries.map(
              (entry) => quotedSheet + '!A' + entry.rowNum + ':' + endColLetter + entry.rowNum
            );
            const rowsBatch = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
              ranges: rowRanges,
            });
            if (
              !rowsBatch ||
              !Array.isArray(rowsBatch.valueRanges) ||
              rowsBatch.valueRanges.length !== matchedEntries.length
            ) {
              throw new Error('Unexpected targeted batchGet response for Daily_Puzzle_Benchmarks');
            }
            for (let m = 0; m < matchedEntries.length; m++) {
              const vr = rowsBatch.valueRanges[m];
              const rowVals =
                vr && Array.isArray(vr.values) && Array.isArray(vr.values[0]) ? vr.values[0] : null;
              if (rowVals) {
                existingByKey[matchedEntries[m].key] = {
                  rowNum: matchedEntries[m].rowNum,
                  record: parseDailyBenchmarkRow_(rowVals, headerMap),
                };
              }
            }
          }

          return {
            ok: true,
            viaV4: true,
            existingDataRowCount: keyRows.length,
            existingByKey: existingByKey,
          };
        }
      }
    } catch (v4ReadErr) {
      console.warn(
        'Sheets v4 targeted lookup failed for Daily_Puzzle_Benchmarks; falling back to SpreadsheetApp:',
        v4ReadErr
      );
    }
  }

  if (!summarySheet || typeof summarySheet.getRange !== 'function') {
    return { ok: false, viaV4: false, existingDataRowCount: 0, existingByKey: Object.create(null) };
  }
  const lastRow = typeof summarySheet.getLastRow === 'function' ? summarySheet.getLastRow() : 0;
  if (lastRow < 2) {
    return { ok: false, viaV4: false, existingDataRowCount: 0, existingByKey: Object.create(null) };
  }
  const headerGrid = summarySheet.getRange(1, 1, 1, numCols).getValues();
  const headerRow = Array.isArray(headerGrid) && Array.isArray(headerGrid[0]) ? headerGrid[0] : [];
  if (!hasExactDailyBenchmarkHeaders_(headerRow)) {
    return { ok: false, viaV4: false, existingDataRowCount: 0, existingByKey: Object.create(null) };
  }
  const headerMap = buildHeaderIndexMap_(headerRow);
  const dataRowCount = lastRow - 1;
  const keyRows = summarySheet.getRange(2, 1, dataRowCount, 2).getValues();
  const existingByKey = Object.create(null);

  for (let i = 0; i < keyRows.length; i++) {
    const pair = keyRows[i];
    if (!Array.isArray(pair)) continue;
    const g = String(unquoteSheetCell_(pair[0]) || '')
      .trim()
      .toLowerCase();
    const p = parseInt(String(unquoteSheetCell_(pair[1]) || '').trim(), 10);
    if (!g || !Number.isFinite(p) || p <= 0) continue;
    const key = g + '|' + p;
    if (targetKeySet[key] && !existingByKey[key]) {
      const rowNum = i + 2;
      const rowGrid = summarySheet.getRange(rowNum, 1, 1, numCols).getValues();
      const rowVals = Array.isArray(rowGrid) && Array.isArray(rowGrid[0]) ? rowGrid[0] : null;
      if (rowVals) {
        existingByKey[key] = {
          rowNum: rowNum,
          record: parseDailyBenchmarkRow_(rowVals, headerMap),
        };
      }
    }
  }

  return {
    ok: true,
    viaV4: false,
    existingDataRowCount: dataRowCount,
    existingByKey: existingByKey,
  };
}

/**
 * Applies targeted in-place row updates and new-row appends to Daily_Puzzle_Benchmarks
 * while the caller holds acquireSheetWriteLock_. Never calls clearContents().
 * Uses Sheets v4 batchUpdate + append when available, with SpreadsheetApp getRange fallback.
 */
function upsertDailyBenchmarkRows_(summarySheet, spreadsheetId, updates, appends) {
  const numCols = DAILY_BENCHMARKS_HEADERS.length;
  const endColLetter = columnIndexToA1Letter_(numCols - 1);
  const quotedSheet = "'" + DAILY_BENCHMARKS_SHEET_NAME + "'";

  if (Array.isArray(updates) && updates.length > 0) {
    const sortedUpdates = updates.slice().sort((a, b) => a.rowNum - b.rowNum);
    const segments = [];
    for (let i = 0; i < sortedUpdates.length; i++) {
      const item = sortedUpdates[i];
      const sanitized = sanitizeRow(item.values);
      const lastSeg = segments.length > 0 ? segments[segments.length - 1] : null;
      if (lastSeg && item.rowNum === lastSeg.endRow + 1) {
        lastSeg.endRow = item.rowNum;
        lastSeg.rows.push(sanitized);
      } else {
        segments.push({ startRow: item.rowNum, endRow: item.rowNum, rows: [sanitized] });
      }
    }

    let updatedViaV4 = false;
    if (spreadsheetId && hasSheetsValuesMethod_('batchUpdate')) {
      const batchData = segments.map((seg) => ({
        range: quotedSheet + '!A' + seg.startRow + ':' + endColLetter + seg.endRow,
        values: seg.rows,
      }));
      Sheets.Spreadsheets.Values.batchUpdate(
        {
          valueInputOption: 'RAW',
          data: batchData,
        },
        spreadsheetId
      );
      updatedViaV4 = true;
    }

    if (!updatedViaV4) {
      for (let s = 0; s < segments.length; s++) {
        const seg = segments[s];
        summarySheet.getRange(seg.startRow, 1, seg.rows.length, numCols).setValues(seg.rows);
      }
    }
  }

  if (Array.isArray(appends) && appends.length > 0) {
    const sanitizedAppends = appends.map((row) => sanitizeRow(row));
    let appendedViaV4 = false;
    if (spreadsheetId && hasSheetsValuesMethod_('append')) {
      Sheets.Spreadsheets.Values.append(
        { values: sanitizedAppends },
        spreadsheetId,
        quotedSheet + '!A1',
        { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' }
      );
      appendedViaV4 = true;
    }

    if (!appendedViaV4) {
      const currentLastRow =
        typeof summarySheet.getLastRow === 'function' ? summarySheet.getLastRow() : 1;
      summarySheet
        .getRange(currentLastRow + 1, 1, sanitizedAppends.length, numCols)
        .setValues(sanitizedAppends);
    }
  }
}

/**
 * Aggregates game_end events from the Events tab into per-(gameId, puzzleNum)
 * community benchmark records. Excludes archive (isBackInTime), replay (is_replay),
 * league-mode runs, and malformed rows. Reads only the required benchmark columns
 * via Sheets v4 batchGet (or column-scoped getRange fallback) and never calls getDataRange().
 *
 * When a valid persisted watermark exists (matching schemaVersion, eventsLastRow,
 * non-empty Daily_Puzzle_Benchmarks headers, and boundary row fingerprint), aggregates ONLY
 * newly appended Events rows into delta buckets so callers can perform targeted row upserts.
 */
function computeDailyBenchmarkRollup_(doc, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const timer = opts.timer || null;
  const forceFullScan = Boolean(opts.forceFullScan);
  const generatedAt = new Date().toISOString();
  const buckets = Object.create(null);
  let skippedRows = 0;
  let partial = false;

  const finalizeRecords = (pruneSlots) =>
    Object.keys(buckets)
      .map((k) => {
        const rec = buckets[k];
        if (pruneSlots) {
          rec.slotPicks = normalizeStoredSlotPicks_(
            rec.slotPicks,
            DAILY_BENCHMARKS_SLOT_PICKS_MAX_CANDIDATES
          );
        }
        if (!rec.updatedAt) {
          rec.updatedAt = generatedAt;
        }
        return rec;
      })
      .sort((a, b) => {
        if (a.gameId !== b.gameId) return a.gameId < b.gameId ? -1 : 1;
        return a.puzzleNum - b.puzzleNum;
      });

  if (!doc || typeof doc.getSheetByName !== 'function') {
    return {
      generatedAt: generatedAt,
      records: [],
      skippedRows: 0,
      partial: false,
      incremental: false,
      noOp: false,
      existingPuzzleCount: 0,
      baseWatermark: null,
      lastProcessedRow: 1,
      boundaryFingerprint: { timestamp: '', eventName: '' },
      startRow: 2,
      rowsProcessed: 0,
    };
  }

  const spreadsheetId = resolveSpreadsheetIdForSheetsApi_(doc);
  const eventsSheet = doc.getSheetByName('Events');
  const eventsLastRow =
    eventsSheet && typeof eventsSheet.getLastRow === 'function' ? eventsSheet.getLastRow() : 0;
  const summarySheet = doc.getSheetByName(DAILY_BENCHMARKS_SHEET_NAME);
  const summaryLastRow =
    summarySheet && typeof summarySheet.getLastRow === 'function' ? summarySheet.getLastRow() : 0;
  const baseWatermark = forceFullScan
    ? null
    : readEventsWatermark_(BENCHMARK_ROLLUP_EVENTS_WATERMARK_PROP_KEY);
  const watermarkMeta = forceFullScan ? null : readDailyBenchmarkWatermarkMeta_();

  const hasValidSummarySheet = Boolean(
    summarySheet &&
    summaryLastRow > 1 &&
    hasExactDailyBenchmarkHeaders_(readDailyBenchmarkHeaderRow_(summarySheet, spreadsheetId))
  );
  const hasConsistentWatermark = Boolean(
    !forceFullScan &&
    baseWatermark !== null &&
    watermarkMeta !== null &&
    watermarkMeta.lastProcessedRow === baseWatermark &&
    baseWatermark <= Math.max(1, eventsLastRow) &&
    hasValidSummarySheet
  );

  // Quiet-window no-op: no new Events rows arrived since the last verified watermark
  if (hasConsistentWatermark && eventsLastRow <= baseWatermark) {
    return {
      generatedAt: generatedAt,
      records: [],
      skippedRows: 0,
      partial: false,
      incremental: true,
      noOp: true,
      existingPuzzleCount: Math.max(0, summaryLastRow - 1),
      baseWatermark: baseWatermark,
      lastProcessedRow: baseWatermark,
      boundaryFingerprint: {
        timestamp: watermarkMeta.boundaryTimestamp,
        eventName: watermarkMeta.boundaryEventName,
      },
      startRow: baseWatermark + 1,
      rowsProcessed: 0,
    };
  }

  let useIncremental = hasConsistentWatermark;
  let startRow = useIncremental ? baseWatermark + 1 : 2;
  let lastProcessedRow = useIncremental ? baseWatermark : Math.max(1, eventsLastRow);
  let rowsProcessed = 0;

  if (!eventsSheet || eventsLastRow < startRow) {
    return {
      generatedAt: generatedAt,
      records: [],
      skippedRows: 0,
      partial: false,
      incremental: useIncremental,
      noOp: false,
      existingPuzzleCount: Math.max(0, summaryLastRow - 1),
      baseWatermark: baseWatermark,
      lastProcessedRow: lastProcessedRow,
      boundaryFingerprint: { timestamp: '', eventName: '' },
      startRow: startRow,
      rowsProcessed: 0,
    };
  }

  if (timer && timer.isExpired()) {
    return {
      generatedAt: generatedAt,
      records: [],
      skippedRows: 0,
      partial: true,
      incremental: useIncremental,
      noOp: false,
      existingPuzzleCount: Math.max(0, summaryLastRow - 1),
      baseWatermark: baseWatermark,
      lastProcessedRow: startRow - 1,
      boundaryFingerprint: watermarkMeta
        ? {
            timestamp: watermarkMeta.boundaryTimestamp,
            eventName: watermarkMeta.boundaryEventName,
          }
        : { timestamp: '', eventName: '' },
      startRow: startRow,
      rowsProcessed: 0,
    };
  }

  const headerRow = readEventsHeaderRow_(eventsSheet, spreadsheetId);
  if (!Array.isArray(headerRow) || headerRow.length === 0) {
    return {
      generatedAt: generatedAt,
      records: [],
      skippedRows: 0,
      partial: false,
      incremental: useIncremental,
      noOp: false,
      existingPuzzleCount: Math.max(0, summaryLastRow - 1),
      baseWatermark: baseWatermark,
      lastProcessedRow: lastProcessedRow,
      boundaryFingerprint: { timestamp: '', eventName: '' },
      startRow: startRow,
      rowsProcessed: 0,
    };
  }

  const headerMap = buildHeaderIndexMap_(headerRow);
  const findCol = (names) => {
    for (let i = 0; i < names.length; i++) {
      const idx = headerMap[names[i]];
      if (idx !== undefined) return idx;
    }
    return -1;
  };

  const tsCol = findCol(['timestamp', 'ts', 'created at', 'created_at']);
  const eventCol = findCol(['event', 'event name', 'event_name', 'eventname']);
  const gameCol = findCol(['game', 'game id', 'game_id', 'gameid']);
  const puzzleNumCol = findCol(['puzzle #', 'puzzle number', 'puzzle num', 'puzzle_num', 'puzzle']);
  const scoreCol = findCol(['score']);
  const maxScoreCol = findCol(['max score', 'max_score', 'maxscore']);
  const wonCol = findCol(['won']);
  const outcomeCol = findCol(['outcome']);
  const solveTimeCol = findCol(['solve time sec', 'solve_time_sec']);
  const backInTimeCol = findCol([
    'back in time',
    'is back in time',
    'is_back_in_time',
    'isbackintime',
  ]);
  const replayCol = findCol(['is replay', 'is_replay', 'isreplay']);
  const leagueCol = findCol(['league id', 'league_id', 'leagueid']);
  const slotPicksCol = findCol(['slot picks', 'slot_picks', 'slotpicks']);

  if (eventCol < 0 || gameCol < 0 || puzzleNumCol < 0 || scoreCol < 0) {
    return {
      generatedAt: generatedAt,
      records: [],
      skippedRows: 0,
      partial: false,
      incremental: useIncremental,
      noOp: false,
      existingPuzzleCount: Math.max(0, summaryLastRow - 1),
      baseWatermark: baseWatermark,
      lastProcessedRow: lastProcessedRow,
      boundaryFingerprint: { timestamp: '', eventName: '' },
      startRow: startRow,
      rowsProcessed: 0,
    };
  }

  // Validate boundary-row fingerprint before trusting an incremental scan
  if (useIncremental && baseWatermark >= 2) {
    const liveBoundary = readEventsBoundaryFingerprint_(
      eventsSheet,
      spreadsheetId,
      baseWatermark,
      tsCol,
      eventCol,
      watermarkMeta.boundaryTimestamp
    );
    if (
      liveBoundary.timestamp !== watermarkMeta.boundaryTimestamp ||
      liveBoundary.eventName !== watermarkMeta.boundaryEventName
    ) {
      useIncremental = false;
      startRow = 2;
      lastProcessedRow = Math.max(1, eventsLastRow);
    }
  }

  const projected = readProjectedEventsColumns_(
    eventsSheet,
    spreadsheetId,
    eventsLastRow,
    [
      eventCol,
      gameCol,
      puzzleNumCol,
      scoreCol,
      maxScoreCol,
      wonCol,
      outcomeCol,
      solveTimeCol,
      backInTimeCol,
      replayCol,
      leagueCol,
      slotPicksCol,
    ],
    startRow
  );
  const cols = projected.columnsByIndex;
  const eventColVals = cols[eventCol] || [];
  const gameColVals = cols[gameCol] || [];
  const puzzleNumColVals = cols[puzzleNumCol] || [];
  const scoreColVals = cols[scoreCol] || [];
  const maxScoreColVals = maxScoreCol >= 0 ? cols[maxScoreCol] || [] : null;
  const wonColVals = wonCol >= 0 ? cols[wonCol] || [] : null;
  const outcomeColVals = outcomeCol >= 0 ? cols[outcomeCol] || [] : null;
  const solveTimeColVals = solveTimeCol >= 0 ? cols[solveTimeCol] || [] : null;
  const backInTimeColVals = backInTimeCol >= 0 ? cols[backInTimeCol] || [] : null;
  const replayColVals = replayCol >= 0 ? cols[replayCol] || [] : null;
  const leagueColVals = leagueCol >= 0 ? cols[leagueCol] || [] : null;
  const slotPicksColVals = slotPicksCol >= 0 ? cols[slotPicksCol] || [] : null;
  const rowCount = projected.rowCount;

  for (let i = 0; i < rowCount; i++) {
    if (timer && timer.isExpired()) {
      partial = true;
      lastProcessedRow = startRow + i - 1;
      rowsProcessed = i;
      break;
    }
    try {
      const eventName = String(eventColVals[i] || '')
        .trim()
        .toLowerCase();
      if (eventName !== 'game_end') continue;

      if (backInTimeColVals && parseBenchmarkBool_(backInTimeColVals[i])) continue;
      if (replayColVals && parseBenchmarkBool_(replayColVals[i])) continue;
      if (leagueColVals && String(leagueColVals[i] || '').trim() !== '') continue;

      const gameId = String(gameColVals[i] || '')
        .trim()
        .toLowerCase();
      if (!isValidBenchmarkGameId_(gameId)) {
        skippedRows++;
        continue;
      }

      const rawPuzzle = puzzleNumColVals[i];
      const puzzleNum = parseInt(String(rawPuzzle == null ? '' : rawPuzzle).trim(), 10);
      if (!Number.isFinite(puzzleNum) || puzzleNum <= 0) {
        skippedRows++;
        continue;
      }

      const rawScore = scoreColVals[i];
      if (rawScore === '' || rawScore === null || rawScore === undefined) {
        skippedRows++;
        continue;
      }
      const score = Number(rawScore);
      const rule = OPEN_CHALLENGE_GAME_RULES[gameId];
      const rawMax = maxScoreColVals ? Number(maxScoreColVals[i]) : NaN;
      const maxScore = Number.isFinite(rawMax) && rawMax > 0 ? Math.round(rawMax) : rule.maxScore;

      if (!Number.isFinite(score) || score < 0 || (maxScore > 0 && score > maxScore)) {
        skippedRows++;
        continue;
      }

      const roundedScore = Math.round(score);
      const rawOutcome = outcomeColVals
        ? String(outcomeColVals[i] || '')
            .trim()
            .toLowerCase()
        : '';
      let outcome = '';
      if (rawOutcome === 'win' || rawOutcome === 'partial' || rawOutcome === 'loss') {
        outcome = rawOutcome;
      } else if (wonColVals) {
        outcome = parseBenchmarkBool_(wonColVals[i]) ? 'win' : 'loss';
      } else {
        outcome = roundedScore > 0 ? 'win' : 'loss';
      }

      const key = gameId + '|' + puzzleNum;
      let agg = buckets[key];
      if (!agg) {
        agg = {
          gameId: gameId,
          puzzleNum: puzzleNum,
          sampleCount: 0,
          winCount: 0,
          partialCount: 0,
          lossCount: 0,
          scoreSum: 0,
          maxScore: maxScore,
          solveTimeSum: 0,
          solveTimeCount: 0,
          scoreHistogram: Object.create(null),
          slotPicks: Object.create(null),
          updatedAt: generatedAt,
        };
        buckets[key] = agg;
      }

      agg.sampleCount += 1;
      agg.updatedAt = generatedAt;
      if (outcome === 'win') agg.winCount += 1;
      else if (outcome === 'partial') agg.partialCount += 1;
      else agg.lossCount += 1;

      agg.scoreSum += roundedScore;
      if (maxScore > agg.maxScore) agg.maxScore = maxScore;

      const scoreKey = String(roundedScore);
      agg.scoreHistogram[scoreKey] = (agg.scoreHistogram[scoreKey] || 0) + 1;

      if (solveTimeColVals) {
        const solveSec = Number(solveTimeColVals[i]);
        if (Number.isFinite(solveSec) && solveSec > 0 && solveSec <= 86400) {
          agg.solveTimeSum += Math.round(solveSec);
          agg.solveTimeCount += 1;
        }
      }

      if (
        slotPicksColVals &&
        Object.prototype.hasOwnProperty.call(DAILY_BENCHMARKS_SLOT_PICKS_MODES, gameId)
      ) {
        const parsedSlots = parseSlotPicksMap_(slotPicksColVals[i]);
        if (parsedSlots) {
          const sKeys = Object.keys(parsedSlots);
          for (let s = 0; s < sKeys.length; s++) {
            const sKey = sKeys[s];
            const names = parsedSlots[sKey];
            let slotAgg = agg.slotPicks[sKey];
            if (!slotAgg) {
              slotAgg = { total: 0, counts: Object.create(null) };
              agg.slotPicks[sKey] = slotAgg;
            }
            slotAgg.total += 1;
            for (let n = 0; n < names.length; n++) {
              const pName = names[n];
              slotAgg.counts[pName] = (slotAgg.counts[pName] || 0) + 1;
            }
          }
        }
      }
    } catch (_) {
      skippedRows++;
    }
  }

  if (!partial) {
    lastProcessedRow = eventsLastRow;
    rowsProcessed = eventsLastRow - startRow + 1;
  }

  let boundaryFingerprint = { timestamp: '', eventName: '' };
  if (lastProcessedRow >= 2 && lastProcessedRow >= startRow) {
    const boundaryIdx = lastProcessedRow - startRow;
    const boundaryEventName = normalizeBenchmarkBoundaryCell_(
      eventColVals[boundaryIdx]
    ).toLowerCase();
    const boundaryTimestamp =
      tsCol >= 0
        ? normalizeBenchmarkBoundaryCell_(
            readSingleEventsCell_(eventsSheet, spreadsheetId, lastProcessedRow, tsCol)
          )
        : '';
    boundaryFingerprint = {
      timestamp: boundaryTimestamp,
      eventName: boundaryEventName,
    };
  }

  return {
    generatedAt: generatedAt,
    records: finalizeRecords(!useIncremental),
    skippedRows: skippedRows,
    partial: partial,
    incremental: useIncremental,
    noOp: false,
    existingPuzzleCount: Math.max(0, summaryLastRow - 1),
    baseWatermark: baseWatermark,
    lastProcessedRow: lastProcessedRow,
    boundaryFingerprint: boundaryFingerprint,
    startRow: startRow,
    rowsProcessed: rowsProcessed,
  };
}

/**
 * Selects up to maxPerGame most recent puzzle records per gameId for bounded
 * post-rollup ScriptCache warming (e.g. latest 2 puzzles per game for UTC rollover).
 */
function selectRecentBenchmarkRecords_(records, maxPerGame) {
  const limit = Math.max(0, Math.floor(Number(maxPerGame) || 0));
  if (!Array.isArray(records) || records.length === 0 || limit === 0) {
    return [];
  }
  const byGame = Object.create(null);
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!rec || !rec.gameId) continue;
    if (!byGame[rec.gameId]) {
      byGame[rec.gameId] = [];
    }
    byGame[rec.gameId].push(rec);
  }
  const selected = [];
  const gameIds = Object.keys(byGame).sort();
  for (let g = 0; g < gameIds.length; g++) {
    const list = byGame[gameIds[g]];
    list.sort((a, b) => a.puzzleNum - b.puzzleNum);
    const start = Math.max(0, list.length - limit);
    for (let j = start; j < list.length; j++) {
      selected.push(list[j]);
    }
  }
  return selected;
}

/**
 * Scheduled 15-minute rollup job: aggregates newly appended game_end events incrementally
 * into Daily_Puzzle_Benchmarks via targeted in-place row upserts, persists the watermark
 * object (row index + boundary row fingerprint) only after sheet writes succeed, and warms
 * ScriptCache for touched recent puzzles within the 270-second execution time guard.
 * Pass { forceFullScan: true } (or call rebuildDailyBenchmarksFull) for an exact full rebuild.
 */
function runDailyBenchmarkRollup(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const destructiveReplace = Boolean(opts.destructiveReplace);
  const forceFullScan = Boolean(opts.forceFullScan) || destructiveReplace;
  const timer = createExecutionTimer_();
  const doc = getActiveSpreadsheetAndPersistId_();
  const rollup = computeDailyBenchmarkRollup_(doc, {
    timer: timer,
    forceFullScan: forceFullScan,
  });

  // Quiet window: no new Events rows since the last verified watermark
  if (rollup.noOp) {
    return {
      generatedAt: rollup.generatedAt,
      puzzleCount: rollup.existingPuzzleCount,
      skippedRows: 0,
      partial: false,
      incremental: true,
      noOp: true,
      updatedRows: 0,
      appendedRows: 0,
      watermark: rollup.lastProcessedRow,
    };
  }

  if ((rollup.partial && rollup.rowsProcessed === 0) || (!rollup.partial && timer.isExpired())) {
    return {
      generatedAt: rollup.generatedAt,
      puzzleCount: rollup.incremental ? rollup.existingPuzzleCount : rollup.records.length,
      skippedRows: rollup.skippedRows,
      partial: true,
      reason: 'time_budget_exceeded',
      elapsedMs: timer.elapsedMs(),
      watermark: rollup.baseWatermark,
    };
  }

  const lockHandle = acquireSheetWriteLock_(10000);
  if (!lockHandle.acquired) {
    console.warn(
      '[runDailyBenchmarkRollup] Skipped due to lock_timeout (could not acquire sheet write lock within 10000ms).'
    );
    return {
      generatedAt: rollup.generatedAt,
      puzzleCount: rollup.incremental ? rollup.existingPuzzleCount : rollup.records.length,
      skippedRows: rollup.skippedRows,
      skipped: true,
      reason: 'lock_timeout',
    };
  }

  let watermarkConflict = false;
  let finalPuzzleCount = rollup.incremental ? rollup.existingPuzzleCount : rollup.records.length;
  let updatedRowCount = 0;
  let appendedRowCount = 0;
  let recordsToWarm = rollup.records;

  try {
    const currentWatermark = readEventsWatermark_(BENCHMARK_ROLLUP_EVENTS_WATERMARK_PROP_KEY);
    if (!forceFullScan && currentWatermark !== rollup.baseWatermark) {
      watermarkConflict = true;
    } else if (rollup.incremental) {
      const spreadsheetId = resolveSpreadsheetIdForSheetsApi_(doc);
      const summarySheet = doc.getSheetByName(DAILY_BENCHMARKS_SHEET_NAME);
      if (rollup.records.length > 0) {
        const deltaKeys = rollup.records.map((rec) => rec.gameId + '|' + rec.puzzleNum);
        const lookup = readTargetedDailyBenchmarkRows_(summarySheet, spreadsheetId, deltaKeys);
        if (!lookup.ok) {
          watermarkConflict = true;
        } else {
          const updates = [];
          const appends = [];
          const mergedTouchedRecords = [];

          for (let i = 0; i < rollup.records.length; i++) {
            const deltaRec = rollup.records[i];
            const key = deltaRec.gameId + '|' + deltaRec.puzzleNum;
            const existing = lookup.existingByKey[key];
            if (existing) {
              const merged = mergeBenchmarkDeltaIntoRecord_(
                existing.record,
                deltaRec,
                rollup.generatedAt
              );
              updates.push({
                rowNum: existing.rowNum,
                values: buildDailyBenchmarkSheetRow_(merged),
              });
              mergedTouchedRecords.push(merged);
            } else {
              const fresh = mergeBenchmarkDeltaIntoRecord_(null, deltaRec, rollup.generatedAt);
              appends.push(buildDailyBenchmarkSheetRow_(fresh));
              mergedTouchedRecords.push(fresh);
            }
          }

          upsertDailyBenchmarkRows_(summarySheet, spreadsheetId, updates, appends);
          updatedRowCount = updates.length;
          appendedRowCount = appends.length;
          finalPuzzleCount = lookup.existingDataRowCount + appends.length;
          recordsToWarm = mergedTouchedRecords;
        }
      }

      if (!watermarkConflict) {
        writeDailyBenchmarkWatermark_(
          rollup.lastProcessedRow,
          rollup.boundaryFingerprint,
          rollup.generatedAt
        );
      }
    } else {
      const spreadsheetId = resolveSpreadsheetIdForSheetsApi_(doc);
      const summarySheet = doc.getSheetByName(DAILY_BENCHMARKS_SHEET_NAME);
      const summaryLastRow =
        summarySheet && typeof summarySheet.getLastRow === 'function'
          ? summarySheet.getLastRow()
          : 0;
      const canPreserveExisting =
        !destructiveReplace && Boolean(summarySheet && summaryLastRow >= 2);
      let wroteViaPreserveUpsert = false;

      if (canPreserveExisting) {
        if (rollup.records.length > 0) {
          const fullScanKeys = rollup.records.map((rec) => rec.gameId + '|' + rec.puzzleNum);
          const lookup = readTargetedDailyBenchmarkRows_(summarySheet, spreadsheetId, fullScanKeys);
          if (lookup.ok) {
            const updates = [];
            const appends = [];
            for (let i = 0; i < rollup.records.length; i++) {
              const rec = rollup.records[i];
              const key = rec.gameId + '|' + rec.puzzleNum;
              const existing = lookup.existingByKey[key];
              if (existing) {
                updates.push({
                  rowNum: existing.rowNum,
                  values: buildDailyBenchmarkSheetRow_(rec),
                });
              } else {
                appends.push(buildDailyBenchmarkSheetRow_(rec));
              }
            }
            upsertDailyBenchmarkRows_(summarySheet, spreadsheetId, updates, appends);
            updatedRowCount = updates.length;
            appendedRowCount = appends.length;
            finalPuzzleCount = lookup.existingDataRowCount + appends.length;
            wroteViaPreserveUpsert = true;
          }
        } else if (
          hasExactDailyBenchmarkHeaders_(readDailyBenchmarkHeaderRow_(summarySheet, spreadsheetId))
        ) {
          updatedRowCount = 0;
          appendedRowCount = 0;
          finalPuzzleCount = summaryLastRow - 1;
          wroteViaPreserveUpsert = true;
        }
      }

      if (!wroteViaPreserveUpsert) {
        const rows = rollup.records.map((rec) => buildDailyBenchmarkSheetRow_(rec));
        replaceSummarySheetTable_(
          doc,
          DAILY_BENCHMARKS_SHEET_NAME,
          DAILY_BENCHMARKS_HEADERS,
          rows,
          '#00f0ff'
        );
        finalPuzzleCount = rows.length;
        updatedRowCount = rows.length;
        appendedRowCount = 0;
      }

      writeDailyBenchmarkWatermark_(
        rollup.lastProcessedRow,
        rollup.boundaryFingerprint,
        rollup.generatedAt
      );
    }
  } finally {
    releaseSheetWriteLock_(lockHandle, 'Daily benchmark rollup');
  }

  if (watermarkConflict) {
    return {
      generatedAt: rollup.generatedAt,
      puzzleCount: finalPuzzleCount,
      skippedRows: rollup.skippedRows,
      skipped: true,
      reason: 'watermark_changed',
    };
  }

  if (rollup.partial || timer.isExpired()) {
    return {
      generatedAt: rollup.generatedAt,
      puzzleCount: finalPuzzleCount,
      skippedRows: rollup.skippedRows,
      partial: true,
      reason: 'time_budget_exceeded',
      elapsedMs: timer.elapsedMs(),
      watermark: rollup.lastProcessedRow,
    };
  }

  // Warm CacheService with only the bounded recent window per game in a single batched write
  const recentRecords = selectRecentBenchmarkRecords_(
    recordsToWarm,
    DAILY_BENCHMARKS_CACHE_WARM_RECENT_PER_GAME
  );
  if (recentRecords.length > 0) {
    const cacheEntries = {};
    for (let i = 0; i < recentRecords.length; i++) {
      const rec = recentRecords[i];
      const cacheKey = getDailyBenchmarkCacheKey_(rec.gameId, rec.puzzleNum);
      cacheEntries[cacheKey] = buildDailyBenchmarkResponse_(rec.gameId, rec.puzzleNum, rec);
    }
    safeCachePutAllJson_(cacheEntries, DAILY_BENCHMARKS_CACHE_TTL_SECONDS);
  }

  return {
    generatedAt: rollup.generatedAt,
    puzzleCount: finalPuzzleCount,
    skippedRows: rollup.skippedRows,
    partial: false,
    incremental: rollup.incremental,
    noOp: false,
    updatedRows: updatedRowCount,
    appendedRows: appendedRowCount,
    watermark: rollup.lastProcessedRow,
  };
}

/**
 * Operator recovery entrypoint: forces a full rebuild of Daily_Puzzle_Benchmarks
 * from Events row 2 and resets the persisted watermark metadata. Preserves historical
 * rows older than the retained Events window unless { destructiveReplace: true } is passed.
 */
function rebuildDailyBenchmarksFull(options) {
  const opts = options && typeof options === 'object' ? options : {};
  return runDailyBenchmarkRollup({
    forceFullScan: true,
    destructiveReplace: Boolean(opts.destructiveReplace),
  });
}

/**
 * Installs a 15-minute time-based trigger for runDailyBenchmarkRollup() if not already present.
 */
function installDailyBenchmarkRollupTrigger() {
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'runDailyBenchmarkRollup') {
      return { installed: false, reason: 'already_exists' };
    }
  }
  ScriptApp.newTrigger('runDailyBenchmarkRollup').timeBased().everyMinutes(15).create();
  return { installed: true };
}

/**
 * Parses a single Daily_Puzzle_Benchmarks row using a lowercase header index map.
 * Supports both the current 13-column layout and legacy 12-column rows without Slot Picks JSON.
 */
function parseDailyBenchmarkRow_(row, headerMap) {
  if (!Array.isArray(row)) {
    return null;
  }
  const scCol = headerMap['sample count'] !== undefined ? headerMap['sample count'] : 2;
  const wCol = headerMap['win count'] !== undefined ? headerMap['win count'] : 3;
  const ptCol = headerMap['partial count'] !== undefined ? headerMap['partial count'] : 4;
  const lCol = headerMap['loss count'] !== undefined ? headerMap['loss count'] : 5;
  const ssCol = headerMap['score sum'] !== undefined ? headerMap['score sum'] : 6;
  const msCol = headerMap['max score'] !== undefined ? headerMap['max score'] : 7;
  const stCol = headerMap['solve time sum'] !== undefined ? headerMap['solve time sum'] : 8;
  const stcCol = headerMap['solve time count'] !== undefined ? headerMap['solve time count'] : 9;
  const histCol =
    headerMap['score histogram json'] !== undefined ? headerMap['score histogram json'] : 10;
  const slotPicksJsonCol =
    headerMap['slot picks json'] !== undefined ? headerMap['slot picks json'] : -1;
  const updCol =
    headerMap['updated at'] !== undefined
      ? headerMap['updated at']
      : slotPicksJsonCol >= 0
        ? 12
        : 11;

  return {
    sampleCount: Number(row[scCol]) || 0,
    winCount: Number(row[wCol]) || 0,
    partialCount: Number(row[ptCol]) || 0,
    lossCount: Number(row[lCol]) || 0,
    scoreSum: Number(row[ssCol]) || 0,
    maxScore: Number(row[msCol]) || 0,
    solveTimeSum: Number(row[stCol]) || 0,
    solveTimeCount: Number(row[stcCol]) || 0,
    scoreHistogram: row[histCol],
    slotPicks: slotPicksJsonCol >= 0 ? row[slotPicksJsonCol] : null,
    updatedAt: row[updCol],
  };
}

/**
 * Returns true when a Daily_Puzzle_Benchmarks header map includes the required key columns.
 */
function hasValidDailyBenchmarkHeaders_(headerMap) {
  return (
    Boolean(headerMap) &&
    headerMap['game id'] !== undefined &&
    headerMap['puzzle number'] !== undefined
  );
}

/**
 * Two-step Sheets API v4 lookup for Daily_Puzzle_Benchmarks:
 * 1. batchGet row 1 headers and A2:B key columns (Game ID, Puzzle Number).
 * 2. On key match at rowNum, fetch only A<rowNum>:M<rowNum> via Values.get.
 * Returns { ok: true, record, emptySheet } on success or { ok: false } to trigger SpreadsheetApp fallback.
 */
function readDailyBenchmarkRecordViaSheetsV4_(spreadsheetId, gameId, puzzleNum) {
  try {
    const quotedSheet = "'" + DAILY_BENCHMARKS_SHEET_NAME + "'";
    const batch = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
      ranges: [quotedSheet + '!1:1', quotedSheet + '!A2:B'],
    });
    if (!batch || !Array.isArray(batch.valueRanges) || batch.valueRanges.length < 2) {
      return { ok: false };
    }

    const headerValues = Array.isArray(batch.valueRanges[0] && batch.valueRanges[0].values)
      ? batch.valueRanges[0].values
      : [];
    if (
      headerValues.length === 0 ||
      !Array.isArray(headerValues[0]) ||
      headerValues[0].length === 0
    ) {
      return { ok: true, record: null, emptySheet: true };
    }

    const headerRow = headerValues[0];
    const headerMap = buildHeaderIndexMap_(headerRow);
    if (!hasValidDailyBenchmarkHeaders_(headerMap)) {
      return { ok: true, record: null, emptySheet: true };
    }
    const gCol = headerMap['game id'];
    const pCol = headerMap['puzzle number'];
    if (gCol !== 0 || pCol !== 1) {
      return { ok: false };
    }

    const keyRows = Array.isArray(batch.valueRanges[1] && batch.valueRanges[1].values)
      ? batch.valueRanges[1].values
      : [];
    if (keyRows.length === 0) {
      return { ok: true, record: null, emptySheet: true };
    }
    let matchedRowNum = -1;
    for (let i = 0; i < keyRows.length; i++) {
      const keyRow = keyRows[i];
      if (!Array.isArray(keyRow)) continue;
      const rowGame = String(keyRow[0] || '')
        .trim()
        .toLowerCase();
      const rowPuzzle = parseInt(String(keyRow[1] || '').trim(), 10);
      if (rowGame === gameId && rowPuzzle === puzzleNum) {
        matchedRowNum = i + 2;
        break;
      }
    }
    if (matchedRowNum < 2) {
      return { ok: true, record: null, emptySheet: false };
    }

    const endColLetter = columnIndexToA1Letter_(
      Math.max(DAILY_BENCHMARKS_HEADERS.length, headerRow.length) - 1
    );
    const rowRes = Sheets.Spreadsheets.Values.get(
      spreadsheetId,
      quotedSheet + '!A' + matchedRowNum + ':' + endColLetter + matchedRowNum
    );
    const rowValues = rowRes && Array.isArray(rowRes.values) ? rowRes.values : [];
    if (rowValues.length === 0 || !Array.isArray(rowValues[0])) {
      return { ok: true, record: null, emptySheet: true };
    }

    return {
      ok: true,
      record: parseDailyBenchmarkRow_(rowValues[0], headerMap),
      emptySheet: false,
    };
  } catch (sheetsReadErr) {
    console.warn(
      'Sheets v4 lookup failed for Daily_Puzzle_Benchmarks (' +
        gameId +
        ' #' +
        puzzleNum +
        '); falling back to SpreadsheetApp:',
      sheetsReadErr
    );
    return { ok: false };
  }
}

/**
 * Targeted SpreadsheetApp fallback for Daily_Puzzle_Benchmarks:
 * Reads header row 1 and key columns via getRange, then fetches only the single matched row.
 * Falls back to getDataRange() only for minimal sheet objects lacking getRange/getLastRow.
 * Returns { record, emptySheet } where emptySheet is true when the existing sheet is blank or headerless.
 */
function readDailyBenchmarkRecordFromSheet_(sheet, gameId, puzzleNum) {
  if (!sheet) {
    return { record: null, emptySheet: false };
  }

  if (typeof sheet.getRange === 'function' && typeof sheet.getLastRow === 'function') {
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) {
      return { record: null, emptySheet: true };
    }
    const lastCol =
      typeof sheet.getLastColumn === 'function'
        ? sheet.getLastColumn()
        : DAILY_BENCHMARKS_HEADERS.length;
    const numCols = Math.max(2, lastCol || DAILY_BENCHMARKS_HEADERS.length);
    const headerGrid = sheet.getRange(1, 1, 1, numCols).getValues();
    const headerRow =
      Array.isArray(headerGrid) && Array.isArray(headerGrid[0]) ? headerGrid[0] : [];
    const headerMap = buildHeaderIndexMap_(headerRow);
    if (!hasValidDailyBenchmarkHeaders_(headerMap)) {
      return { record: null, emptySheet: true };
    }
    const gCol = headerMap['game id'];
    const pCol = headerMap['puzzle number'];

    const dataRowCount = lastRow - 1;
    let matchedRowNum = -1;
    if (gCol === 0 && pCol === 1) {
      const keyRows = sheet.getRange(2, 1, dataRowCount, 2).getValues();
      for (let i = 0; i < keyRows.length; i++) {
        const keyRow = keyRows[i];
        if (!Array.isArray(keyRow)) continue;
        const rowGame = String(keyRow[0] || '')
          .trim()
          .toLowerCase();
        const rowPuzzle = parseInt(String(keyRow[1] || '').trim(), 10);
        if (rowGame === gameId && rowPuzzle === puzzleNum) {
          matchedRowNum = i + 2;
          break;
        }
      }
    } else {
      const gameColVals = sheet.getRange(2, gCol + 1, dataRowCount, 1).getValues();
      const puzzleColVals = sheet.getRange(2, pCol + 1, dataRowCount, 1).getValues();
      for (let i = 0; i < dataRowCount; i++) {
        const rowGame = String((gameColVals[i] && gameColVals[i][0]) || '')
          .trim()
          .toLowerCase();
        const rowPuzzle = parseInt(
          String((puzzleColVals[i] && puzzleColVals[i][0]) || '').trim(),
          10
        );
        if (rowGame === gameId && rowPuzzle === puzzleNum) {
          matchedRowNum = i + 2;
          break;
        }
      }
    }

    if (matchedRowNum < 2) {
      return { record: null, emptySheet: false };
    }

    const matchedGrid = sheet.getRange(matchedRowNum, 1, 1, numCols).getValues();
    const matchedRow =
      Array.isArray(matchedGrid) && Array.isArray(matchedGrid[0]) ? matchedGrid[0] : null;
    return {
      record: matchedRow ? parseDailyBenchmarkRow_(matchedRow, headerMap) : null,
      emptySheet: !matchedRow,
    };
  }

  if (typeof sheet.getDataRange === 'function') {
    const data = sheet.getDataRange().getValues();
    if (!Array.isArray(data) || data.length < 2) {
      return { record: null, emptySheet: true };
    }
    const headerMap = buildHeaderIndexMap_(data[0]);
    if (!hasValidDailyBenchmarkHeaders_(headerMap)) {
      return { record: null, emptySheet: true };
    }
    const gCol = headerMap['game id'];
    const pCol = headerMap['puzzle number'];

    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const rowGame = String(row[gCol] || '')
        .trim()
        .toLowerCase();
      const rowPuzzle = parseInt(String(row[pCol] || '').trim(), 10);
      if (rowGame === gameId && rowPuzzle === puzzleNum) {
        return { record: parseDailyBenchmarkRow_(row, headerMap), emptySheet: false };
      }
    }
    return { record: null, emptySheet: false };
  }

  return { record: null, emptySheet: true };
}

/**
 * Handles doGet?action=get_daily_benchmarks&gameId=...&puzzleNum=...
 * Reads from ScriptCache (20-min TTL), falls back to Daily_Puzzle_Benchmarks via
 * two-step Sheets v4 lookup (or targeted SpreadsheetApp getRange), and returns
 * ready: false when sampleCount < 20.
 */
function handleGetDailyBenchmarks_(params) {
  const gameId = String((params && params.gameId) || '')
    .trim()
    .toLowerCase();
  const rawPuzzleNum = String((params && params.puzzleNum) || '').trim();
  const puzzleNum = /^\d+$/.test(rawPuzzleNum) ? parseInt(rawPuzzleNum, 10) : NaN;

  if (!isValidBenchmarkGameId_(gameId)) {
    return jsonResponse_({
      status: 'error',
      message: 'Invalid gameId',
    });
  }
  if (
    !Number.isInteger(puzzleNum) ||
    puzzleNum < 1 ||
    puzzleNum > DAILY_BENCHMARKS_MAX_PUZZLE_NUM
  ) {
    return jsonResponse_({
      status: 'error',
      message: 'Invalid puzzleNum',
    });
  }

  const cacheKey = getDailyBenchmarkCacheKey_(gameId, puzzleNum);
  const cached = safeCacheGetJson_(cacheKey);
  if (cached && typeof cached === 'object' && cached.status === 'success') {
    return jsonResponse_(cached);
  }

  const rl = checkOpenChallengeRateLimit_('get_daily_benchmarks', params && params.participantId);
  if (!rl.allowed) {
    return buildOpenChallengeRateLimitResponse_(rl);
  }

  let matchedRecord = null;
  let emptySheetRead = false;
  let resolvedViaSheetsV4 = false;
  const persistedSpreadsheetId = getPersistedSpreadsheetId_();
  if (
    persistedSpreadsheetId &&
    hasSheetsValuesMethod_('batchGet') &&
    hasSheetsValuesMethod_('get')
  ) {
    const v4Result = readDailyBenchmarkRecordViaSheetsV4_(
      persistedSpreadsheetId,
      gameId,
      puzzleNum
    );
    if (v4Result && v4Result.ok) {
      matchedRecord = v4Result.record;
      emptySheetRead = Boolean(v4Result.emptySheet);
      resolvedViaSheetsV4 = true;
    }
  }

  if (!resolvedViaSheetsV4) {
    const doc = getActiveSpreadsheetAndPersistId_();
    const sheet = doc ? doc.getSheetByName(DAILY_BENCHMARKS_SHEET_NAME) : null;
    const sheetResult = readDailyBenchmarkRecordFromSheet_(sheet, gameId, puzzleNum);
    matchedRecord = sheetResult ? sheetResult.record : null;
    emptySheetRead = Boolean(sheetResult && sheetResult.emptySheet);
  }

  const responsePayload = buildDailyBenchmarkResponse_(gameId, puzzleNum, matchedRecord);
  if (!emptySheetRead) {
    safeCachePutJson_(cacheKey, responsePayload, DAILY_BENCHMARKS_CACHE_TTL_SECONDS);
  }
  return jsonResponse_(responsePayload);
}

/**
 * Audits total workbook cell allocation across all tabs by summing getMaxRows() * getMaxColumns().
 * Emits a structured console.warn payload when usage exceeds WORKBOOK_CELL_BUDGET_WARN_THRESHOLD (7,000,000).
 */
function auditWorkbookCellBudget_(doc) {
  const threshold = WORKBOOK_CELL_BUDGET_WARN_THRESHOLD;
  if (!doc || typeof doc.getSheets !== 'function') {
    return {
      totalCells: 0,
      threshold: threshold,
      overBudget: false,
      sheetCount: 0,
      bySheet: [],
    };
  }
  const sheets = doc.getSheets() || [];
  let totalCells = 0;
  const bySheet = [];
  for (let i = 0; i < sheets.length; i++) {
    const s = sheets[i];
    if (!s) continue;
    const name = typeof s.getName === 'function' ? s.getName() : 'Sheet_' + i;
    const maxRows =
      typeof s.getMaxRows === 'function'
        ? s.getMaxRows()
        : typeof s.getLastRow === 'function'
          ? s.getLastRow()
          : 0;
    const maxCols =
      typeof s.getMaxColumns === 'function'
        ? s.getMaxColumns()
        : typeof s.getLastColumn === 'function'
          ? s.getLastColumn()
          : 0;
    const cells = Math.max(0, Number(maxRows) || 0) * Math.max(0, Number(maxCols) || 0);
    totalCells += cells;
    bySheet.push({
      name: name,
      maxRows: Math.max(0, Number(maxRows) || 0),
      maxCols: Math.max(0, Number(maxCols) || 0),
      cells: cells,
    });
  }
  const overBudget = totalCells > threshold;
  if (overBudget) {
    console.warn(
      JSON.stringify({
        event: 'workbook_cell_budget_warning',
        totalCells: totalCells,
        threshold: threshold,
        sheetCount: bySheet.length,
        topSheets: bySheet
          .slice()
          .sort((a, b) => b.cells - a.cells)
          .slice(0, 5),
      })
    );
  }
  return {
    totalCells: totalCells,
    threshold: threshold,
    overBudget: overBudget,
    sheetCount: bySheet.length,
    bySheet: bySheet,
  };
}

/**
 * Builds the standardized result envelope returned by retention pruner helpers.
 */
function buildRetentionPruneResult_(tabName, ttlFields, overrides) {
  return Object.assign(
    { tab: tabName },
    ttlFields || {},
    {
      prunedRows: 0,
      remainingRows: 0,
      skipped: false,
      partial: false,
    },
    overrides || {}
  );
}

/**
 * Compacts a sheet in place by rewriting kept rows starting at row 2 (sanitized)
 * and deleting the trailing pruned row count.
 */
function compactKeptRows_(sheet, keptRows, prunedRows, numCols) {
  if (keptRows.length > 0) {
    sheet.getRange(2, 1, keptRows.length, numCols).setValues(keptRows.map(sanitizeRow));
  }
  sheet.deleteRows(2 + keptRows.length, prunedRows);
}

/**
 * Runs a retention prune callback under the standard empty-sheet check, pre-lock timer guard,
 * write lock acquisition/release lifecycle, optional maintenance write-freeze, and post-lock
 * onPruned hook (fired only after lock release on non-skipped prunes with prunedRows > 0).
 */
function runLockedRetentionPrune_(options, workFn) {
  const doc = options.doc;
  const tabName = options.tabName;
  const ttlFields = options.ttlFields;
  const timer = options.timer;
  const makeResult = (overrides) => buildRetentionPruneResult_(tabName, ttlFields, overrides);

  const sheet = doc ? doc.getSheetByName(tabName) : null;
  if (!sheet || sheet.getLastRow() < 2) {
    return makeResult();
  }
  if (timer && timer.isExpired()) {
    return makeResult({
      remainingRows: Math.max(0, sheet.getLastRow() - 1),
      skipped: true,
      partial: true,
      reason: 'time_budget_exceeded',
    });
  }

  const lockHandle = acquireSheetWriteLock_(OPEN_CHALLENGE_LOCK_TIMEOUT_MS);
  if (!lockHandle.acquired) {
    return makeResult({
      remainingRows: Math.max(0, sheet.getLastRow() - 1),
      skipped: true,
      partial: false,
      reason: 'lock_timeout',
    });
  }

  const contextLabel = tabName + ' retention prune';
  let result;
  try {
    const runBody = () => {
      const lastRow = sheet.getLastRow();
      if (lastRow < 2) {
        return makeResult();
      }
      return workFn({
        sheet: sheet,
        lastRow: lastRow,
        makeResult: makeResult,
      });
    };

    if (typeof options.beforeFreeze === 'function') {
      const preResult = options.beforeFreeze({ sheet: sheet, makeResult: makeResult });
      if (preResult) {
        return preResult;
      }
    }

    if (options.writeFreezeReason) {
      result = withSheetMaintenanceWriteFreeze_(tabName, runBody, {
        reason: options.writeFreezeReason,
        timer: timer,
        flushLabel: contextLabel,
      });
    } else {
      result = runBody();
    }
  } finally {
    releaseSheetWriteLock_(lockHandle, contextLabel);
  }

  if (
    result &&
    !result.skipped &&
    result.prunedRows > 0 &&
    typeof options.onPruned === 'function'
  ) {
    options.onPruned();
  }

  return result;
}

/**
 * Shared full-sheet retention pruner for tabs compacted in place via
 * getDataRange -> predicate filter -> setValues + deleteRows.
 */
function pruneFullSheetRetentionTab_(options) {
  return runLockedRetentionPrune_(
    {
      doc: options.doc,
      tabName: options.tabName,
      ttlFields: options.ttlFields,
      timer: options.timer,
      writeFreezeReason: options.writeFreezeReason,
      onPruned: options.onPruned,
    },
    ({ sheet, makeResult }) => {
      const data = sheet.getDataRange().getValues();
      if (!Array.isArray(data) || data.length <= 1) {
        return makeResult();
      }
      const headerRow = data[0] || [];
      const numCols = headerRow.length || options.fallbackNumCols || 1;
      const headerMap = buildHeaderIndexMap_(headerRow);
      const shouldPruneRow = options.createRowPredicate(headerMap);

      const keptRows = [];
      let prunedRows = 0;
      for (let i = 1; i < data.length; i++) {
        if (options.timer && options.timer.isExpired()) {
          return makeResult({
            remainingRows: data.length - 1,
            skipped: true,
            partial: true,
            reason: 'time_budget_exceeded',
          });
        }
        const row = data[i];
        if (shouldPruneRow(row)) {
          prunedRows += 1;
        } else {
          keptRows.push(row);
        }
      }

      if (prunedRows > 0) {
        if (options.timer && options.timer.isExpired()) {
          return makeResult({
            remainingRows: data.length - 1,
            skipped: true,
            partial: true,
            reason: 'time_budget_exceeded',
          });
        }
        compactKeptRows_(sheet, keptRows, prunedRows, numCols);
      }

      return makeResult({
        prunedRows: prunedRows,
        remainingRows: keptRows.length,
      });
    }
  );
}

/**
 * Prunes expired rows from the Events tab strictly within rows already consumed by BOTH
 * Daily Benchmark and Outreach Attribution rollups, then shifts both watermarks atomically
 * inside the same write lock.
 */
function pruneEventsRetentionTab_(doc, nowMs, timer) {
  const ttlDays = getRetentionTtlDays_(RETENTION_TTL_PROP_KEYS.events, EVENTS_RETENTION_TTL_DAYS);
  const cutoffMs = nowMs - ttlDays * 86400 * 1000;
  let benchmarkWatermark = null;
  let outreachWatermark = null;

  return runLockedRetentionPrune_(
    {
      doc: doc,
      tabName: 'Events',
      ttlFields: { ttlDays: ttlDays },
      timer: timer,
      writeFreezeReason: 'pruneEventsRetentionTab_',
      beforeFreeze: ({ sheet, makeResult }) => {
        benchmarkWatermark = readEventsWatermark_(BENCHMARK_ROLLUP_EVENTS_WATERMARK_PROP_KEY);
        outreachWatermark = readEventsWatermark_(OUTREACH_ROLLUP_EVENTS_WATERMARK_PROP_KEY);
        if (benchmarkWatermark === null || outreachWatermark === null) {
          return makeResult({
            remainingRows: Math.max(0, sheet.getLastRow() - 1),
            skipped: true,
            partial: false,
            reason: 'missing_rollup_watermark',
          });
        }
        return null;
      },
    },
    ({ sheet, lastRow, makeResult }) => {
      const watermarkFields = {
        benchmarkWatermark: benchmarkWatermark,
        outreachWatermark: outreachWatermark,
      };
      const safeMaxPrunableRow = Math.min(benchmarkWatermark, outreachWatermark, lastRow);
      if (safeMaxPrunableRow < 2) {
        return makeResult(Object.assign({ remainingRows: lastRow - 1 }, watermarkFields));
      }

      const lastCol = typeof sheet.getLastColumn === 'function' ? sheet.getLastColumn() : 1;
      const headerRow = lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] || [] : [];
      const headerMap = buildHeaderIndexMap_(headerRow);
      const tsColIdx = headerMap['timestamp'] !== undefined ? headerMap['timestamp'] : 0;

      const candidateCount = safeMaxPrunableRow - 1;
      const tsValues = sheet.getRange(2, tsColIdx + 1, candidateCount, 1).getValues();
      const expiredFlags = new Array(candidateCount);
      let expiredCount = 0;
      let sawKept = false;
      let isContiguousPrefix = true;

      for (let i = 0; i < candidateCount; i++) {
        if (timer && timer.isExpired()) {
          return makeResult(
            Object.assign(
              {
                remainingRows: lastRow - 1,
                skipped: true,
                partial: true,
                reason: 'time_budget_exceeded',
              },
              watermarkFields
            )
          );
        }
        const rawTs = tsValues[i] ? tsValues[i][0] : '';
        const tsMs = parseSheetTimestampMs_(rawTs);
        const isExpired = Number.isFinite(tsMs) && tsMs < cutoffMs;
        expiredFlags[i] = isExpired;
        if (isExpired) {
          expiredCount += 1;
          if (sawKept) {
            isContiguousPrefix = false;
          }
        } else {
          sawKept = true;
        }
      }

      if (expiredCount === 0) {
        return makeResult(Object.assign({ remainingRows: lastRow - 1 }, watermarkFields));
      }

      if (timer && timer.isExpired()) {
        return makeResult(
          Object.assign(
            {
              remainingRows: lastRow - 1,
              skipped: true,
              partial: true,
              reason: 'time_budget_exceeded',
            },
            watermarkFields
          )
        );
      }

      const deletedRowNumbers = [];
      for (let i = 0; i < candidateCount; i++) {
        if (expiredFlags[i]) {
          deletedRowNumbers.push(i + 2);
        }
      }

      let keptRows = null;
      if (!isContiguousPrefix) {
        const candidateRows = sheet.getRange(2, 1, candidateCount, lastCol).getValues();
        keptRows = [];
        for (let i = 0; i < candidateCount; i++) {
          if (!expiredFlags[i]) {
            keptRows.push(candidateRows[i]);
          }
        }
      }

      const deletionResult = compactAndDeleteEventsRowsWithWatermarkShift_(doc, sheet, {
        headerMap: headerMap,
        numCols: lastCol,
        deletedRowNumbers: deletedRowNumbers,
        keptRows: keptRows,
        isContiguousPrefix: isContiguousPrefix,
        flushLabel: 'Events retention prune',
        benchmarkWatermark: benchmarkWatermark,
        outreachWatermark: outreachWatermark,
      });

      return makeResult({
        prunedRows: deletionResult.deletedCount,
        remainingRows: Math.max(0, lastRow - 1 - deletionResult.deletedCount),
        benchmarkWatermark: deletionResult.benchmarkWatermark,
        outreachWatermark: deletionResult.outreachWatermark,
      });
    }
  );
}

/**
 * Prunes expired rows from a simple timestamp-based append-only tab (VAR Reviews, Feedback,
 * Puzzle Audits) under acquireSheetWriteLock_ using batched setValues + deleteRows compaction.
 */
function pruneSimpleTimestampRetentionTab_(doc, tabName, propKey, defaultTtlDays, nowMs, timer) {
  const ttlDays = getRetentionTtlDays_(propKey, defaultTtlDays);
  const cutoffMs = nowMs - ttlDays * 86400 * 1000;
  return pruneFullSheetRetentionTab_({
    doc: doc,
    tabName: tabName,
    ttlFields: { ttlDays: ttlDays },
    timer: timer,
    writeFreezeReason: 'pruneSimpleTimestampRetentionTab_',
    createRowPredicate: (headerMap) => {
      const tsColIdx = headerMap['timestamp'] !== undefined ? headerMap['timestamp'] : 0;
      return (row) => {
        const tsMs = parseSheetTimestampMs_(row[tsColIdx]);
        return Number.isFinite(tsMs) && tsMs < cutoffMs;
      };
    },
  });
}

/**
 * Status-aware retention pruning for Puzzle Overrides and Puzzle Review.
 * Preserves ALL Pending rows and active/unapplied Approved rows.
 * Prunes Rejected rows older than rejectedTtlDays and Approved rows whose Applied Date is
 * older than approvedGraceMs + approvedTtlDays.
 */
function pruneStatusAwareRetentionTab_(doc, config, nowMs, timer) {
  const rejectedTtlDays = getRetentionTtlDays_(
    config.rejectedPropKey,
    config.defaultRejectedTtlDays
  );
  const approvedTtlDays = getRetentionTtlDays_(
    config.approvedPropKey,
    config.defaultApprovedTtlDays
  );
  const rejectedCutoffMs = nowMs - rejectedTtlDays * 86400 * 1000;
  const approvedCutoffMs = nowMs - ((config.approvedGraceMs || 0) + approvedTtlDays * 86400 * 1000);

  return pruneFullSheetRetentionTab_({
    doc: doc,
    tabName: config.tabName,
    ttlFields: {
      rejectedTtlDays: rejectedTtlDays,
      approvedTtlDays: approvedTtlDays,
    },
    timer: timer,
    fallbackNumCols: config.fallbackNumCols,
    onPruned: config.onPruned,
    createRowPredicate: (headerMap) => {
      const tsColIdx = headerMap['timestamp'] !== undefined ? headerMap['timestamp'] : 0;
      let statusColIdx = config.fallbackStatusCol;
      for (let s = 0; s < config.statusHeaderNames.length; s++) {
        if (headerMap[config.statusHeaderNames[s]] !== undefined) {
          statusColIdx = headerMap[config.statusHeaderNames[s]];
          break;
        }
      }
      const appliedColIdx =
        headerMap['applied date'] !== undefined
          ? headerMap['applied date']
          : config.fallbackAppliedCol;

      return (row) => {
        const status = String(unquoteSheetCell_(row[statusColIdx]) || '')
          .trim()
          .toLowerCase();
        if (status === 'rejected') {
          const tsMs = parseSheetTimestampMs_(row[tsColIdx]);
          return Number.isFinite(tsMs) && tsMs < rejectedCutoffMs;
        }
        if (status === 'approved') {
          const rawAppliedDate =
            appliedColIdx >= 0 && appliedColIdx < row.length ? row[appliedColIdx] : '';
          return isOverrideAppliedExpired_(rawAppliedDate, approvedCutoffMs);
        }
        // Pending and any unrecognized/empty status rows are always preserved
        return false;
      };
    },
  });
}

/**
 * Scheduled daily retention job: enforces rolling TTL policies across all six unbounded
 * workbook tabs (Events, VAR Reviews, Feedback, Puzzle Audits, Puzzle Overrides, Puzzle Review),
 * audits total workbook cell usage against the 7,000,000-cell warning threshold, and exits
 * cleanly with partial: true if the 270-second execution time guard is reached.
 */
function pruneExpiredRetentionTabs(nowMsOverride) {
  const timer = createExecutionTimer_();
  const nowMs =
    typeof nowMsOverride === 'number' && Number.isFinite(nowMsOverride)
      ? nowMsOverride
      : Date.now();
  const doc = getActiveSpreadsheetAndPersistId_();

  const tabs = {};
  const completedTabs = [];
  const skippedTabs = [];
  let totalPrunedRows = 0;
  let partial = false;

  const tasks = [
    {
      name: 'Events',
      run: () => pruneEventsRetentionTab_(doc, nowMs, timer),
    },
    {
      name: 'VAR Reviews',
      run: () =>
        pruneSimpleTimestampRetentionTab_(
          doc,
          'VAR Reviews',
          RETENTION_TTL_PROP_KEYS.varReviews,
          VAR_REVIEWS_RETENTION_TTL_DAYS,
          nowMs,
          timer
        ),
    },
    {
      name: 'Feedback',
      run: () =>
        pruneSimpleTimestampRetentionTab_(
          doc,
          'Feedback',
          RETENTION_TTL_PROP_KEYS.feedback,
          FEEDBACK_RETENTION_TTL_DAYS,
          nowMs,
          timer
        ),
    },
    {
      name: 'Puzzle Audits',
      run: () =>
        pruneSimpleTimestampRetentionTab_(
          doc,
          'Puzzle Audits',
          RETENTION_TTL_PROP_KEYS.puzzleAudits,
          PUZZLE_AUDITS_RETENTION_TTL_DAYS,
          nowMs,
          timer
        ),
    },
    {
      name: 'Puzzle Overrides',
      run: () =>
        pruneStatusAwareRetentionTab_(
          doc,
          {
            tabName: 'Puzzle Overrides',
            rejectedPropKey: RETENTION_TTL_PROP_KEYS.puzzleOverridesRejected,
            defaultRejectedTtlDays: PUZZLE_OVERRIDES_REJECTED_TTL_DAYS,
            approvedPropKey: RETENTION_TTL_PROP_KEYS.puzzleOverridesApproved,
            defaultApprovedTtlDays: PUZZLE_OVERRIDES_APPROVED_TTL_DAYS,
            approvedGraceMs: OVERRIDES_APPLIED_GRACE_MS,
            statusHeaderNames: ['status'],
            fallbackStatusCol: 11,
            fallbackAppliedCol: 20,
            fallbackNumCols: PUZZLE_OVERRIDES_HEADERS.length,
            onPruned: () => {
              invalidateOverridesCache_();
              invalidateApprovedOverridesCache_();
              safeCacheRemoveKeys_([OVERRIDE_KEYS_CACHE_KEY]);
            },
          },
          nowMs,
          timer
        ),
    },
    {
      name: 'Puzzle Review',
      run: () =>
        pruneStatusAwareRetentionTab_(
          doc,
          {
            tabName: 'Puzzle Review',
            rejectedPropKey: RETENTION_TTL_PROP_KEYS.puzzleReviewRejected,
            defaultRejectedTtlDays: PUZZLE_REVIEW_REJECTED_TTL_DAYS,
            approvedPropKey: RETENTION_TTL_PROP_KEYS.puzzleReviewApproved,
            defaultApprovedTtlDays: PUZZLE_REVIEW_APPROVED_TTL_DAYS,
            approvedGraceMs: 0,
            statusHeaderNames: ['status (action)', 'status'],
            fallbackStatusCol: 8,
            fallbackAppliedCol: 9,
            fallbackNumCols: 10,
            onPruned: () => {
              invalidateApprovedReviewsCache_();
            },
          },
          nowMs,
          timer
        ),
    },
  ];

  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i];
    if (partial || timer.isExpired()) {
      partial = true;
      skippedTabs.push(task.name);
      tabs[task.name] = {
        tab: task.name,
        prunedRows: 0,
        skipped: true,
        partial: true,
        reason: 'time_budget_exceeded',
      };
      continue;
    }
    const res = task.run();
    tabs[task.name] = res;
    totalPrunedRows += res.prunedRows || 0;
    if (res.partial) {
      partial = true;
      skippedTabs.push(task.name);
    } else {
      completedTabs.push(task.name);
    }
  }

  const cellBudget = auditWorkbookCellBudget_(doc);

  const result = {
    nowIso: new Date(nowMs).toISOString(),
    totalPrunedRows: totalPrunedRows,
    tabs: tabs,
    completedTabs: completedTabs,
    skippedTabs: skippedTabs,
    cellBudget: cellBudget,
    partial: partial,
    elapsedMs: timer.elapsedMs(),
  };
  if (partial) {
    result.reason = 'time_budget_exceeded';
  }
  return result;
}

/**
 * Installs a daily time-based trigger for pruneExpiredRetentionTabs() if not already present.
 */
function installRetentionPruneTrigger() {
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'pruneExpiredRetentionTabs') {
      return { installed: false, reason: 'already_exists' };
    }
  }
  ScriptApp.newTrigger('pruneExpiredRetentionTabs').timeBased().everyDays(1).atHour(5).create();
  return { installed: true };
}

/**
 * Adds a custom Playmaker Analytics menu to the spreadsheet UI so operators can
 * run or schedule the daily outreach attribution rollup, daily community benchmark rollup,
 * Open Challenge pruning, Daily Leaderboard pruning, and rolling TTL retention compaction
 * without opening the script editor.
 */
function onOpen() {
  try {
    const ui = SpreadsheetApp.getUi();
    ui.createMenu('Playmaker Analytics')
      .addItem('Run Outreach Attribution Rollup Now', 'runOutreachAttributionRollup')
      .addItem('Install Daily Outreach Rollup Trigger (03:00)', 'installOutreachRollupTrigger')
      .addItem('Run Daily Benchmark Rollup Now', 'runDailyBenchmarkRollup')
      .addItem('Rebuild Daily Benchmarks (Full)', 'rebuildDailyBenchmarksFull')
      .addItem('Install 15-Min Daily Benchmark Trigger', 'installDailyBenchmarkRollupTrigger')
      .addItem('Prune Expired Open Challenges Now', 'pruneExpiredOpenChallenges')
      .addItem(
        'Install Daily Open Challenge Prune Trigger (04:00)',
        'installOpenChallengePruneTrigger'
      )
      .addItem('Prune Expired Daily Leaderboard Now', 'pruneExpiredDailyLeaderboardEntries')
      .addItem(
        'Install Daily Leaderboard Prune Trigger (04:00)',
        'installDailyLeaderboardPruneTrigger'
      )
      .addItem('Prune Expired Retention Tabs Now', 'pruneExpiredRetentionTabs')
      .addItem('Install Daily Retention Prune Trigger (05:00)', 'installRetentionPruneTrigger')
      .addToUi();
  } catch (err) {
    Logger.log('onOpen menu skipped (no UI context): ' + err);
  }
}

// ──────────────────────────────────────────────────────────────────────────
// Open Challenge Multi-Player Persistence (Google Sheets + CacheService)
// ──────────────────────────────────────────────────────────────────────────

function acquireOpenChallengeDocumentLock_(timeoutMs) {
  const waitMs =
    typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : OPEN_CHALLENGE_LOCK_TIMEOUT_MS;
  return acquireSheetWriteLock_(waitMs);
}

function releaseOpenChallengeLock_(lockHandle) {
  releaseSheetWriteLock_(lockHandle, 'Open Challenge document');
}

function getOpenChallengeGameRules_(gameId) {
  const normalized = String(gameId || '')
    .trim()
    .toLowerCase();
  if (!normalized || !Object.prototype.hasOwnProperty.call(OPEN_CHALLENGE_GAME_RULES, normalized)) {
    return null;
  }
  return OPEN_CHALLENGE_GAME_RULES[normalized];
}

function validateOpenChallengePuzzleUrl_(raw) {
  if (raw === undefined || raw === null) {
    return { valid: true, url: '' };
  }
  const trimmed = String(raw).trim().slice(0, 300);
  if (!trimmed) {
    return { valid: true, url: '' };
  }
  // Restrict to exact https://playmaker.best or https://www.playmaker.best hosts (no ports, userinfo, or control chars)
  // eslint-disable-next-line no-control-regex
  const match = /^https:\/\/(www\.)?playmaker\.best([/?][^\s\u0000-\u001F\u007F]*)?$/i.exec(
    trimmed
  );
  if (!match) {
    return { valid: false, url: '' };
  }
  const lowerPath = (match[2] || '').toLowerCase();
  if (lowerPath.indexOf('/templates/') !== -1 || lowerPath.indexOf('_template.html') !== -1) {
    return { valid: false, url: '' };
  }
  return { valid: true, url: trimmed };
}

function checkOpenChallengeRateLimit_(action, participantId) {
  const limits = OPEN_CHALLENGE_RATE_LIMITS[action];
  if (!limits) {
    return { allowed: true };
  }
  const failClosed = { allowed: false, scope: 'error', retryAfterSec: 60 };
  let lock = null;
  let lockAcquired = false;
  try {
    if (
      typeof CacheService === 'undefined' ||
      !CacheService ||
      typeof CacheService.getScriptCache !== 'function'
    ) {
      return failClosed;
    }
    if (typeof LockService === 'undefined' || !LockService) {
      return failClosed;
    }

    const cache = CacheService.getScriptCache();
    const canReadCache = Boolean(
      cache && (typeof cache.getAll === 'function' || typeof cache.get === 'function')
    );
    const canWriteCache = Boolean(
      cache && (typeof cache.putAll === 'function' || typeof cache.put === 'function')
    );
    if (!canReadCache || !canWriteCache) {
      return failClosed;
    }

    if (typeof LockService.getScriptLock === 'function') {
      lock = LockService.getScriptLock();
    }
    if (
      !lock ||
      typeof lock.tryLock !== 'function' ||
      !lock.tryLock(OPEN_CHALLENGE_RATE_LIMIT_LOCK_TIMEOUT_MS)
    ) {
      return failClosed;
    }
    lockAcquired = true;

    const nowMs = Date.now();
    const minuteBucket = Math.floor(nowMs / 60000);
    const retryAfterSec = Math.max(1, 60 - Math.floor((nowMs % 60000) / 1000));
    const actorKey = sanitizeOpenChallengeParticipantId_(participantId) || 'anon';
    const participantKey =
      OPEN_CHALLENGE_RATE_LIMIT_PREFIX + 'p_' + action + '_' + minuteBucket + '_' + actorKey;
    const globalKey = OPEN_CHALLENGE_RATE_LIMIT_PREFIX + 'g_' + action + '_' + minuteBucket;

    let participantRaw;
    let globalRaw;
    if (typeof cache.getAll === 'function') {
      const cachedValues = cache.getAll([participantKey, globalKey]);
      if (!cachedValues || typeof cachedValues !== 'object') {
        return failClosed;
      }
      participantRaw = cachedValues[participantKey];
      globalRaw = cachedValues[globalKey];
    } else {
      participantRaw = cache.get(participantKey);
      globalRaw = cache.get(globalKey);
    }

    const participantCount = parseNonNegativeIntStrict_(participantRaw);
    const globalCount = parseNonNegativeIntStrict_(globalRaw);
    if (isNaN(participantCount) || isNaN(globalCount)) {
      return failClosed;
    }

    if (participantCount >= limits.participantMaxPerMin) {
      return { allowed: false, scope: 'participant', retryAfterSec: retryAfterSec };
    }
    if (globalCount >= limits.globalMaxPerMin) {
      return { allowed: false, scope: 'global', retryAfterSec: retryAfterSec };
    }

    const nextParticipant = String(participantCount + 1);
    const nextGlobal = String(globalCount + 1);
    if (typeof cache.putAll === 'function') {
      const updates = {};
      updates[participantKey] = nextParticipant;
      updates[globalKey] = nextGlobal;
      cache.putAll(updates, OPEN_CHALLENGE_RATE_LIMIT_WINDOW_SECONDS);
    } else {
      cache.put(participantKey, nextParticipant, OPEN_CHALLENGE_RATE_LIMIT_WINDOW_SECONDS);
      cache.put(globalKey, nextGlobal, OPEN_CHALLENGE_RATE_LIMIT_WINDOW_SECONDS);
    }
    return { allowed: true };
  } catch (err) {
    console.warn('Open Challenge rate limit check failed closed for ' + action + ':', err);
    return failClosed;
  } finally {
    if (lock && lockAcquired && typeof lock.releaseLock === 'function') {
      try {
        lock.releaseLock();
      } catch (releaseErr) {
        console.warn('Open Challenge rate limit lock release failed:', releaseErr);
      }
    }
  }
}

function buildOpenChallengeRateLimitResponse_(rl) {
  return jsonResponse_({
    status: 'rate_limited',
    message: 'Too many requests, please retry shortly',
    scope: rl && rl.scope ? rl.scope : 'global',
    retryAfterSec: rl && rl.retryAfterSec ? rl.retryAfterSec : 60,
  });
}

function sanitizeOpenChallengeName_(raw) {
  if (raw === undefined || raw === null) return '';
  return (
    String(raw)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 16)
      .trim()
  );
}

function normalizeOpenChallengeId_(raw) {
  if (raw === undefined || raw === null) return '';
  const cleaned = String(raw).trim().toLowerCase();
  return /^[a-z0-9_-]{6,24}$/.test(cleaned) ? cleaned : '';
}

function sanitizeOpenChallengeParticipantId_(raw) {
  if (raw === undefined || raw === null) return '';
  const cleaned = String(raw)
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  return cleaned;
}

function sanitizeOpenChallengeMatchId_(raw) {
  if (raw === undefined || raw === null) return '';
  return String(raw)
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
}

function generateOpenChallengeId_() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let suffix = '';
  for (let i = 0; i < 8; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return 'oc_' + suffix;
}

function generateOpenChallengeSeriesId_() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let suffix = '';
  for (let i = 0; i < 8; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return 'ocs_' + suffix;
}

function normalizeOpenChallengeSeriesId_(raw) {
  if (raw === undefined || raw === null) return '';
  const cleaned = String(raw).trim().toLowerCase();
  return /^[a-z0-9_-]{6,32}$/.test(cleaned) ? cleaned : '';
}

function hasSheetsValuesMethod_(methodName) {
  return Boolean(
    typeof Sheets !== 'undefined' &&
    Sheets &&
    Sheets.Spreadsheets &&
    Sheets.Spreadsheets.Values &&
    typeof Sheets.Spreadsheets.Values[methodName] === 'function'
  );
}

const OPEN_CHALLENGES_SHEET_HEADER_CONFIG_ = {
  cacheKey: SHEET_HEADERS_CACHE_KEY_OPEN_CHALLENGES,
  fontColor: '',
  defaultHeaders: OPEN_CHALLENGE_HEADERS,
  expectedCols: [
    { name: 'Challenge ID', exact: ['challenge id'] },
    { name: 'Created At', exact: ['created at'] },
    { name: 'Game ID', exact: ['game id'] },
    { name: 'Puzzle Number', exact: ['puzzle number'] },
    { name: 'League Slug', exact: ['league slug'] },
    { name: 'Creator Name', exact: ['creator name'] },
    { name: 'Creator Participant ID', exact: ['creator participant id'] },
    { name: 'Puzzle URL', exact: ['puzzle url'] },
    { name: 'Lang', exact: ['lang'] },
    { name: 'Match ID', exact: ['match id'] },
    { name: 'Next Challenge ID', exact: ['next challenge id'] },
    { name: 'Max Score', exact: ['max score'] },
    { name: 'Series ID', exact: ['series id'] },
    { name: 'Parent Challenge ID', exact: ['parent challenge id'] },
  ],
};

const OPEN_CHALLENGE_ENTRIES_SHEET_HEADER_CONFIG_ = {
  cacheKey: SHEET_HEADERS_CACHE_KEY_OPEN_CHALLENGE_ENTRIES,
  fontColor: '',
  defaultHeaders: OPEN_CHALLENGE_ENTRIES_HEADERS,
  expectedCols: [
    { name: 'Challenge ID', exact: ['challenge id'] },
    { name: 'Participant ID', exact: ['participant id'] },
    { name: 'Player Name', exact: ['player name'] },
    { name: 'Score', exact: ['score'] },
    { name: 'Max Score', exact: ['max score'] },
    { name: 'Lives', exact: ['lives'] },
    { name: 'Attempts', exact: ['attempts'] },
    { name: 'Outcome', exact: ['outcome'] },
    { name: 'Solve Time Sec', exact: ['solve time sec'] },
    { name: 'Rarity Score', exact: ['rarity score'] },
    { name: 'Submitted At', exact: ['submitted at'] },
  ],
};

function getOpenChallengeSheetHeaderConfig_(sheetName) {
  if (sheetName === OPEN_CHALLENGES_SHEET_NAME) {
    return OPEN_CHALLENGES_SHEET_HEADER_CONFIG_;
  }
  if (sheetName === OPEN_CHALLENGE_ENTRIES_SHEET_NAME) {
    return OPEN_CHALLENGE_ENTRIES_SHEET_HEADER_CONFIG_;
  }
  return null;
}

function getOpenChallengeSheetInitCacheKey_(sheetName) {
  if (sheetName === OPEN_CHALLENGES_SHEET_NAME) {
    return SHEET_INIT_CACHE_KEY_OPEN_CHALLENGES;
  }
  if (sheetName === OPEN_CHALLENGE_ENTRIES_SHEET_NAME) {
    return SHEET_INIT_CACHE_KEY_OPEN_CHALLENGE_ENTRIES;
  }
  return '';
}

function markOpenChallengeSheetInitialized_(sheetName, headers) {
  const initCacheKey = getOpenChallengeSheetInitCacheKey_(sheetName);
  if (initCacheKey) {
    safeCachePutJson_(initCacheKey, true, SHEET_HEADERS_CACHE_TTL_SECONDS);
  }
  const config = getOpenChallengeSheetHeaderConfig_(sheetName);
  if (config && config.cacheKey && hasValidSheetHeaders_(headers, config)) {
    safeCachePutJson_(config.cacheKey, headers, SHEET_HEADERS_CACHE_TTL_SECONDS);
  }
}

function clearOpenChallengeSheetCaches_(sheetName) {
  const keys = [];
  const initCacheKey = getOpenChallengeSheetInitCacheKey_(sheetName);
  if (initCacheKey) keys.push(initCacheKey);
  const config = getOpenChallengeSheetHeaderConfig_(sheetName);
  if (config && config.cacheKey) keys.push(config.cacheKey);
  if (keys.length > 0) {
    safeCacheRemoveKeys_(keys);
  }
}

/**
 * Idempotent one-time maintenance helper to safely remove a legacy blank column J header
 * from the Open_Challenges sheet. Acquires the sheet write lock, verifies Row 1 has a blank
 * column J with no non-empty data values in rows 2..N, aborts and logs affected rows if any
 * non-empty cells exist, otherwise deletes column J, runs ensureOpenChallengeSheetHeaders_,
 * and clears Open_Challenges header/init caches.
 *
 * @param {{dryRun?: boolean, lockTimeoutMs?: number, lockHeld?: boolean}=} options
 */
function repairOpenChallengesBlankHeaderColumn_(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const dryRun = Boolean(opts.dryRun);
  const callerHoldsLock = Boolean(opts.lockHeld) || activeSheetWriteLockDepth_ > 0;
  const lockTimeoutMs =
    typeof opts.lockTimeoutMs === 'number' && opts.lockTimeoutMs > 0 ? opts.lockTimeoutMs : 10000;

  let lockHandle = null;
  if (!callerHoldsLock) {
    lockHandle = acquireSheetWriteLock_(lockTimeoutMs);
    if (!lockHandle.acquired) {
      return {
        status: 'error',
        dryRun: dryRun,
        deleted: false,
        affectedRows: [],
        message: 'Could not acquire sheet write lock for Open_Challenges blank column repair',
      };
    }
  }

  try {
    const doc = getActiveSpreadsheetAndPersistId_();
    const sheet = doc.getSheetByName(OPEN_CHALLENGES_SHEET_NAME);
    if (!sheet || sheet.getLastRow() === 0 || sheet.getLastColumn() === 0) {
      return {
        status: 'noop',
        dryRun: dryRun,
        reason: 'sheet_missing_or_empty',
        deleted: false,
        affectedRows: [],
      };
    }

    const colJIndex = 9;
    const colJNumber = 10;
    const lastCol = sheet.getLastColumn();
    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    const colJHeader =
      headers.length > colJIndex && headers[colJIndex] !== undefined && headers[colJIndex] !== null
        ? String(headers[colJIndex]).trim()
        : '';

    if (headers.length <= colJIndex || colJHeader !== '') {
      let resolvedHeaders = headers.slice();
      if (!dryRun) {
        clearOpenChallengeSheetCaches_(OPEN_CHALLENGES_SHEET_NAME);
        resolvedHeaders = ensureOpenChallengeSheetHeaders_(
          sheet,
          OPEN_CHALLENGES_SHEET_NAME,
          OPEN_CHALLENGE_HEADERS
        );
        clearOpenChallengeSheetCaches_(OPEN_CHALLENGES_SHEET_NAME);
      }
      return {
        status: 'noop',
        dryRun: dryRun,
        reason: 'column_j_not_blank',
        deleted: false,
        columnJHeader: colJHeader,
        headers: resolvedHeaders,
        affectedRows: [],
      };
    }

    const lastRow = sheet.getLastRow();
    const affectedRows = [];
    if (lastRow >= 2) {
      const colJValues = sheet.getRange(2, colJNumber, lastRow - 1, 1).getValues();
      for (let i = 0; i < colJValues.length; i++) {
        const rawCell = colJValues[i] && colJValues[i][0];
        if (rawCell !== '' && rawCell !== null && rawCell !== undefined) {
          const textVal = String(rawCell).trim();
          if (textVal !== '') {
            affectedRows.push({ row: i + 2, value: textVal });
          }
        }
      }
    }

    if (affectedRows.length > 0) {
      if (typeof Logger !== 'undefined' && Logger && typeof Logger.log === 'function') {
        Logger.log(
          '[repairOpenChallengesBlankHeaderColumn_] Aborting deletion of blank column J on ' +
            OPEN_CHALLENGES_SHEET_NAME +
            ': found ' +
            affectedRows.length +
            ' non-empty row(s): ' +
            JSON.stringify(affectedRows)
        );
      }
      return {
        status: 'aborted',
        dryRun: dryRun,
        reason: 'non_empty_values_in_column_j',
        deleted: false,
        affectedRows: affectedRows,
      };
    }

    if (dryRun) {
      return {
        status: 'dry_run',
        dryRun: true,
        deleted: false,
        wouldDeleteColumn: colJNumber,
        affectedRows: [],
      };
    }

    sheet.deleteColumn(colJNumber);
    clearOpenChallengeSheetCaches_(OPEN_CHALLENGES_SHEET_NAME);
    const resolvedHeaders = ensureOpenChallengeSheetHeaders_(
      sheet,
      OPEN_CHALLENGES_SHEET_NAME,
      OPEN_CHALLENGE_HEADERS
    );
    clearOpenChallengeSheetCaches_(OPEN_CHALLENGES_SHEET_NAME);

    return {
      status: 'repaired',
      dryRun: false,
      deleted: true,
      deletedColumn: colJNumber,
      headers: resolvedHeaders,
      affectedRows: [],
    };
  } finally {
    if (lockHandle) {
      releaseSheetWriteLock_(lockHandle, 'Open Challenges blank column repair');
    }
  }
}

function ensureOpenChallengeSheetHeaders_(sheet, sheetName, fallbackHeaders) {
  const config = getOpenChallengeSheetHeaderConfig_(sheetName);
  const isNew = sheet.getLastRow() === 0 || sheet.getLastColumn() === 0;
  let resolvedHeaders;
  if (config) {
    resolvedHeaders = ensureSheetHeaders_(sheet, config);
  } else {
    if (isNew && Array.isArray(fallbackHeaders)) {
      sheet.appendRow(fallbackHeaders);
    }
    resolvedHeaders = Array.isArray(fallbackHeaders) ? fallbackHeaders.slice() : [];
  }
  if (isNew && typeof sheet.setFrozenRows === 'function') {
    sheet.setFrozenRows(1);
  }
  markOpenChallengeSheetInitialized_(sheetName);
  return resolvedHeaders;
}

function getOrCreateOpenChallengeSheet_(doc, sheetName, headers) {
  let sheet = doc.getSheetByName(sheetName);
  if (!sheet) {
    sheet = doc.insertSheet(sheetName);
  }
  ensureOpenChallengeSheetHeaders_(sheet, sheetName, headers);
  return sheet;
}

function buildOpenChallengeRow_(headers, fields) {
  const effectiveHeaders =
    Array.isArray(headers) && headers.length > 0 ? headers : OPEN_CHALLENGE_HEADERS;
  const headerMap = buildHeaderIndexMap_(effectiveHeaders);
  return buildRowFromHeaderMap_(effectiveHeaders, headerMap, {
    'challenge id': fields.id,
    'created at': fields.createdAt,
    'game id': fields.gameId,
    'puzzle number': fields.puzzleNum,
    'league slug': fields.leagueSlug,
    'creator name': fields.creatorName,
    'creator participant id': fields.creatorParticipantId,
    'puzzle url': fields.puzzleUrl,
    lang: fields.lang,
    'match id': fields.matchId,
    'next challenge id': fields.nextChallengeId !== undefined ? fields.nextChallengeId : '',
    'max score': fields.maxScore !== undefined && fields.maxScore !== null ? fields.maxScore : '',
    'series id': fields.seriesId !== undefined && fields.seriesId !== null ? fields.seriesId : '',
    'parent challenge id':
      fields.parentChallengeId !== undefined && fields.parentChallengeId !== null
        ? fields.parentChallengeId
        : '',
  });
}

function buildOpenChallengeEntryRow_(headers, challengeId, entry) {
  const effectiveHeaders =
    Array.isArray(headers) && headers.length > 0 ? headers : OPEN_CHALLENGE_ENTRIES_HEADERS;
  const headerMap = buildHeaderIndexMap_(effectiveHeaders);
  return buildRowFromHeaderMap_(effectiveHeaders, headerMap, {
    'challenge id': challengeId,
    'participant id': entry.participantId,
    'player name': entry.playerName,
    score: entry.score,
    'max score': entry.maxScore,
    lives: entry.lives,
    attempts: entry.attempts !== null && entry.attempts !== undefined ? entry.attempts : '',
    outcome: entry.outcome,
    'solve time sec':
      entry.solveTimeSec !== null && entry.solveTimeSec !== undefined ? entry.solveTimeSec : '',
    'rarity score':
      entry.rarityScore !== null && entry.rarityScore !== undefined ? entry.rarityScore : '',
    'submitted at': entry.submittedAt,
  });
}

function appendOpenChallengeRow_(sheetName, headers, rowOrBuilder, docRef, isPreSanitized) {
  const initCacheKey = getOpenChallengeSheetInitCacheKey_(sheetName);
  const config = getOpenChallengeSheetHeaderConfig_(sheetName);
  const resolveSanitizedRow = (liveHeaders) => {
    const raw = typeof rowOrBuilder === 'function' ? rowOrBuilder(liveHeaders) : rowOrBuilder;
    return isPreSanitized ? raw : sanitizeRow(raw);
  };

  if (hasSheetsValuesMethod_('append')) {
    const persistedSpreadsheetId = getPersistedSpreadsheetId_();
    const cachedHeaders = config
      ? getCachedSheetHeadersForV4_(config, initCacheKey)
      : initCacheKey && safeCacheGetJson_(initCacheKey)
        ? headers
        : null;
    if (persistedSpreadsheetId && cachedHeaders) {
      try {
        const sanitized = resolveSanitizedRow(cachedHeaders);
        Sheets.Spreadsheets.Values.append(
          { values: [sanitized] },
          persistedSpreadsheetId,
          "'" + sheetName + "'!A1",
          { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' }
        );
        return docRef || null;
      } catch (sheetsFastErr) {
        console.warn(
          'Sheets v4 fast append failed for ' + sheetName + '; falling back to SpreadsheetApp:',
          sheetsFastErr
        );
        clearOpenChallengeSheetCaches_(sheetName);
      }
    }
  }

  const doc = docRef || getActiveSpreadsheetAndPersistId_();
  let sheet = doc.getSheetByName(sheetName);
  if (!sheet) {
    sheet = doc.insertSheet(sheetName);
  }
  const liveHeaders = ensureOpenChallengeSheetHeaders_(sheet, sheetName, headers);
  sheet.appendRow(resolveSanitizedRow(liveHeaders));
  return doc;
}

function readExistingOpenChallengeIds_(docRef) {
  const existingIds = new Set();
  const rowNumberById = Object.create(null);
  const initCacheKey = getOpenChallengeSheetInitCacheKey_(OPEN_CHALLENGES_SHEET_NAME);
  if (!docRef && hasSheetsValuesMethod_('batchGet')) {
    const persistedSpreadsheetId = getPersistedSpreadsheetId_();
    const cachedHeaders = getCachedSheetHeadersForV4_(
      OPEN_CHALLENGES_SHEET_HEADER_CONFIG_,
      initCacheKey
    );
    if (persistedSpreadsheetId && cachedHeaders) {
      try {
        const headerMap = buildHeaderIndexMap_(cachedHeaders);
        const idColIdx = resolveHeaderIdx_(headerMap, 'challenge id', 0);
        const idColLetter = colIndexToLetter_(idColIdx);
        const idBatch = Sheets.Spreadsheets.Values.batchGet(persistedSpreadsheetId, {
          ranges: [OPEN_CHALLENGES_SHEET_NAME + '!' + idColLetter + '2:' + idColLetter],
        });
        if (idBatch && Array.isArray(idBatch.valueRanges) && idBatch.valueRanges.length >= 1) {
          const rows = Array.isArray(idBatch.valueRanges[0] && idBatch.valueRanges[0].values)
            ? idBatch.valueRanges[0].values
            : [];
          for (let i = 0; i < rows.length; i++) {
            const existingId = normalizeOpenChallengeId_(unquoteSheetCell_(rows[i] && rows[i][0]));
            if (existingId) {
              existingIds.add(existingId);
              if (rowNumberById[existingId] === undefined) {
                rowNumberById[existingId] = i + 2;
              }
            }
          }
          return { existingIds: existingIds, rowNumberById: rowNumberById, doc: null };
        }
      } catch (sheetsIdReadErr) {
        console.warn(
          'Sheets v4 challenge ID lookup failed; falling back to SpreadsheetApp:',
          sheetsIdReadErr
        );
        clearOpenChallengeSheetCaches_(OPEN_CHALLENGES_SHEET_NAME);
      }
    }
  }

  const doc = docRef || getActiveSpreadsheetAndPersistId_();
  let challengesSheet = doc.getSheetByName(OPEN_CHALLENGES_SHEET_NAME);
  if (!challengesSheet) {
    challengesSheet = doc.insertSheet(OPEN_CHALLENGES_SHEET_NAME);
  }
  const liveHeaders = ensureOpenChallengeSheetHeaders_(
    challengesSheet,
    OPEN_CHALLENGES_SHEET_NAME,
    OPEN_CHALLENGE_HEADERS
  );
  const headerMap = buildHeaderIndexMap_(liveHeaders);
  const idColIdx = resolveHeaderIdx_(headerMap, 'challenge id', 0);
  if (challengesSheet.getLastRow() >= 2) {
    const lastRow = challengesSheet.getLastRow();
    const existingRows =
      typeof challengesSheet.getRange === 'function'
        ? challengesSheet.getRange(2, idColIdx + 1, lastRow - 1, 1).getValues()
        : challengesSheet.getDataRange().getValues().slice(1);
    for (let i = 0; i < existingRows.length; i++) {
      const cellVal =
        typeof challengesSheet.getRange === 'function'
          ? existingRows[i] && existingRows[i][0]
          : existingRows[i] && existingRows[i][idColIdx];
      const existingId = normalizeOpenChallengeId_(unquoteSheetCell_(cellVal));
      if (existingId) {
        existingIds.add(existingId);
        if (rowNumberById[existingId] === undefined) {
          rowNumberById[existingId] = i + 2;
        }
      }
    }
  }
  return { existingIds: existingIds, rowNumberById: rowNumberById, doc: doc };
}

function linkParentOpenChallenge_(
  docRef,
  parentChallengeId,
  nextChallengeId,
  parentRowNumHint,
  seriesId
) {
  const safeParentId = normalizeOpenChallengeId_(parentChallengeId);
  const safeNextId = normalizeOpenChallengeId_(nextChallengeId);
  const safeSeriesId = normalizeOpenChallengeSeriesId_(seriesId);
  if (!safeParentId || !safeNextId || safeParentId === safeNextId) {
    return { linked: false, existingNextChallengeId: '', doc: docRef || null };
  }

  if (
    !docRef &&
    Number.isInteger(parentRowNumHint) &&
    parentRowNumHint >= 2 &&
    hasSheetsValuesMethod_('batchGet') &&
    hasSheetsValuesMethod_('batchUpdate')
  ) {
    const persistedSpreadsheetId = getPersistedSpreadsheetId_();
    const cachedHeaders = getCachedSheetHeadersForV4_(
      OPEN_CHALLENGES_SHEET_HEADER_CONFIG_,
      SHEET_INIT_CACHE_KEY_OPEN_CHALLENGES
    );
    if (persistedSpreadsheetId && cachedHeaders) {
      try {
        const headerMap = buildHeaderIndexMap_(cachedHeaders);
        const idColIdx = resolveHeaderIdx_(headerMap, 'challenge id', 0);
        const nextColIdx = resolveHeaderIdx_(headerMap, 'next challenge id', 10);
        const seriesColIdx = resolveHeaderIdx_(headerMap, 'series id', -1);
        if (!safeSeriesId || seriesColIdx >= 0) {
          const lastColLetter = colIndexToLetter_(
            Math.max(cachedHeaders.length - 1, nextColIdx, seriesColIdx)
          );
          const nextColLetter = colIndexToLetter_(nextColIdx);
          const readRange =
            OPEN_CHALLENGES_SHEET_NAME +
            '!A' +
            parentRowNumHint +
            ':' +
            lastColLetter +
            parentRowNumHint;
          const batch = Sheets.Spreadsheets.Values.batchGet(persistedSpreadsheetId, {
            ranges: [readRange],
          });
          const rowVals =
            batch &&
            Array.isArray(batch.valueRanges) &&
            batch.valueRanges[0] &&
            Array.isArray(batch.valueRanges[0].values) &&
            batch.valueRanges[0].values[0];
          if (
            rowVals &&
            normalizeOpenChallengeId_(unquoteSheetCell_(rowVals[idColIdx])) === safeParentId
          ) {
            const existingNext =
              rowVals.length > nextColIdx
                ? normalizeOpenChallengeId_(unquoteSheetCell_(rowVals[nextColIdx]))
                : '';
            if (existingNext) {
              return { linked: false, existingNextChallengeId: existingNext, doc: null };
            }
            const updates = [
              {
                range: "'" + OPEN_CHALLENGES_SHEET_NAME + "'!" + nextColLetter + parentRowNumHint,
                values: [[sanitizeCellValue(safeNextId)]],
              },
            ];
            if (safeSeriesId && seriesColIdx >= 0) {
              const existingSeries =
                rowVals.length > seriesColIdx
                  ? normalizeOpenChallengeSeriesId_(unquoteSheetCell_(rowVals[seriesColIdx]))
                  : '';
              if (!existingSeries) {
                const seriesColLetter = colIndexToLetter_(seriesColIdx);
                updates.push({
                  range:
                    "'" + OPEN_CHALLENGES_SHEET_NAME + "'!" + seriesColLetter + parentRowNumHint,
                  values: [[sanitizeCellValue(safeSeriesId)]],
                });
              }
            }
            Sheets.Spreadsheets.Values.batchUpdate(
              {
                valueInputOption: 'RAW',
                data: updates,
              },
              persistedSpreadsheetId
            );
            return { linked: true, existingNextChallengeId: '', doc: null };
          }
        }
      } catch (v4LinkErr) {
        console.warn(
          'Sheets v4 parent challenge link failed; falling back to SpreadsheetApp:',
          v4LinkErr
        );
      }
    }
  }

  const doc = docRef || getActiveSpreadsheetAndPersistId_();
  const sheet = doc.getSheetByName(OPEN_CHALLENGES_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) {
    return { linked: false, existingNextChallengeId: '', doc: doc };
  }
  const liveHeaders = ensureOpenChallengeSheetHeaders_(
    sheet,
    OPEN_CHALLENGES_SHEET_NAME,
    OPEN_CHALLENGE_HEADERS
  );
  const headerMap = buildHeaderIndexMap_(liveHeaders);
  const idColIdx = resolveHeaderIdx_(headerMap, 'challenge id', 0);
  const nextColIdx = resolveHeaderIdx_(headerMap, 'next challenge id', 10);
  const seriesColIdx = resolveHeaderIdx_(headerMap, 'series id', -1);
  const idColNumber = idColIdx + 1;
  const nextColNumber = nextColIdx + 1;

  let targetRowNum = -1;
  if (
    Number.isInteger(parentRowNumHint) &&
    parentRowNumHint >= 2 &&
    parentRowNumHint <= sheet.getLastRow()
  ) {
    const hintVal = sheet.getRange(parentRowNumHint, idColNumber, 1, 1).getValues();
    if (
      normalizeOpenChallengeId_(unquoteSheetCell_(hintVal && hintVal[0] && hintVal[0][0])) ===
      safeParentId
    ) {
      targetRowNum = parentRowNumHint;
    }
  }
  if (targetRowNum < 2) {
    const lastRow = sheet.getLastRow();
    const colVals =
      typeof sheet.getRange === 'function'
        ? sheet.getRange(2, idColNumber, lastRow - 1, 1).getValues()
        : sheet.getDataRange().getValues().slice(1);
    for (let i = 0; i < colVals.length; i++) {
      const cellVal =
        typeof sheet.getRange === 'function'
          ? colVals[i] && colVals[i][0]
          : colVals[i] && colVals[i][idColIdx];
      if (normalizeOpenChallengeId_(unquoteSheetCell_(cellVal)) === safeParentId) {
        targetRowNum = i + 2;
        break;
      }
    }
  }
  if (targetRowNum < 2) {
    return { linked: false, existingNextChallengeId: '', doc: doc };
  }

  const currentNextVals = sheet.getRange(targetRowNum, nextColNumber, 1, 1).getValues();
  const existingNext = normalizeOpenChallengeId_(
    unquoteSheetCell_(currentNextVals && currentNextVals[0] && currentNextVals[0][0])
  );
  if (existingNext) {
    return { linked: false, existingNextChallengeId: existingNext, doc: doc };
  }

  sheet.getRange(targetRowNum, nextColNumber, 1, 1).setValues([[sanitizeCellValue(safeNextId)]]);
  if (safeSeriesId && seriesColIdx >= 0) {
    const seriesColNumber = seriesColIdx + 1;
    const currentSeriesVals = sheet.getRange(targetRowNum, seriesColNumber, 1, 1).getValues();
    const existingSeries = normalizeOpenChallengeSeriesId_(
      unquoteSheetCell_(currentSeriesVals && currentSeriesVals[0] && currentSeriesVals[0][0])
    );
    if (!existingSeries) {
      sheet
        .getRange(targetRowNum, seriesColNumber, 1, 1)
        .setValues([[sanitizeCellValue(safeSeriesId)]]);
    }
  }
  return { linked: true, existingNextChallengeId: '', doc: doc };
}

function groupContiguousRowNumbers_(rowNumbers) {
  if (!Array.isArray(rowNumbers) || rowNumbers.length === 0) {
    return [];
  }
  const sorted = rowNumbers.filter((n) => Number.isInteger(n) && n >= 2).sort((a, b) => a - b);
  if (sorted.length === 0) {
    return [];
  }
  const ranges = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const n = sorted[i];
    if (n === end) {
      continue;
    }
    if (n === end + 1) {
      end = n;
    } else {
      ranges.push({ start: start, end: end });
      start = n;
      end = n;
    }
  }
  ranges.push({ start: start, end: end });
  return ranges;
}

function parseOpenChallengeMetaRow_(row, expectedChallengeId, headerMap) {
  if (!Array.isArray(row) || row.length === 0) {
    return null;
  }
  const idIdx = resolveHeaderIdx_(headerMap, 'challenge id', 0);
  const createdAtIdx = resolveHeaderIdx_(headerMap, 'created at', 1);
  const gameIdIdx = resolveHeaderIdx_(headerMap, 'game id', 2);
  const puzzleNumIdx = resolveHeaderIdx_(headerMap, 'puzzle number', 3);
  const leagueSlugIdx = resolveHeaderIdx_(headerMap, 'league slug', 4);
  const creatorNameIdx = resolveHeaderIdx_(headerMap, 'creator name', 5);
  const creatorPidIdx = resolveHeaderIdx_(headerMap, 'creator participant id', 6);
  const puzzleUrlIdx = resolveHeaderIdx_(headerMap, 'puzzle url', 7);
  const langIdx = resolveHeaderIdx_(headerMap, 'lang', 8);
  const matchIdIdx = resolveHeaderIdx_(headerMap, 'match id', 9);
  const nextIdIdx = resolveHeaderIdx_(headerMap, 'next challenge id', 10);
  const hasHeaderMap = Boolean(
    headerMap && typeof headerMap === 'object' && Object.keys(headerMap).length > 0
  );
  const maxScoreIdx = hasHeaderMap ? resolveHeaderIdx_(headerMap, 'max score', -1) : 11;
  const seriesIdIdx = hasHeaderMap ? resolveHeaderIdx_(headerMap, 'series id', -1) : 12;
  const parentIdIdx = hasHeaderMap ? resolveHeaderIdx_(headerMap, 'parent challenge id', -1) : 13;

  const rowId = normalizeOpenChallengeId_(unquoteSheetCell_(row[idIdx]));
  if (!rowId || (expectedChallengeId && rowId !== expectedChallengeId)) {
    return null;
  }
  const rawMaxScore =
    maxScoreIdx >= 0 && row.length > maxScoreIdx ? unquoteSheetCell_(row[maxScoreIdx]) : '';
  const parsedMaxScoreNum = rawMaxScore !== '' ? Number(rawMaxScore) : NaN;
  const maxScore =
    Number.isInteger(parsedMaxScoreNum) && parsedMaxScoreNum >= 1 ? parsedMaxScoreNum : null;
  const seriesId =
    seriesIdIdx >= 0 && row.length > seriesIdIdx
      ? normalizeOpenChallengeSeriesId_(unquoteSheetCell_(row[seriesIdIdx]))
      : '';
  const parentChallengeId =
    parentIdIdx >= 0 && row.length > parentIdIdx
      ? normalizeOpenChallengeId_(unquoteSheetCell_(row[parentIdIdx]))
      : '';
  return {
    id: rowId,
    createdAt: unquoteSheetCell_(row[createdAtIdx]),
    gameId: unquoteSheetCell_(row[gameIdIdx]),
    puzzleNum: Number(row[puzzleNumIdx]) || 0,
    leagueSlug: unquoteSheetCell_(row[leagueSlugIdx]),
    creatorName: sanitizeOpenChallengeName_(unquoteSheetCell_(row[creatorNameIdx])),
    creatorParticipantId: sanitizeOpenChallengeParticipantId_(
      unquoteSheetCell_(row[creatorPidIdx])
    ),
    puzzleUrl: unquoteSheetCell_(row[puzzleUrlIdx]),
    lang: normalizeSupportedLocale_(unquoteSheetCell_(row[langIdx])),
    matchId:
      row.length > matchIdIdx
        ? sanitizeOpenChallengeMatchId_(unquoteSheetCell_(row[matchIdIdx]))
        : '',
    nextChallengeId:
      row.length > nextIdIdx ? normalizeOpenChallengeId_(unquoteSheetCell_(row[nextIdIdx])) : '',
    maxScore: maxScore,
    seriesId: seriesId,
    parentChallengeId: parentChallengeId,
    entries: [],
  };
}

function parseOpenChallengeEntryRow_(r, expectedChallengeId, headerMap) {
  if (!Array.isArray(r) || r.length === 0) {
    return null;
  }
  const idIdx = resolveHeaderIdx_(headerMap, 'challenge id', 0);
  const pidIdx = resolveHeaderIdx_(headerMap, 'participant id', 1);
  const nameIdx = resolveHeaderIdx_(headerMap, 'player name', 2);
  const scoreIdx = resolveHeaderIdx_(headerMap, 'score', 3);
  const maxScoreIdx = resolveHeaderIdx_(headerMap, 'max score', 4);
  const livesIdx = resolveHeaderIdx_(headerMap, 'lives', 5);
  const attemptsIdx = resolveHeaderIdx_(headerMap, 'attempts', 6);
  const outcomeIdx = resolveHeaderIdx_(headerMap, 'outcome', 7);
  const solveTimeIdx = resolveHeaderIdx_(headerMap, 'solve time sec', 8);
  const rarityIdx = resolveHeaderIdx_(headerMap, 'rarity score', 9);
  const submittedAtIdx = resolveHeaderIdx_(headerMap, 'submitted at', 10);

  const rowId = normalizeOpenChallengeId_(unquoteSheetCell_(r[idIdx]));
  if (rowId !== expectedChallengeId) {
    return null;
  }
  const rawAttempts = r[attemptsIdx];
  const rawTime = r[solveTimeIdx];
  const rawRarity = r[rarityIdx];
  const entry = {
    participantId: sanitizeOpenChallengeParticipantId_(unquoteSheetCell_(r[pidIdx])),
    playerName: sanitizeOpenChallengeName_(unquoteSheetCell_(r[nameIdx])),
    score: Number(r[scoreIdx]) || 0,
    maxScore: Number(r[maxScoreIdx]) || 1,
    lives: Number(r[livesIdx]) || 0,
    outcome: unquoteSheetCell_(r[outcomeIdx]) || 'loss',
    submittedAt: unquoteSheetCell_(r[submittedAtIdx]),
  };
  if (
    rawAttempts !== '' &&
    rawAttempts !== null &&
    rawAttempts !== undefined &&
    Number.isFinite(Number(rawAttempts))
  ) {
    entry.attempts = Number(rawAttempts);
  }
  if (
    rawTime !== '' &&
    rawTime !== null &&
    rawTime !== undefined &&
    Number.isFinite(Number(rawTime)) &&
    Number(rawTime) > 0
  ) {
    entry.solveTimeSec = Number(rawTime);
  }
  if (
    rawRarity !== '' &&
    rawRarity !== null &&
    rawRarity !== undefined &&
    Number.isFinite(Number(rawRarity))
  ) {
    entry.rarityScore = Number(rawRarity);
  }
  return entry;
}

function readOpenChallengeFromSheetsV4_(spreadsheetId, challengeId) {
  const challengeHeaders = getCachedSheetHeadersForV4_(
    OPEN_CHALLENGES_SHEET_HEADER_CONFIG_,
    SHEET_INIT_CACHE_KEY_OPEN_CHALLENGES
  );
  const entryHeaders = getCachedSheetHeadersForV4_(
    OPEN_CHALLENGE_ENTRIES_SHEET_HEADER_CONFIG_,
    SHEET_INIT_CACHE_KEY_OPEN_CHALLENGE_ENTRIES
  );
  if (!challengeHeaders || !entryHeaders) {
    return { ok: false };
  }
  const cHeaderMap = buildHeaderIndexMap_(challengeHeaders);
  const eHeaderMap = buildHeaderIndexMap_(entryHeaders);
  const cIdColLetter = colIndexToLetter_(resolveHeaderIdx_(cHeaderMap, 'challenge id', 0));
  const eIdColLetter = colIndexToLetter_(resolveHeaderIdx_(eHeaderMap, 'challenge id', 0));
  const cLastColLetter = colIndexToLetter_(challengeHeaders.length - 1);
  const eLastColLetter = colIndexToLetter_(entryHeaders.length - 1);

  try {
    const idBatch = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
      ranges: [
        OPEN_CHALLENGES_SHEET_NAME + '!' + cIdColLetter + '2:' + cIdColLetter,
        OPEN_CHALLENGE_ENTRIES_SHEET_NAME + '!' + eIdColLetter + '2:' + eIdColLetter,
      ],
    });
    if (!idBatch || !Array.isArray(idBatch.valueRanges) || idBatch.valueRanges.length < 2) {
      return { ok: false };
    }
    const challengeIds = Array.isArray(idBatch.valueRanges[0] && idBatch.valueRanges[0].values)
      ? idBatch.valueRanges[0].values
      : [];
    const entryIds = Array.isArray(idBatch.valueRanges[1] && idBatch.valueRanges[1].values)
      ? idBatch.valueRanges[1].values
      : [];

    if (challengeIds.length > 0) {
      markOpenChallengeSheetInitialized_(OPEN_CHALLENGES_SHEET_NAME, challengeHeaders);
    }
    if (entryIds.length > 0) {
      markOpenChallengeSheetInitialized_(OPEN_CHALLENGE_ENTRIES_SHEET_NAME, entryHeaders);
    }

    let challengeRowNum = -1;
    for (let i = 0; i < challengeIds.length; i++) {
      const row = challengeIds[i];
      const rowId = normalizeOpenChallengeId_(unquoteSheetCell_(row && row[0]));
      if (rowId === challengeId) {
        challengeRowNum = i + 2;
        break;
      }
    }
    if (challengeRowNum < 2) {
      return { ok: true, challenge: null };
    }

    const entryRowNums = [];
    for (let j = 0; j < entryIds.length; j++) {
      const row = entryIds[j];
      const rowId = normalizeOpenChallengeId_(unquoteSheetCell_(row && row[0]));
      if (rowId === challengeId) {
        entryRowNums.push(j + 2);
      }
    }

    const groupedEntryRanges = groupContiguousRowNumbers_(entryRowNums);
    const fetchRanges = [
      OPEN_CHALLENGES_SHEET_NAME + '!A' + challengeRowNum + ':' + cLastColLetter + challengeRowNum,
    ];
    for (let k = 0; k < groupedEntryRanges.length; k++) {
      const seg = groupedEntryRanges[k];
      fetchRanges.push(
        OPEN_CHALLENGE_ENTRIES_SHEET_NAME + '!A' + seg.start + ':' + eLastColLetter + seg.end
      );
    }

    const dataBatch = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
      ranges: fetchRanges,
    });
    if (!dataBatch || !Array.isArray(dataBatch.valueRanges) || dataBatch.valueRanges.length < 1) {
      return { ok: false };
    }

    const metaValues = Array.isArray(dataBatch.valueRanges[0] && dataBatch.valueRanges[0].values)
      ? dataBatch.valueRanges[0].values
      : [];
    const meta = parseOpenChallengeMetaRow_(metaValues[0], challengeId, cHeaderMap);
    if (!meta) {
      return { ok: true, challenge: null };
    }

    for (let rIdx = 1; rIdx < dataBatch.valueRanges.length; rIdx++) {
      const segValues = Array.isArray(
        dataBatch.valueRanges[rIdx] && dataBatch.valueRanges[rIdx].values
      )
        ? dataBatch.valueRanges[rIdx].values
        : [];
      for (let m = 0; m < segValues.length; m++) {
        const parsedEntry = parseOpenChallengeEntryRow_(segValues[m], challengeId, eHeaderMap);
        if (parsedEntry) {
          meta.entries.push(parsedEntry);
        }
      }
    }

    return { ok: true, challenge: meta };
  } catch (sheetsReadErr) {
    console.warn(
      'Sheets v4 indexed lookup failed for Open Challenge ' +
        challengeId +
        '; falling back to SpreadsheetApp:',
      sheetsReadErr
    );
    return { ok: false };
  }
}

function parseOpenChallengeEntryInput_(raw, gameId) {
  if (!raw || typeof raw !== 'object') return null;
  const resolvedGameId = gameId !== undefined ? gameId : raw.gameId;
  const gameRules = getOpenChallengeGameRules_(resolvedGameId);
  if (!gameRules) return null;

  const playerName = sanitizeOpenChallengeName_(raw.playerName || raw.name || '');
  if (!playerName) return null;
  const participantId = sanitizeOpenChallengeParticipantId_(raw.participantId);
  if (!participantId) return null;

  const score = Number(raw.score);
  const maxScore = Number(raw.maxScore);
  const lives =
    raw.lives !== undefined && raw.lives !== null && raw.lives !== '' ? Number(raw.lives) : 0;
  if (
    !Number.isInteger(maxScore) ||
    maxScore < 1 ||
    maxScore > gameRules.maxScore ||
    !Number.isInteger(score) ||
    score < 0 ||
    score > maxScore ||
    !Number.isInteger(lives) ||
    lives < 0 ||
    lives > gameRules.maxLives
  ) {
    return null;
  }

  const rawOutcome = String(raw.outcome || '')
    .trim()
    .toLowerCase();
  const outcome =
    rawOutcome === 'win' || rawOutcome === 'partial' || rawOutcome === 'loss'
      ? rawOutcome
      : raw.won
        ? 'win'
        : 'loss';

  if (
    String(resolvedGameId || '')
      .trim()
      .toLowerCase() === 'club_connect' &&
    outcome === 'win' &&
    score < 1
  ) {
    return null;
  }

  let attempts = null;
  if (raw.attempts !== undefined && raw.attempts !== null && raw.attempts !== '') {
    const parsedAttempts = Math.round(Number(raw.attempts));
    if (Number.isInteger(parsedAttempts) && parsedAttempts >= 0 && parsedAttempts <= 100) {
      attempts = parsedAttempts;
    }
  }

  let solveTimeSec = null;
  if (raw.solveTimeSec !== undefined && raw.solveTimeSec !== null && raw.solveTimeSec !== '') {
    const parsedTime = Math.round(Number(raw.solveTimeSec));
    if (Number.isInteger(parsedTime) && parsedTime >= 1 && parsedTime <= 86400) {
      solveTimeSec = parsedTime;
    }
  }

  let rarityScore = null;
  if (raw.rarityScore !== undefined && raw.rarityScore !== null && raw.rarityScore !== '') {
    const parsedRarity = Math.round(Number(raw.rarityScore));
    if (Number.isInteger(parsedRarity) && parsedRarity >= 0 && parsedRarity <= 10000) {
      rarityScore = parsedRarity;
    }
  }

  return {
    participantId: participantId,
    playerName: playerName,
    score: score,
    maxScore: maxScore,
    lives: lives,
    attempts: attempts,
    outcome: outcome,
    solveTimeSec: solveTimeSec,
    rarityScore: rarityScore,
    submittedAt: new Date().toISOString(),
  };
}

function unquoteSheetCell_(val) {
  const s = val === undefined || val === null ? '' : String(val);
  return s.charAt(0) === "'" ? s.slice(1) : s;
}

function parseSheetTimestampMs_(val) {
  if (val instanceof Date) {
    return val.getTime();
  }
  const str = unquoteSheetCell_(val).trim();
  if (!str) return NaN;
  return Date.parse(str);
}

function readOpenChallengeFromSheets_(doc, challengeId, state) {
  if (!doc && hasSheetsValuesMethod_('batchGet')) {
    const persistedSpreadsheetId = getPersistedSpreadsheetId_();
    if (persistedSpreadsheetId) {
      const v4Result = readOpenChallengeFromSheetsV4_(persistedSpreadsheetId, challengeId);
      if (v4Result && v4Result.ok) {
        return v4Result.challenge;
      }
    }
  }

  const activeDoc = doc || getActiveSpreadsheetAndPersistId_();
  if (state && typeof state === 'object') {
    state.doc = activeDoc;
  }

  const challengesSheet = activeDoc.getSheetByName(OPEN_CHALLENGES_SHEET_NAME);
  if (!challengesSheet || challengesSheet.getLastRow() < 2) {
    return null;
  }

  let meta = null;
  const challengesLastRow = challengesSheet.getLastRow();
  if (typeof challengesSheet.getRange === 'function') {
    const cHeaders = ensureOpenChallengeSheetHeaders_(
      challengesSheet,
      OPEN_CHALLENGES_SHEET_NAME,
      OPEN_CHALLENGE_HEADERS
    );
    const cHeaderMap = buildHeaderIndexMap_(cHeaders);
    const cIdColIdx = resolveHeaderIdx_(cHeaderMap, 'challenge id', 0);
    const cReadWidth = Math.max(cHeaders.length, challengesSheet.getLastColumn());
    const challengesIdCol = challengesSheet.getRange(2, cIdColIdx + 1, challengesLastRow - 1, 1);
    if (challengesIdCol && typeof challengesIdCol.createTextFinder === 'function') {
      const matches = challengesIdCol.createTextFinder(challengeId).matchEntireCell(true).findAll();
      if (Array.isArray(matches) && matches.length > 0) {
        for (let i = 0; i < matches.length; i++) {
          const rowNum = typeof matches[i].getRow === 'function' ? matches[i].getRow() : 0;
          if (rowNum >= 2) {
            const rowValues = challengesSheet.getRange(rowNum, 1, 1, cReadWidth).getValues();
            meta = parseOpenChallengeMetaRow_(rowValues && rowValues[0], challengeId, cHeaderMap);
            if (meta) {
              break;
            }
          }
        }
      }
    } else {
      const cData = challengesSheet.getDataRange().getValues();
      for (let i = 1; i < cData.length; i++) {
        meta = parseOpenChallengeMetaRow_(cData[i], challengeId, cHeaderMap);
        if (meta) {
          break;
        }
      }
    }
  } else {
    markOpenChallengeSheetInitialized_(OPEN_CHALLENGES_SHEET_NAME);
    const cData = challengesSheet.getDataRange().getValues();
    const cHeaderMap = buildHeaderIndexMap_(cData[0]);
    for (let i = 1; i < cData.length; i++) {
      meta = parseOpenChallengeMetaRow_(cData[i], challengeId, cHeaderMap);
      if (meta) {
        break;
      }
    }
  }
  if (!meta) return null;

  const entriesSheet = activeDoc.getSheetByName(OPEN_CHALLENGE_ENTRIES_SHEET_NAME);
  if (entriesSheet && entriesSheet.getLastRow() >= 2) {
    const entriesLastRow = entriesSheet.getLastRow();
    if (typeof entriesSheet.getRange === 'function') {
      const eHeaders = ensureOpenChallengeSheetHeaders_(
        entriesSheet,
        OPEN_CHALLENGE_ENTRIES_SHEET_NAME,
        OPEN_CHALLENGE_ENTRIES_HEADERS
      );
      const eHeaderMap = buildHeaderIndexMap_(eHeaders);
      const eIdColIdx = resolveHeaderIdx_(eHeaderMap, 'challenge id', 0);
      const eReadWidth = Math.max(eHeaders.length, entriesSheet.getLastColumn());
      const entriesIdCol = entriesSheet.getRange(2, eIdColIdx + 1, entriesLastRow - 1, 1);
      if (entriesIdCol && typeof entriesIdCol.createTextFinder === 'function') {
        const entryMatches = entriesIdCol
          .createTextFinder(challengeId)
          .matchEntireCell(true)
          .findAll();
        const matchedRowNums = [];
        if (Array.isArray(entryMatches)) {
          for (let m = 0; m < entryMatches.length; m++) {
            const rowNum =
              typeof entryMatches[m].getRow === 'function' ? entryMatches[m].getRow() : 0;
            if (rowNum >= 2) {
              matchedRowNums.push(rowNum);
            }
          }
        }
        const groupedRanges = groupContiguousRowNumbers_(matchedRowNums);
        for (let g = 0; g < groupedRanges.length; g++) {
          const seg = groupedRanges[g];
          const segRows = entriesSheet
            .getRange(seg.start, 1, seg.end - seg.start + 1, eReadWidth)
            .getValues();
          for (let k = 0; k < segRows.length; k++) {
            const parsedEntry = parseOpenChallengeEntryRow_(segRows[k], challengeId, eHeaderMap);
            if (parsedEntry) {
              meta.entries.push(parsedEntry);
            }
          }
        }
      } else {
        const eData = entriesSheet.getDataRange().getValues();
        for (let j = 1; j < eData.length; j++) {
          const parsedEntry = parseOpenChallengeEntryRow_(eData[j], challengeId, eHeaderMap);
          if (parsedEntry) {
            meta.entries.push(parsedEntry);
          }
        }
      }
    } else {
      markOpenChallengeSheetInitialized_(OPEN_CHALLENGE_ENTRIES_SHEET_NAME);
      const eData = entriesSheet.getDataRange().getValues();
      const eHeaderMap = buildHeaderIndexMap_(eData[0]);
      for (let j = 1; j < eData.length; j++) {
        const parsedEntry = parseOpenChallengeEntryRow_(eData[j], challengeId, eHeaderMap);
        if (parsedEntry) {
          meta.entries.push(parsedEntry);
        }
      }
    }
  }

  return meta;
}

function sanitizeOpenChallengeEntryForResponse_(entry, callerParticipantId, creatorParticipantId) {
  if (!entry || typeof entry !== 'object') return null;
  const entryPid = sanitizeOpenChallengeParticipantId_(entry.participantId);
  const callerPid = sanitizeOpenChallengeParticipantId_(callerParticipantId);
  const creatorPid = sanitizeOpenChallengeParticipantId_(creatorParticipantId);
  return {
    playerName: entry.playerName,
    score: entry.score,
    maxScore: entry.maxScore,
    lives: entry.lives,
    attempts: entry.attempts !== undefined ? entry.attempts : null,
    outcome: entry.outcome,
    solveTimeSec: entry.solveTimeSec !== undefined ? entry.solveTimeSec : null,
    rarityScore: entry.rarityScore !== undefined ? entry.rarityScore : null,
    submittedAt: entry.submittedAt,
    isMe: Boolean(callerPid && entryPid && entryPid === callerPid),
    isHost: Boolean(creatorPid && entryPid && entryPid === creatorPid),
  };
}

function invalidateOpenChallengeSeriesCache_(seriesId) {
  const safeSeriesId = normalizeOpenChallengeSeriesId_(seriesId);
  if (!safeSeriesId) return;
  safeCacheRemoveKeys_([OPEN_CHALLENGE_SERIES_CACHE_PREFIX + safeSeriesId]);
}

function ocServerOutcomeRank_(entry) {
  const o = String((entry && entry.outcome) || '')
    .trim()
    .toLowerCase();
  if (o === 'win') return 2;
  if (o === 'partial') return 1;
  if (o === 'loss') return 0;
  return 1;
}

function compareOpenChallengeEntryTuplesServer_(a, b) {
  if (a.lowerIsBetter) {
    if (a.outcomeRank !== b.outcomeRank) return b.outcomeRank - a.outcomeRank;
    if (a.outcomeRank === 0 && b.outcomeRank === 0) return 0;
    if (a.score !== b.score) return a.score - b.score;
  } else {
    if (a.score !== b.score) return b.score - a.score;
    if (a.outcomeRank !== b.outcomeRank) return b.outcomeRank - a.outcomeRank;
    if (a.outcomeRank === 0 && b.outcomeRank === 0) return 0;
  }
  if (a.lives !== b.lives) return b.lives - a.lives;
  if (a.rarity !== b.rarity) {
    if (a.rarity === null) return 1;
    if (b.rarity === null) return -1;
    return a.rarity - b.rarity;
  }
  if (a.timeSec !== b.timeSec) {
    if (a.timeSec === null) return 1;
    if (b.timeSec === null) return -1;
    return a.timeSec - b.timeSec;
  }
  return 0;
}

function rankOpenChallengeEntriesServer_(entries, gameId) {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const rules = getOpenChallengeGameRules_(gameId);
  const lowerIsBetter = Boolean(rules && rules.lowerIsBetter);
  const enriched = entries.map((entry, idx) => {
    const score = Number.isFinite(Number(entry && entry.score)) ? Number(entry.score) : 0;
    const lives =
      entry && entry.lives != null && Number.isFinite(Number(entry.lives))
        ? Number(entry.lives)
        : 0;
    const rarity =
      entry &&
      entry.rarityScore != null &&
      entry.rarityScore !== '' &&
      Number.isFinite(Number(entry.rarityScore))
        ? Number(entry.rarityScore)
        : null;
    const timeSec =
      entry &&
      entry.solveTimeSec != null &&
      entry.solveTimeSec !== '' &&
      Number.isFinite(Number(entry.solveTimeSec)) &&
      Number(entry.solveTimeSec) > 0
        ? Math.round(Number(entry.solveTimeSec))
        : null;
    const ts = entry && entry.submittedAt ? Date.parse(entry.submittedAt) || 0 : 0;
    return {
      entry: entry,
      idx: idx,
      ts: ts,
      tuple: {
        outcomeRank: ocServerOutcomeRank_(entry),
        score: score,
        lives: lives,
        rarity: rarity,
        timeSec: timeSec,
        lowerIsBetter: lowerIsBetter,
      },
    };
  });

  enriched.sort((a, b) => {
    const cmp = compareOpenChallengeEntryTuplesServer_(a.tuple, b.tuple);
    if (cmp !== 0) return cmp;
    if (a.ts !== b.ts) return a.ts - b.ts;
    return a.idx - b.idx;
  });

  let currentRank = 1;
  return enriched.map((item, i) => {
    if (i > 0) {
      const prev = enriched[i - 1];
      if (compareOpenChallengeEntryTuplesServer_(prev.tuple, item.tuple) !== 0) {
        currentRank = i + 1;
      }
    }
    return Object.assign({}, item.entry, { rank: currentRank });
  });
}

function orderOpenChallengeSeriesRounds_(rounds) {
  if (!Array.isArray(rounds) || rounds.length <= 1) {
    return Array.isArray(rounds) ? rounds.slice(0, OPEN_CHALLENGE_SERIES_MAX_ROUNDS) : [];
  }
  const byId = Object.create(null);
  const childByParent = Object.create(null);
  for (let i = 0; i < rounds.length; i++) {
    const r = rounds[i];
    if (!r || !r.id) continue;
    byId[r.id] = r;
  }
  for (let i = 0; i < rounds.length; i++) {
    const r = rounds[i];
    if (!r || !r.id) continue;
    if (r.parentChallengeId && byId[r.parentChallengeId] && !childByParent[r.parentChallengeId]) {
      childByParent[r.parentChallengeId] = r.id;
    }
    if (r.nextChallengeId && byId[r.nextChallengeId] && !childByParent[r.id]) {
      childByParent[r.id] = r.nextChallengeId;
    }
  }
  const sortedByTime = rounds.slice().sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) || 0 : 0;
    const tb = b.createdAt ? Date.parse(b.createdAt) || 0 : 0;
    if (ta !== tb) return ta - tb;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
  const roots = sortedByTime.filter((r) => !r.parentChallengeId || !byId[r.parentChallengeId]);
  const ordered = [];
  const visited = Object.create(null);
  const walkFrom = (startId) => {
    let curId = startId;
    while (
      curId &&
      byId[curId] &&
      !visited[curId] &&
      ordered.length < OPEN_CHALLENGE_SERIES_MAX_ROUNDS
    ) {
      visited[curId] = true;
      ordered.push(byId[curId]);
      curId = childByParent[curId] || '';
    }
  };
  for (let i = 0; i < roots.length; i++) {
    walkFrom(roots[i].id);
  }
  for (
    let i = 0;
    i < sortedByTime.length && ordered.length < OPEN_CHALLENGE_SERIES_MAX_ROUNDS;
    i++
  ) {
    if (!visited[sortedByTime[i].id]) {
      walkFrom(sortedByTime[i].id);
    }
  }
  return ordered;
}

function readOpenChallengeSeriesRounds_(docRef, seriesId, anchorChallenge) {
  const safeSeriesId = normalizeOpenChallengeSeriesId_(seriesId);
  if (!safeSeriesId) return [];

  const roundsById = Object.create(null);
  if (
    anchorChallenge &&
    anchorChallenge.id &&
    normalizeOpenChallengeSeriesId_(anchorChallenge.seriesId) === safeSeriesId
  ) {
    roundsById[anchorChallenge.id] = Object.assign({}, anchorChallenge, {
      entries: Array.isArray(anchorChallenge.entries) ? anchorChallenge.entries.slice() : [],
    });
  }

  let loadedViaV4 = false;
  if (!docRef && hasSheetsValuesMethod_('batchGet')) {
    const persistedSpreadsheetId = getPersistedSpreadsheetId_();
    const challengeHeaders = getCachedSheetHeadersForV4_(
      OPEN_CHALLENGES_SHEET_HEADER_CONFIG_,
      SHEET_INIT_CACHE_KEY_OPEN_CHALLENGES
    );
    const entryHeaders = getCachedSheetHeadersForV4_(
      OPEN_CHALLENGE_ENTRIES_SHEET_HEADER_CONFIG_,
      SHEET_INIT_CACHE_KEY_OPEN_CHALLENGE_ENTRIES
    );
    if (persistedSpreadsheetId && challengeHeaders && entryHeaders) {
      const cHeaderMap = buildHeaderIndexMap_(challengeHeaders);
      const eHeaderMap = buildHeaderIndexMap_(entryHeaders);
      const seriesColIdx = resolveHeaderIdx_(cHeaderMap, 'series id', -1);
      if (seriesColIdx >= 0) {
        try {
          const cLastCol = colIndexToLetter_(challengeHeaders.length - 1);
          const eLastCol = colIndexToLetter_(entryHeaders.length - 1);
          const batch = Sheets.Spreadsheets.Values.batchGet(persistedSpreadsheetId, {
            ranges: [
              OPEN_CHALLENGES_SHEET_NAME + '!A2:' + cLastCol,
              OPEN_CHALLENGE_ENTRIES_SHEET_NAME + '!A2:' + eLastCol,
            ],
          });
          if (batch && Array.isArray(batch.valueRanges) && batch.valueRanges.length >= 2) {
            const cRows = Array.isArray(batch.valueRanges[0] && batch.valueRanges[0].values)
              ? batch.valueRanges[0].values
              : [];
            const eRows = Array.isArray(batch.valueRanges[1] && batch.valueRanges[1].values)
              ? batch.valueRanges[1].values
              : [];
            const matchedIds = Object.create(null);
            let matchedCount = 0;
            for (
              let i = 0;
              i < cRows.length && matchedCount < OPEN_CHALLENGE_SERIES_MAX_ROUNDS;
              i++
            ) {
              const rowSeries =
                cRows[i] && cRows[i].length > seriesColIdx
                  ? normalizeOpenChallengeSeriesId_(unquoteSheetCell_(cRows[i][seriesColIdx]))
                  : '';
              if (rowSeries !== safeSeriesId) continue;
              const meta = parseOpenChallengeMetaRow_(cRows[i], '', cHeaderMap);
              if (meta && meta.id && !matchedIds[meta.id]) {
                matchedIds[meta.id] = true;
                roundsById[meta.id] = meta;
                matchedCount++;
              }
            }
            const eIdIdx = resolveHeaderIdx_(eHeaderMap, 'challenge id', 0);
            for (let j = 0; j < eRows.length; j++) {
              const r = eRows[j];
              if (!Array.isArray(r) || r.length === 0) continue;
              const cid = normalizeOpenChallengeId_(unquoteSheetCell_(r[eIdIdx]));
              if (!cid || !matchedIds[cid]) continue;
              const parsed = parseOpenChallengeEntryRow_(r, cid, eHeaderMap);
              if (parsed) {
                roundsById[cid].entries.push(parsed);
              }
            }
            loadedViaV4 = true;
          }
        } catch (v4SeriesErr) {
          console.warn(
            'Sheets v4 series lookup failed; falling back to SpreadsheetApp:',
            v4SeriesErr
          );
        }
      }
    }
  }

  if (!loadedViaV4) {
    const activeDoc = docRef || getActiveSpreadsheetAndPersistId_();
    const challengesSheet = activeDoc && activeDoc.getSheetByName(OPEN_CHALLENGES_SHEET_NAME);
    if (challengesSheet && challengesSheet.getLastRow() >= 2) {
      const cData = challengesSheet.getDataRange().getValues();
      const cHeaderMap = buildHeaderIndexMap_(cData[0]);
      const seriesColIdx = resolveHeaderIdx_(cHeaderMap, 'series id', -1);
      const matchedIds = Object.create(null);
      let matchedCount = 0;
      if (seriesColIdx >= 0) {
        for (let i = 1; i < cData.length && matchedCount < OPEN_CHALLENGE_SERIES_MAX_ROUNDS; i++) {
          const row = cData[i];
          const rowSeries =
            row && row.length > seriesColIdx
              ? normalizeOpenChallengeSeriesId_(unquoteSheetCell_(row[seriesColIdx]))
              : '';
          if (rowSeries !== safeSeriesId) continue;
          const meta = parseOpenChallengeMetaRow_(row, '', cHeaderMap);
          if (meta && meta.id && !matchedIds[meta.id]) {
            matchedIds[meta.id] = true;
            roundsById[meta.id] = meta;
            matchedCount++;
          }
        }
      }
      const entriesSheet = activeDoc.getSheetByName(OPEN_CHALLENGE_ENTRIES_SHEET_NAME);
      if (entriesSheet && entriesSheet.getLastRow() >= 2 && matchedCount > 0) {
        const eData = entriesSheet.getDataRange().getValues();
        const eHeaderMap = buildHeaderIndexMap_(eData[0]);
        const eIdIdx = resolveHeaderIdx_(eHeaderMap, 'challenge id', 0);
        for (let j = 1; j < eData.length; j++) {
          const r = eData[j];
          if (!Array.isArray(r) || r.length === 0) continue;
          const cid = normalizeOpenChallengeId_(unquoteSheetCell_(r[eIdIdx]));
          if (!cid || !matchedIds[cid]) continue;
          const parsed = parseOpenChallengeEntryRow_(r, cid, eHeaderMap);
          if (parsed) {
            roundsById[cid].entries.push(parsed);
          }
        }
      }
    }
  }

  // Ensure anchorChallenge entries are reflected if fresher than sheet read (e.g. just appended)
  if (
    anchorChallenge &&
    anchorChallenge.id &&
    roundsById[anchorChallenge.id] &&
    Array.isArray(anchorChallenge.entries) &&
    anchorChallenge.entries.length > roundsById[anchorChallenge.id].entries.length
  ) {
    roundsById[anchorChallenge.id].entries = anchorChallenge.entries.slice();
  }

  const allRounds = Object.keys(roundsById).map((id) => roundsById[id]);
  return orderOpenChallengeSeriesRounds_(allRounds);
}

function computeOpenChallengeSeriesRaw_(seriesId, orderedRounds) {
  const safeSeriesId = normalizeOpenChallengeSeriesId_(seriesId);
  if (!safeSeriesId || !Array.isArray(orderedRounds) || orderedRounds.length === 0) {
    return null;
  }
  const participantsByPid = Object.create(null);
  const ensureParticipant = (pid, name) => {
    if (!pid) return null;
    if (!participantsByPid[pid]) {
      participantsByPid[pid] = {
        participantId: pid,
        playerName: name || 'Player',
        wins: 0,
        draws: 0,
        losses: 0,
        roundsPlayed: 0,
      };
    } else if (name) {
      participantsByPid[pid].playerName = name;
    }
    return participantsByPid[pid];
  };

  let completedRounds = 0;
  const roundIds = [];
  for (let i = 0; i < orderedRounds.length && i < OPEN_CHALLENGE_SERIES_MAX_ROUNDS; i++) {
    const round = orderedRounds[i];
    if (!round || !round.id) continue;
    roundIds.push(round.id);
    const rawEntries = Array.isArray(round.entries) ? round.entries : [];
    // Deduplicate entries by participantId within a round
    const seenPid = Object.create(null);
    const dedupEntries = [];
    for (let j = 0; j < rawEntries.length; j++) {
      const e = rawEntries[j];
      const pid = sanitizeOpenChallengeParticipantId_(e && e.participantId);
      if (!pid || seenPid[pid]) continue;
      seenPid[pid] = true;
      dedupEntries.push(e);
      const rec = ensureParticipant(pid, sanitizeOpenChallengeName_(e.playerName));
      if (rec) rec.roundsPlayed++;
    }
    if (dedupEntries.length < 2) continue;
    completedRounds++;
    const ranked = rankOpenChallengeEntriesServer_(dedupEntries, round.gameId);
    const winners = ranked.filter((e) => e.rank === 1);
    const isTopTie = winners.length > 1;
    for (let k = 0; k < ranked.length; k++) {
      const rEntry = ranked[k];
      const pid = sanitizeOpenChallengeParticipantId_(rEntry.participantId);
      const rec = ensureParticipant(pid, sanitizeOpenChallengeName_(rEntry.playerName));
      if (!rec) continue;
      if (rEntry.rank === 1) {
        if (isTopTie) rec.draws++;
        else rec.wins++;
      } else {
        rec.losses++;
      }
    }
  }

  const participants = Object.keys(participantsByPid).map((pid) => participantsByPid[pid]);
  return {
    seriesId: safeSeriesId,
    roundIds: roundIds,
    totalRounds: roundIds.length,
    completedRounds: completedRounds,
    participants: participants,
  };
}

function getOrBuildOpenChallengeSeriesRaw_(challenge, docRef) {
  if (!challenge || typeof challenge !== 'object') return null;
  const seriesId = normalizeOpenChallengeSeriesId_(challenge.seriesId);
  if (!seriesId) return null;
  const cacheKey = OPEN_CHALLENGE_SERIES_CACHE_PREFIX + seriesId;
  const cached = safeCacheGetJson_(cacheKey);
  if (
    cached &&
    cached.seriesId === seriesId &&
    Array.isArray(cached.roundIds) &&
    Array.isArray(cached.participants)
  ) {
    return cached;
  }
  const rounds = readOpenChallengeSeriesRounds_(docRef || null, seriesId, challenge);
  const raw = computeOpenChallengeSeriesRaw_(seriesId, rounds);
  if (raw) {
    safeCachePutJson_(cacheKey, raw, OPEN_CHALLENGE_CACHE_TTL_SECONDS);
  }
  return raw;
}

function projectOpenChallengeSeriesSummary_(seriesRaw, currentChallengeId, callerParticipantId) {
  if (!seriesRaw || typeof seriesRaw !== 'object') return null;
  const callerPid = sanitizeOpenChallengeParticipantId_(callerParticipantId);
  const roundIds = Array.isArray(seriesRaw.roundIds) ? seriesRaw.roundIds : [];
  const idx = currentChallengeId ? roundIds.indexOf(currentChallengeId) : -1;
  const roundNumber = idx >= 0 ? idx + 1 : Math.max(1, Number(seriesRaw.totalRounds) || 1);
  const participants = (Array.isArray(seriesRaw.participants) ? seriesRaw.participants : [])
    .map((p) => ({
      playerName: p.playerName || 'Player',
      wins: Number(p.wins) || 0,
      draws: Number(p.draws) || 0,
      losses: Number(p.losses) || 0,
      roundsPlayed: Number(p.roundsPlayed) || 0,
      isMe: Boolean(callerPid && p.participantId && p.participantId === callerPid),
    }))
    .sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.draws !== a.draws) return b.draws - a.draws;
      if (a.losses !== b.losses) return a.losses - b.losses;
      return String(a.playerName).localeCompare(String(b.playerName));
    });
  return {
    seriesId: seriesRaw.seriesId,
    roundNumber: roundNumber,
    totalRounds: Math.max(roundNumber, Number(seriesRaw.totalRounds) || roundIds.length || 1),
    completedRounds: Number(seriesRaw.completedRounds) || 0,
    participants: participants,
  };
}

function sanitizeOpenChallengeForResponse_(challenge, callerParticipantId, seriesRawOpt) {
  if (!challenge || typeof challenge !== 'object') return null;
  const callerPid = sanitizeOpenChallengeParticipantId_(callerParticipantId);
  const creatorPid = sanitizeOpenChallengeParticipantId_(challenge.creatorParticipantId);
  const rawEntries = Array.isArray(challenge.entries) ? challenge.entries : [];
  const sanitizedEntries = [];
  for (let i = 0; i < rawEntries.length; i++) {
    const sanitized = sanitizeOpenChallengeEntryForResponse_(rawEntries[i], callerPid, creatorPid);
    if (sanitized) {
      sanitizedEntries.push(sanitized);
    }
  }
  const maxScoreNum = Number(challenge.maxScore);
  const maxScore = Number.isInteger(maxScoreNum) && maxScoreNum >= 1 ? maxScoreNum : null;
  const seriesId = normalizeOpenChallengeSeriesId_(challenge.seriesId);
  const parentChallengeId = normalizeOpenChallengeId_(challenge.parentChallengeId);
  let seriesSummary = null;
  if (seriesId) {
    const seriesRaw =
      seriesRawOpt !== undefined ? seriesRawOpt : getOrBuildOpenChallengeSeriesRaw_(challenge);
    seriesSummary = projectOpenChallengeSeriesSummary_(seriesRaw, challenge.id, callerPid);
  }
  const resp = {
    id: challenge.id,
    createdAt: challenge.createdAt,
    gameId: challenge.gameId,
    puzzleNum: challenge.puzzleNum,
    leagueSlug: challenge.leagueSlug,
    creatorName: challenge.creatorName,
    puzzleUrl: challenge.puzzleUrl,
    lang: challenge.lang,
    matchId: challenge.matchId || '',
    nextChallengeId: normalizeOpenChallengeId_(challenge.nextChallengeId),
    maxScore: maxScore,
    isCreator: Boolean(callerPid && creatorPid && callerPid === creatorPid),
    entries: sanitizedEntries,
  };
  if (seriesId) resp.seriesId = seriesId;
  if (parentChallengeId) resp.parentChallengeId = parentChallengeId;
  if (seriesSummary) resp.seriesSummary = seriesSummary;
  return resp;
}

function handleGetOpenChallenge_(params) {
  const challengeId = normalizeOpenChallengeId_(params && params.id);
  if (!challengeId) {
    return jsonResponse_({ status: 'error', message: 'Invalid challenge ID' });
  }
  const callerParticipantId = sanitizeOpenChallengeParticipantId_(params && params.participantId);

  const cacheKey = OPEN_CHALLENGE_CACHE_PREFIX + challengeId;
  const cached = safeCacheGetJson_(cacheKey);
  if (cached && cached.id === challengeId) {
    return jsonResponse_({
      status: 'success',
      challenge: sanitizeOpenChallengeForResponse_(cached, callerParticipantId),
    });
  }

  const rl = checkOpenChallengeRateLimit_('get_open_challenge', callerParticipantId);
  if (!rl.allowed) {
    return buildOpenChallengeRateLimitResponse_(rl);
  }

  if (cached && cached.notFound === true) {
    return jsonResponse_({ status: 'not_found', message: 'Challenge not found' });
  }

  const challenge = readOpenChallengeFromSheets_(null, challengeId);
  if (!challenge) {
    safeCachePutJson_(cacheKey, { notFound: true }, OPEN_CHALLENGE_NEGATIVE_CACHE_TTL_SECONDS);
    return jsonResponse_({ status: 'not_found', message: 'Challenge not found' });
  }
  safeCachePutJson_(cacheKey, challenge, OPEN_CHALLENGE_CACHE_TTL_SECONDS);
  return jsonResponse_({
    status: 'success',
    challenge: sanitizeOpenChallengeForResponse_(challenge, callerParticipantId),
  });
}

function isOpenChallengeParticipant_(challenge, participantId) {
  if (!challenge || typeof challenge !== 'object') return false;
  const safePid = sanitizeOpenChallengeParticipantId_(participantId);
  if (!safePid) return false;
  const creatorPid = sanitizeOpenChallengeParticipantId_(challenge.creatorParticipantId);
  if (creatorPid && creatorPid === safePid) return true;
  const entries = Array.isArray(challenge.entries) ? challenge.entries : [];
  for (let i = 0; i < entries.length; i++) {
    const entryPid = entries[i] && sanitizeOpenChallengeParticipantId_(entries[i].participantId);
    if (entryPid && entryPid === safePid) return true;
  }
  return false;
}

function handleCreateOpenChallenge_(payload) {
  const creatorName = sanitizeOpenChallengeName_(payload.creatorName || payload.name || '');
  if (!creatorName) {
    return jsonResponse_({ status: 'error', message: 'Creator name is required' });
  }
  const gameId = String(payload.gameId || '')
    .trim()
    .toLowerCase();
  const gameRules = getOpenChallengeGameRules_(gameId);
  if (!gameRules) {
    return jsonResponse_({ status: 'error', message: 'Invalid gameId' });
  }
  const hasSuppliedMaxScore =
    payload.maxScore !== undefined &&
    payload.maxScore !== null &&
    String(payload.maxScore).trim() !== '';
  const suppliedMaxScore = hasSuppliedMaxScore ? Number(payload.maxScore) : NaN;
  if (
    hasSuppliedMaxScore &&
    (!Number.isInteger(suppliedMaxScore) ||
      suppliedMaxScore < 1 ||
      suppliedMaxScore > gameRules.maxScore)
  ) {
    return jsonResponse_({ status: 'error', message: 'Invalid maxScore' });
  }
  const puzzleNum = Number(payload.puzzleNum) || 0;
  if (!Number.isInteger(puzzleNum) || puzzleNum < 0 || puzzleNum > 100000) {
    return jsonResponse_({ status: 'error', message: 'Invalid puzzleNum' });
  }
  const leagueSlug = String(payload.leagueSlug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 40);
  const matchId = sanitizeOpenChallengeMatchId_(payload.matchId);
  const lang = normalizeSupportedLocale_(payload.lang);
  const validatedPuzzleUrl = validateOpenChallengePuzzleUrl_(payload.puzzleUrl);
  if (!validatedPuzzleUrl.valid) {
    return jsonResponse_({ status: 'error', message: 'Invalid puzzleUrl' });
  }
  const puzzleUrl = validatedPuzzleUrl.url;
  const creatorParticipantId = sanitizeOpenChallengeParticipantId_(payload.participantId);
  if (!creatorParticipantId) {
    return jsonResponse_({ status: 'error', message: 'Invalid participantId' });
  }
  const rawParentChallengeId =
    payload.parentChallengeId !== undefined && payload.parentChallengeId !== null
      ? String(payload.parentChallengeId).trim()
      : '';
  const parentChallengeId = rawParentChallengeId
    ? normalizeOpenChallengeId_(rawParentChallengeId)
    : '';
  if (rawParentChallengeId && !parentChallengeId) {
    return jsonResponse_({ status: 'error', message: 'Invalid parentChallengeId' });
  }

  const rl = checkOpenChallengeRateLimit_('create_open_challenge', creatorParticipantId);
  if (!rl.allowed) {
    return buildOpenChallengeRateLimitResponse_(rl);
  }

  let initialEntry = null;
  if (payload.initialEntry !== undefined && payload.initialEntry !== null) {
    initialEntry = parseOpenChallengeEntryInput_(
      Object.assign({}, payload.initialEntry, {
        playerName: creatorName,
        participantId: creatorParticipantId,
      }),
      gameId
    );
    if (!initialEntry) {
      return jsonResponse_({ status: 'error', message: 'Invalid initial entry payload' });
    }
    if (hasSuppliedMaxScore && initialEntry.maxScore !== suppliedMaxScore) {
      return jsonResponse_({ status: 'error', message: 'Invalid initial entry payload' });
    }
  }
  const challengeMaxScore = hasSuppliedMaxScore
    ? suppliedMaxScore
    : initialEntry
      ? initialEntry.maxScore
      : gameRules.maxScore;

  const createdAt = new Date().toISOString();
  const buildOpenChallengeRowBuilders = (id, seriesIdVal, parentIdVal) => ({
    challengeRowBuilder: (liveHeaders) =>
      sanitizeRow(
        buildOpenChallengeRow_(liveHeaders, {
          id: id,
          createdAt: createdAt,
          gameId: gameId,
          puzzleNum: puzzleNum,
          leagueSlug: leagueSlug,
          creatorName: creatorName,
          creatorParticipantId: creatorParticipantId,
          puzzleUrl: puzzleUrl,
          lang: lang,
          matchId: matchId,
          nextChallengeId: '',
          maxScore: challengeMaxScore,
          seriesId: seriesIdVal || '',
          parentChallengeId: parentIdVal || '',
        })
      ),
    initialEntryRowBuilder: initialEntry
      ? (liveHeaders) => sanitizeRow(buildOpenChallengeEntryRow_(liveHeaders, id, initialEntry))
      : null,
  });
  let challengeId = generateOpenChallengeId_();
  let challengeRowBuilder;
  let initialEntryRowBuilder;

  const persistedSpreadsheetId = getPersistedSpreadsheetId_();
  const canUseV4Create = Boolean(
    persistedSpreadsheetId &&
    hasSheetsValuesMethod_('batchGet') &&
    hasSheetsValuesMethod_('append') &&
    getCachedSheetHeadersForV4_(
      OPEN_CHALLENGES_SHEET_HEADER_CONFIG_,
      SHEET_INIT_CACHE_KEY_OPEN_CHALLENGES
    ) &&
    (!initialEntry ||
      getCachedSheetHeadersForV4_(
        OPEN_CHALLENGE_ENTRIES_SHEET_HEADER_CONFIG_,
        SHEET_INIT_CACHE_KEY_OPEN_CHALLENGE_ENTRIES
      ))
  );
  let doc = canUseV4Create ? null : getActiveSpreadsheetAndPersistId_();

  const lockHandle = acquireSheetWriteLock_(OPEN_CHALLENGE_LOCK_TIMEOUT_MS);
  if (!lockHandle.acquired) {
    return jsonResponse_({
      status: 'error',
      code: 'lock_timeout',
      retryable: true,
      message: 'Server busy, please retry',
    });
  }
  let challenge;
  let rematchCoalesced = false;
  let rematchLinkStatus = '';
  try {
    const existingLookup = readExistingOpenChallengeIds_(doc);
    const existingIds = existingLookup.existingIds;
    doc = existingLookup.doc;

    let canLinkParent = false;
    let resolvedSeriesId = '';
    let resolvedParentChallengeId = '';
    if (parentChallengeId && existingIds.has(parentChallengeId)) {
      const parentReadState = { doc: doc };
      const parentChallenge = readOpenChallengeFromSheets_(doc, parentChallengeId, parentReadState);
      doc = parentReadState.doc;
      if (parentChallenge) {
        if (!isOpenChallengeParticipant_(parentChallenge, creatorParticipantId)) {
          rematchLinkStatus = 'not_participant';
        } else {
          const existingNextId = normalizeOpenChallengeId_(parentChallenge.nextChallengeId);
          if (existingNextId && existingNextId !== parentChallengeId) {
            const nextReadState = { doc: doc };
            const existingNextChallenge = readOpenChallengeFromSheets_(
              doc,
              existingNextId,
              nextReadState
            );
            doc = nextReadState.doc;
            if (existingNextChallenge) {
              if (!Array.isArray(existingNextChallenge.entries)) {
                existingNextChallenge.entries = [];
              }
              if (initialEntry) {
                const existingPuzzleNum = Number(existingNextChallenge.puzzleNum) || 0;
                const existingLeagueSlug = String(existingNextChallenge.leagueSlug || '')
                  .trim()
                  .toLowerCase();
                const existingMatchId = sanitizeOpenChallengeMatchId_(
                  existingNextChallenge.matchId
                );
                const scopeMatches =
                  existingNextChallenge.gameId === gameId &&
                  (existingPuzzleNum === 0 || puzzleNum === existingPuzzleNum) &&
                  existingLeagueSlug === leagueSlug &&
                  existingMatchId === matchId;
                const alreadySubmitted = existingNextChallenge.entries.some(
                  (e) => e && e.participantId && e.participantId === creatorParticipantId
                );
                if (
                  scopeMatches &&
                  !alreadySubmitted &&
                  existingNextChallenge.entries.length < OPEN_CHALLENGE_MAX_ENTRIES
                ) {
                  const gameRules = getOpenChallengeGameRules_(existingNextChallenge.gameId);
                  const storedNextMaxScore = Number(existingNextChallenge.maxScore);
                  const firstNextEntry =
                    existingNextChallenge.entries.length > 0
                      ? existingNextChallenge.entries[0]
                      : null;
                  const isCreatorFirstNextEntry = Boolean(
                    firstNextEntry &&
                    firstNextEntry.participantId &&
                    existingNextChallenge.creatorParticipantId &&
                    firstNextEntry.participantId === existingNextChallenge.creatorParticipantId
                  );
                  const creatorFirstNextMaxScore = isCreatorFirstNextEntry
                    ? Number(firstNextEntry.maxScore)
                    : NaN;
                  const candidateMaxScore = Number(initialEntry.maxScore);
                  const pinnedMaxScore =
                    gameRules &&
                    Number.isInteger(storedNextMaxScore) &&
                    storedNextMaxScore >= 1 &&
                    storedNextMaxScore <= gameRules.maxScore
                      ? storedNextMaxScore
                      : gameRules &&
                          Number.isInteger(creatorFirstNextMaxScore) &&
                          creatorFirstNextMaxScore >= 1 &&
                          creatorFirstNextMaxScore <= gameRules.maxScore
                        ? creatorFirstNextMaxScore
                        : gameRules &&
                            Number.isInteger(candidateMaxScore) &&
                            candidateMaxScore >= 1 &&
                            candidateMaxScore <= gameRules.maxScore
                          ? candidateMaxScore
                          : gameRules
                            ? gameRules.maxScore
                            : initialEntry.maxScore;
                  if (initialEntry.score <= pinnedMaxScore) {
                    initialEntry.maxScore = pinnedMaxScore;
                    doc = appendOpenChallengeRow_(
                      OPEN_CHALLENGE_ENTRIES_SHEET_NAME,
                      OPEN_CHALLENGE_ENTRIES_HEADERS,
                      (liveHeaders) =>
                        sanitizeRow(
                          buildOpenChallengeEntryRow_(
                            liveHeaders,
                            existingNextChallenge.id,
                            initialEntry
                          )
                        ),
                      doc,
                      true
                    );
                    existingNextChallenge.entries.push(initialEntry);
                    if (existingNextChallenge.seriesId) {
                      invalidateOpenChallengeSeriesCache_(existingNextChallenge.seriesId);
                    }
                  }
                }
              }
              const coalescedCacheKey = OPEN_CHALLENGE_CACHE_PREFIX + existingNextChallenge.id;
              safeCachePutJson_(
                coalescedCacheKey,
                existingNextChallenge,
                OPEN_CHALLENGE_CACHE_TTL_SECONDS
              );
              challenge = existingNextChallenge;
              rematchCoalesced = true;
            }
          } else {
            canLinkParent = true;
            resolvedParentChallengeId = parentChallengeId;
            resolvedSeriesId =
              normalizeOpenChallengeSeriesId_(parentChallenge.seriesId) ||
              generateOpenChallengeSeriesId_();
          }
        }
      }
    }

    if (!rematchCoalesced) {
      if (!challengeId || existingIds.has(challengeId)) {
        challengeId = '';
        for (let attempt = 1; attempt <= OPEN_CHALLENGE_ID_MAX_RETRIES; attempt++) {
          const candidate = generateOpenChallengeId_();
          if (candidate && !existingIds.has(candidate)) {
            challengeId = candidate;
            break;
          }
        }
        if (!challengeId) {
          return jsonResponse_({
            status: 'error',
            message: 'Failed to generate unique challenge ID, please retry',
          });
        }
      }
      ({ challengeRowBuilder, initialEntryRowBuilder } = buildOpenChallengeRowBuilders(
        challengeId,
        resolvedSeriesId,
        resolvedParentChallengeId
      ));

      doc = appendOpenChallengeRow_(
        OPEN_CHALLENGES_SHEET_NAME,
        OPEN_CHALLENGE_HEADERS,
        challengeRowBuilder,
        doc,
        true
      );

      const entries = [];
      if (initialEntry) {
        doc = appendOpenChallengeRow_(
          OPEN_CHALLENGE_ENTRIES_SHEET_NAME,
          OPEN_CHALLENGE_ENTRIES_HEADERS,
          initialEntryRowBuilder,
          doc,
          true
        );
        entries.push(initialEntry);
      }

      challenge = {
        id: challengeId,
        createdAt: createdAt,
        gameId: gameId,
        puzzleNum: puzzleNum,
        leagueSlug: leagueSlug,
        creatorName: creatorName,
        creatorParticipantId: creatorParticipantId,
        puzzleUrl: puzzleUrl,
        lang: lang,
        matchId: matchId,
        nextChallengeId: '',
        maxScore: challengeMaxScore,
        seriesId: resolvedSeriesId,
        parentChallengeId: resolvedParentChallengeId,
        entries: entries,
      };

      const keysToInvalidate = [OPEN_CHALLENGE_CACHE_PREFIX + challenge.id];
      if (canLinkParent && parentChallengeId && parentChallengeId !== challengeId) {
        const linkRes = linkParentOpenChallenge_(
          doc,
          parentChallengeId,
          challengeId,
          existingLookup.rowNumberById ? existingLookup.rowNumberById[parentChallengeId] : null,
          resolvedSeriesId
        );
        doc = linkRes.doc || doc;
        if (linkRes.linked) {
          keysToInvalidate.push(OPEN_CHALLENGE_CACHE_PREFIX + parentChallengeId);
        }
      }
      if (resolvedSeriesId) {
        keysToInvalidate.push(OPEN_CHALLENGE_SERIES_CACHE_PREFIX + resolvedSeriesId);
      }

      const cacheKey = OPEN_CHALLENGE_CACHE_PREFIX + challenge.id;
      safeCacheRemoveKeys_(keysToInvalidate);
      safeCachePutJson_(cacheKey, challenge, OPEN_CHALLENGE_CACHE_TTL_SECONDS);
    }
  } finally {
    releaseSheetWriteLock_(lockHandle, 'Open Challenge');
  }

  const responsePayload = {
    status: 'success',
    challenge: sanitizeOpenChallengeForResponse_(challenge, creatorParticipantId),
  };
  if (rematchCoalesced) {
    responsePayload.rematchCoalesced = true;
  }
  if (rematchLinkStatus) {
    responsePayload.rematchLinkStatus = rematchLinkStatus;
  }
  return jsonResponse_(responsePayload);
}

function handleSubmitOpenChallengeEntry_(payload) {
  const challengeId = normalizeOpenChallengeId_(payload.challengeId || payload.id);
  if (!challengeId) {
    return jsonResponse_({ status: 'error', message: 'Invalid challenge ID' });
  }
  const suppliedGameId =
    payload.gameId !== undefined && payload.gameId !== null && String(payload.gameId).trim() !== ''
      ? String(payload.gameId).trim().toLowerCase()
      : '';
  if (suppliedGameId && !getOpenChallengeGameRules_(suppliedGameId)) {
    return jsonResponse_({ status: 'error', message: 'Invalid gameId' });
  }
  const participantId = sanitizeOpenChallengeParticipantId_(payload.participantId);
  if (!participantId) {
    return jsonResponse_({ status: 'error', message: 'Invalid participantId' });
  }
  const hasSuppliedPuzzleNum =
    payload.puzzleNum !== undefined &&
    payload.puzzleNum !== null &&
    String(payload.puzzleNum).trim() !== '';
  const suppliedPuzzleNum = hasSuppliedPuzzleNum ? Number(payload.puzzleNum) : null;
  if (
    hasSuppliedPuzzleNum &&
    (!Number.isInteger(suppliedPuzzleNum) || suppliedPuzzleNum < 0 || suppliedPuzzleNum > 100000)
  ) {
    return jsonResponse_({ status: 'error', message: 'Invalid puzzleNum' });
  }
  const hasSuppliedLeagueSlug = payload.leagueSlug !== undefined && payload.leagueSlug !== null;
  const suppliedLeagueSlug = hasSuppliedLeagueSlug
    ? String(payload.leagueSlug)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '')
        .slice(0, 40)
    : '';
  const hasSuppliedMatchIdField = payload.matchId !== undefined && payload.matchId !== null;
  const suppliedMatchId = hasSuppliedMatchIdField
    ? sanitizeOpenChallengeMatchId_(payload.matchId)
    : '';

  const rl = checkOpenChallengeRateLimit_('submit_open_challenge_entry', participantId);
  if (!rl.allowed) {
    return buildOpenChallengeRateLimitResponse_(rl);
  }

  const cacheKey = OPEN_CHALLENGE_CACHE_PREFIX + challengeId;
  const preParsedEntry = suppliedGameId
    ? parseOpenChallengeEntryInput_(payload, suppliedGameId)
    : null;

  const persistedSpreadsheetId = getPersistedSpreadsheetId_();
  const canUseV4Submit = Boolean(
    persistedSpreadsheetId &&
    hasSheetsValuesMethod_('append') &&
    getCachedSheetHeadersForV4_(
      OPEN_CHALLENGE_ENTRIES_SHEET_HEADER_CONFIG_,
      SHEET_INIT_CACHE_KEY_OPEN_CHALLENGE_ENTRIES
    ) &&
    ((hasSheetsValuesMethod_('batchGet') &&
      getCachedSheetHeadersForV4_(
        OPEN_CHALLENGES_SHEET_HEADER_CONFIG_,
        SHEET_INIT_CACHE_KEY_OPEN_CHALLENGES
      )) ||
      safeCacheGetJson_(cacheKey))
  );
  let doc = canUseV4Submit ? null : getActiveSpreadsheetAndPersistId_();

  const lockHandle = acquireSheetWriteLock_(OPEN_CHALLENGE_LOCK_TIMEOUT_MS);
  if (!lockHandle.acquired) {
    return jsonResponse_({
      status: 'error',
      code: 'lock_timeout',
      retryable: true,
      message: 'Server busy, please retry',
    });
  }
  let resultDuplicate;
  let resultEntry;
  let resultChallenge;
  try {
    const cached = safeCacheGetJson_(cacheKey);
    let challenge =
      cached && cached.id === challengeId && Array.isArray(cached.entries) ? cached : null;

    if (!challenge) {
      const readState = { doc: doc };
      challenge = readOpenChallengeFromSheets_(doc, challengeId, readState);
      doc = readState.doc;
    }
    if (!challenge) {
      return jsonResponse_({ status: 'not_found', message: 'Challenge not found' });
    }
    if (suppliedGameId && suppliedGameId !== challenge.gameId) {
      return jsonResponse_({ status: 'error', message: 'Game ID mismatch for challenge' });
    }
    const storedPuzzleNum = Number(challenge.puzzleNum) || 0;
    if (hasSuppliedPuzzleNum && storedPuzzleNum > 0 && suppliedPuzzleNum !== storedPuzzleNum) {
      return jsonResponse_({ status: 'error', message: 'Puzzle number mismatch for challenge' });
    }
    const storedLeagueSlug = String(challenge.leagueSlug || '')
      .trim()
      .toLowerCase();
    if (hasSuppliedLeagueSlug && suppliedLeagueSlug !== storedLeagueSlug) {
      return jsonResponse_({ status: 'error', message: 'League mismatch for challenge' });
    }
    const storedMatchId = sanitizeOpenChallengeMatchId_(challenge.matchId);
    if (storedMatchId) {
      if (hasSuppliedMatchIdField && suppliedMatchId !== storedMatchId) {
        return jsonResponse_({ status: 'error', message: 'Match ID mismatch for challenge' });
      }
    } else if (suppliedMatchId && !(challenge.gameId === 'linem_up' && storedLeagueSlug)) {
      return jsonResponse_({ status: 'error', message: 'Match ID mismatch for challenge' });
    }

    const entry =
      suppliedGameId && suppliedGameId === challenge.gameId
        ? preParsedEntry
        : parseOpenChallengeEntryInput_(payload, challenge.gameId);
    if (!entry) {
      return jsonResponse_({ status: 'error', message: 'Invalid challenge entry payload' });
    }

    const gameRules = getOpenChallengeGameRules_(challenge.gameId);
    const storedChallengeMaxScore = Number(challenge.maxScore);
    const firstEntry =
      Array.isArray(challenge.entries) && challenge.entries.length > 0
        ? challenge.entries[0]
        : null;
    const isCreatorFirstEntry = Boolean(
      firstEntry &&
      firstEntry.participantId &&
      challenge.creatorParticipantId &&
      firstEntry.participantId === challenge.creatorParticipantId
    );
    const creatorFirstEntryMaxScore = isCreatorFirstEntry ? Number(firstEntry.maxScore) : NaN;
    let pinnedMaxScore = null;
    if (
      Number.isInteger(storedChallengeMaxScore) &&
      storedChallengeMaxScore >= 1 &&
      storedChallengeMaxScore <= gameRules.maxScore
    ) {
      pinnedMaxScore = storedChallengeMaxScore;
    } else if (
      Number.isInteger(creatorFirstEntryMaxScore) &&
      creatorFirstEntryMaxScore >= 1 &&
      creatorFirstEntryMaxScore <= gameRules.maxScore
    ) {
      pinnedMaxScore = creatorFirstEntryMaxScore;
    }

    if (pinnedMaxScore !== null) {
      if (entry.score > pinnedMaxScore) {
        return jsonResponse_({ status: 'error', message: 'Invalid challenge entry payload' });
      }
      if (entry.maxScore !== pinnedMaxScore) {
        entry.maxScore = pinnedMaxScore;
      }
    } else if (entry.score > gameRules.maxScore) {
      return jsonResponse_({ status: 'error', message: 'Invalid challenge entry payload' });
    }

    // Idempotent check: if this participant already submitted, preserve their original entry
    const existing = challenge.entries.find(
      (e) => e.participantId && e.participantId === entry.participantId
    );
    if (existing) {
      safeCachePutJson_(cacheKey, challenge, OPEN_CHALLENGE_CACHE_TTL_SECONDS);
      resultDuplicate = true;
      resultEntry = existing;
      resultChallenge = challenge;
    } else if (challenge.entries.length >= OPEN_CHALLENGE_MAX_ENTRIES) {
      return jsonResponse_({ status: 'error', message: 'Challenge participant limit reached' });
    } else {
      appendOpenChallengeRow_(
        OPEN_CHALLENGE_ENTRIES_SHEET_NAME,
        OPEN_CHALLENGE_ENTRIES_HEADERS,
        (liveHeaders) => sanitizeRow(buildOpenChallengeEntryRow_(liveHeaders, challengeId, entry)),
        doc,
        true
      );

      challenge.entries.push(entry);
      safeCachePutJson_(cacheKey, challenge, OPEN_CHALLENGE_CACHE_TTL_SECONDS);
      if (challenge.seriesId) {
        invalidateOpenChallengeSeriesCache_(challenge.seriesId);
      }
      resultDuplicate = false;
      resultEntry = entry;
      resultChallenge = challenge;
    }
  } finally {
    releaseSheetWriteLock_(lockHandle, 'Open Challenge');
  }

  return jsonResponse_({
    status: 'success',
    duplicate: resultDuplicate,
    entry: sanitizeOpenChallengeEntryForResponse_(
      resultEntry,
      participantId,
      resultChallenge.creatorParticipantId
    ),
    challenge: sanitizeOpenChallengeForResponse_(resultChallenge, participantId),
  });
}

/**
 * Removes Open Challenges and child entries older than OPEN_CHALLENGE_TTL_DAYS (30 days).
 * Uses DocumentLock and batched setValues + deleteRows compaction to stay well under
 * Apps Script trigger execution limits.
 */
function pruneExpiredOpenChallenges(nowMsOverride) {
  const timer = createExecutionTimer_();
  const lockHandle = acquireOpenChallengeDocumentLock_(OPEN_CHALLENGE_LOCK_TIMEOUT_MS);
  if (!lockHandle.acquired) {
    console.warn(
      '[pruneExpiredOpenChallenges] Skipped due to lock_timeout (could not acquire document lock within ' +
        OPEN_CHALLENGE_LOCK_TIMEOUT_MS +
        'ms).'
    );
    return {
      prunedChallenges: 0,
      prunedEntries: 0,
      remainingChallenges: 0,
      remainingEntries: 0,
      skipped: true,
      reason: 'lock_timeout',
    };
  }
  try {
    const nowMs =
      typeof nowMsOverride === 'number' && Number.isFinite(nowMsOverride)
        ? nowMsOverride
        : Date.now();
    const cutoffMs = nowMs - OPEN_CHALLENGE_TTL_DAYS * 86400 * 1000;
    const doc = getActiveSpreadsheetAndPersistId_();

    const expiredIds = new Set();
    const activeIds = new Set();
    let prunedChallenges = 0;
    let remainingChallenges = 0;
    let partial = false;

    const challengesSheet = doc.getSheetByName(OPEN_CHALLENGES_SHEET_NAME);
    if (challengesSheet && challengesSheet.getLastRow() >= 2) {
      if (timer.isExpired()) {
        partial = true;
        remainingChallenges = challengesSheet.getLastRow() - 1;
      } else {
        const cData = challengesSheet.getDataRange().getValues();
        const cHeaderMap = buildHeaderIndexMap_(cData[0]);
        const cIdIdx = resolveHeaderIdx_(cHeaderMap, 'challenge id', 0);
        const cCreatedAtIdx = resolveHeaderIdx_(cHeaderMap, 'created at', 1);
        const numCols = cData[0].length || OPEN_CHALLENGE_HEADERS.length;
        const keptRows = [];
        for (let i = 1; i < cData.length; i++) {
          if (timer.isExpired()) {
            partial = true;
            break;
          }
          const row = cData[i];
          const id = normalizeOpenChallengeId_(unquoteSheetCell_(row[cIdIdx]));
          const createdAtMs = parseSheetTimestampMs_(row[cCreatedAtIdx]);
          if (Number.isFinite(createdAtMs) && createdAtMs < cutoffMs) {
            prunedChallenges += 1;
            if (id) expiredIds.add(id);
          } else {
            keptRows.push(row);
            if (id) activeIds.add(id);
          }
        }
        if (partial) {
          prunedChallenges = 0;
          expiredIds.clear();
          remainingChallenges = cData.length - 1;
        } else {
          remainingChallenges = keptRows.length;
          if (prunedChallenges > 0) {
            if (timer.isExpired()) {
              partial = true;
              prunedChallenges = 0;
              expiredIds.clear();
              remainingChallenges = cData.length - 1;
            } else {
              if (keptRows.length > 0) {
                const normalizedKeptRows = keptRows.map((r) => {
                  const copy = Array.isArray(r) ? r.slice(0, numCols) : [];
                  while (copy.length < numCols) copy.push('');
                  return sanitizeRow(copy);
                });
                challengesSheet
                  .getRange(2, 1, normalizedKeptRows.length, numCols)
                  .setValues(normalizedKeptRows);
              }
              challengesSheet.deleteRows(2 + keptRows.length, prunedChallenges);
            }
          }
        }
      }
    }

    let prunedEntries = 0;
    let remainingEntries = 0;
    const entriesSheet = doc.getSheetByName(OPEN_CHALLENGE_ENTRIES_SHEET_NAME);
    if (!partial && entriesSheet && entriesSheet.getLastRow() >= 2) {
      if (timer.isExpired()) {
        partial = true;
        remainingEntries = entriesSheet.getLastRow() - 1;
      } else {
        const eData = entriesSheet.getDataRange().getValues();
        const eHeaderMap = buildHeaderIndexMap_(eData[0]);
        const eIdIdx = resolveHeaderIdx_(eHeaderMap, 'challenge id', 0);
        const eSubmittedAtIdx = resolveHeaderIdx_(eHeaderMap, 'submitted at', 10);
        const numCols = eData[0].length || OPEN_CHALLENGE_ENTRIES_HEADERS.length;
        const keptEntryRows = [];
        for (let j = 1; j < eData.length; j++) {
          if (timer.isExpired()) {
            partial = true;
            break;
          }
          const row = eData[j];
          const entryChallengeId = normalizeOpenChallengeId_(unquoteSheetCell_(row[eIdIdx]));
          const submittedAtMs = parseSheetTimestampMs_(row[eSubmittedAtIdx]);
          const isExpiredByParent = Boolean(entryChallengeId && expiredIds.has(entryChallengeId));
          const isExpiredOrphan =
            (!entryChallengeId || !activeIds.has(entryChallengeId)) &&
            Number.isFinite(submittedAtMs) &&
            submittedAtMs < cutoffMs;
          if (isExpiredByParent || isExpiredOrphan) {
            prunedEntries += 1;
          } else {
            keptEntryRows.push(row);
          }
        }
        if (partial) {
          prunedEntries = 0;
          remainingEntries = eData.length - 1;
        } else {
          remainingEntries = keptEntryRows.length;
          if (prunedEntries > 0) {
            if (timer.isExpired()) {
              partial = true;
              prunedEntries = 0;
              remainingEntries = eData.length - 1;
            } else {
              if (keptEntryRows.length > 0) {
                entriesSheet
                  .getRange(2, 1, keptEntryRows.length, numCols)
                  .setValues(keptEntryRows.map(sanitizeRow));
              }
              entriesSheet.deleteRows(2 + keptEntryRows.length, prunedEntries);
            }
          }
        }
      }
    }

    if (expiredIds.size > 0) {
      const expiredCacheKeys = [];
      expiredIds.forEach((id) => {
        expiredCacheKeys.push(OPEN_CHALLENGE_CACHE_PREFIX + id);
      });
      safeCacheRemoveKeys_(expiredCacheKeys);
    }

    const result = {
      prunedChallenges: prunedChallenges,
      prunedEntries: prunedEntries,
      remainingChallenges: remainingChallenges,
      remainingEntries: remainingEntries,
      cutoffIso: new Date(cutoffMs).toISOString(),
      partial: partial,
    };
    if (partial) {
      result.reason = 'time_budget_exceeded';
      result.elapsedMs = timer.elapsedMs();
    }
    return result;
  } finally {
    releaseOpenChallengeLock_(lockHandle);
  }
}

// ──────────────────────────────────────────────────────────────────────────
// Global Daily & Weekly Arcade Leaderboard (Google Sheets + CacheService)
// ──────────────────────────────────────────────────────────────────────────

function formatDailyLeaderboardUtcDate_(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput || Date.now());
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

function getDailyLeaderboardWindowDates_(todayUtc, days) {
  const parts = String(todayUtc || '')
    .split('-')
    .map(Number);
  const baseMs =
    parts.length === 3 && parts.every(Number.isFinite)
      ? Date.UTC(parts[0], parts[1] - 1, parts[2])
      : Date.now();
  const set = new Set();
  for (let i = 0; i < days; i++) {
    set.add(formatDailyLeaderboardUtcDate_(new Date(baseMs - i * 86400 * 1000)));
  }
  return set;
}

function isValidDailyLeaderboardParticipantId_(raw) {
  if (raw === undefined || raw === null) return false;
  const trimmed = String(raw).trim();
  return /^[a-zA-Z0-9_-]{6,64}$/.test(trimmed);
}

function normalizeDailyLeaderboardPoints_(gameId, rawScore, rawMaxScore, rawWon) {
  const rules = getOpenChallengeGameRules_(gameId);
  if (!rules || !rules.maxScore || rules.maxScore <= 0) {
    return { valid: false, reason: 'Invalid gameId' };
  }
  let effectiveMax = rules.maxScore;
  if (rawMaxScore !== undefined && rawMaxScore !== null && rawMaxScore !== '') {
    const numMax = Number(rawMaxScore);
    if (!Number.isFinite(numMax) || numMax < 1 || numMax > rules.maxScore) {
      return { valid: false, reason: 'Max score out of bounds for ' + gameId };
    }
    effectiveMax = numMax;
  }
  const numScore = Number(rawScore);
  if (!Number.isFinite(numScore) || numScore < 0 || numScore > effectiveMax) {
    return { valid: false, reason: 'Score out of bounds for ' + gameId };
  }
  let normalized;
  if (rules.lowerIsBetter) {
    if (rawWon === false || (rawWon === undefined && numScore <= 0)) {
      normalized = 0;
    } else {
      const clampedScore = Math.max(1, Math.min(effectiveMax, numScore));
      normalized = Math.max(
        0,
        Math.min(100, Math.round(((effectiveMax - clampedScore + 1) / effectiveMax) * 100))
      );
    }
  } else {
    normalized = Math.max(0, Math.min(100, Math.round((numScore / effectiveMax) * 100)));
  }
  return {
    valid: true,
    rawScore: numScore,
    maxScore: effectiveMax,
    normalizedPoints: normalized,
  };
}

function getDailyLeaderboardCacheKey_(period, utcDate) {
  return DAILY_LEADERBOARD_CACHE_PREFIX + period + '_' + utcDate;
}

function getDailyLeaderboardIndexCacheKey_(period, utcDate, version, bucket) {
  return (
    DAILY_LEADERBOARD_CACHE_PREFIX + 'idx_' + period + '_' + utcDate + '_' + version + '_' + bucket
  );
}

function hashDailyLeaderboardBucket_(participantId, numBuckets) {
  return hashFnv1aBucket_(participantId, numBuckets);
}

function formatSheetPlainTextDate_(utcDate) {
  const s = String(utcDate || '').trim();
  if (!s) return '';
  return s.charAt(0) === "'" ? s : "'" + s;
}

function getSpreadsheetTimeZoneSafe_(doc) {
  try {
    const activeDoc = doc || getActiveSpreadsheetAndPersistId_();
    if (activeDoc && typeof activeDoc.getSpreadsheetTimeZone === 'function') {
      const tz = activeDoc.getSpreadsheetTimeZone();
      if (tz) return tz;
    }
  } catch (_) {}
  try {
    if (typeof Session !== 'undefined' && typeof Session.getScriptTimeZone === 'function') {
      const tz = Session.getScriptTimeZone();
      if (tz) return tz;
    }
  } catch (_) {}
  return 'UTC';
}

const DAILY_LEADERBOARD_SHEET_HEADER_CONFIG_ = {
  cacheKey: SHEET_HEADERS_CACHE_KEY_DAILY_LEADERBOARD,
  defaultHeaders: DAILY_LEADERBOARD_HEADERS,
  fontColor: '#39ff14',
  expectedCols: DAILY_LEADERBOARD_HEADERS.map((name) => ({
    name: name,
    exact: [name.toLowerCase()],
  })),
};

function markDailyLeaderboardSheetInitialized_() {
  safeCachePutJson_(SHEET_INIT_CACHE_KEY_DAILY_LEADERBOARD, true, SHEET_HEADERS_CACHE_TTL_SECONDS);
}

function ensureDailyLeaderboardHeaders_(sheet) {
  const headers = ensureSheetHeaders_(sheet, DAILY_LEADERBOARD_SHEET_HEADER_CONFIG_);
  markDailyLeaderboardSheetInitialized_();
  return headers;
}

function getDailyLeaderboardColIndices_(headers) {
  const headerMap = buildHeaderIndexMap_(headers || DAILY_LEADERBOARD_HEADERS);
  return {
    headerMap: headerMap,
    utcDateIdx: resolveHeaderIdx_(headerMap, 'utc date', 0),
    participantIdIdx: resolveHeaderIdx_(headerMap, 'participant id', 1),
    playerNameIdx: resolveHeaderIdx_(headerMap, 'player name', 2),
    gameIdIdx: resolveHeaderIdx_(headerMap, 'game id', 3),
    rawScoreIdx: resolveHeaderIdx_(headerMap, 'raw score', 4),
    maxScoreIdx: resolveHeaderIdx_(headerMap, 'max score', 5),
    normalizedPointsIdx: resolveHeaderIdx_(headerMap, 'normalized points', 6),
    updatedAtIdx: resolveHeaderIdx_(headerMap, 'updated at', 7),
  };
}

function readDailyLeaderboardRowsViaSheetsV4_(spreadsheetId) {
  if (!spreadsheetId || !hasSheetsValuesMethod_('get')) {
    return { ok: false, rows: [], headers: null };
  }
  const headers = getCachedSheetHeadersForV4_(
    DAILY_LEADERBOARD_SHEET_HEADER_CONFIG_,
    SHEET_INIT_CACHE_KEY_DAILY_LEADERBOARD
  );
  if (!headers) {
    return { ok: false, rows: [], headers: null };
  }
  try {
    const endCol = colIndexToLetter_(headers.length - 1);
    const res = Sheets.Spreadsheets.Values.get(
      spreadsheetId,
      "'" + DAILY_LEADERBOARD_SHEET_NAME + "'!A2:" + endCol
    );
    const rows = res && Array.isArray(res.values) ? res.values : [];
    return { ok: true, rows: rows, headers: headers };
  } catch (v4ReadErr) {
    console.warn(
      'Sheets v4 read failed for ' +
        DAILY_LEADERBOARD_SHEET_NAME +
        '; falling back to SpreadsheetApp:',
      v4ReadErr
    );
    safeCacheRemoveKeys_([
      SHEET_INIT_CACHE_KEY_DAILY_LEADERBOARD,
      SHEET_HEADERS_CACHE_KEY_DAILY_LEADERBOARD,
    ]);
    return { ok: false, rows: [], headers: null };
  }
}

function ensureDailyLeaderboardSheet_(doc) {
  let sheet = doc.getSheetByName(DAILY_LEADERBOARD_SHEET_NAME);
  if (!sheet) {
    sheet = doc.insertSheet(DAILY_LEADERBOARD_SHEET_NAME);
  }
  ensureDailyLeaderboardHeaders_(sheet);
  return sheet;
}

const ALLTIME_LEADERBOARD_SHEET_HEADER_CONFIG_ = {
  cacheKey: SHEET_HEADERS_CACHE_KEY_ALLTIME_LEADERBOARD,
  defaultHeaders: ALLTIME_LEADERBOARD_HEADERS,
  fontColor: '#39ff14',
  expectedCols: ALLTIME_LEADERBOARD_HEADERS.map((name) => ({
    name: name,
    exact: [name.toLowerCase()],
  })),
};

function markAllTimeLeaderboardSheetInitialized_() {
  safeCachePutJson_(
    SHEET_INIT_CACHE_KEY_ALLTIME_LEADERBOARD,
    true,
    SHEET_HEADERS_CACHE_TTL_SECONDS
  );
}

function ensureAllTimeLeaderboardHeaders_(sheet) {
  const headers = ensureSheetHeaders_(sheet, ALLTIME_LEADERBOARD_SHEET_HEADER_CONFIG_);
  markAllTimeLeaderboardSheetInitialized_();
  return headers;
}

function ensureAllTimeLeaderboardSheet_(doc) {
  let sheet = doc.getSheetByName(ALLTIME_LEADERBOARD_SHEET_NAME);
  if (!sheet) {
    sheet = doc.insertSheet(ALLTIME_LEADERBOARD_SHEET_NAME);
  }
  ensureAllTimeLeaderboardHeaders_(sheet);
  return sheet;
}

function getAllTimeLeaderboardColIndices_(headers) {
  const headerMap = buildHeaderIndexMap_(headers || ALLTIME_LEADERBOARD_HEADERS);
  return {
    headerMap: headerMap,
    participantIdIdx: resolveHeaderIdx_(headerMap, 'participant id', 0),
    playerNameIdx: resolveHeaderIdx_(headerMap, 'player name', 1),
    totalPointsIdx: resolveHeaderIdx_(headerMap, 'total points', 2),
    gamesCompletedIdx: resolveHeaderIdx_(headerMap, 'games completed', 3),
    daysPlayedIdx: resolveHeaderIdx_(headerMap, 'days played', 4),
    lastPlayedUtcDateIdx: resolveHeaderIdx_(headerMap, 'last played utc date', 5),
    updatedAtIdx: resolveHeaderIdx_(headerMap, 'updated at', 6),
    lastRolledUtcDateIdx: resolveHeaderIdx_(headerMap, 'last rolled utc date', 7),
  };
}

function readAllTimeLeaderboardRowsViaSheetsV4_(spreadsheetId) {
  if (!spreadsheetId || !hasSheetsValuesMethod_('get')) {
    return { ok: false, rows: [], headers: null };
  }
  const headers = getCachedSheetHeadersForV4_(
    ALLTIME_LEADERBOARD_SHEET_HEADER_CONFIG_,
    SHEET_INIT_CACHE_KEY_ALLTIME_LEADERBOARD
  );
  if (!headers) {
    return { ok: false, rows: [], headers: null };
  }
  try {
    const endCol = colIndexToLetter_(headers.length - 1);
    const res = Sheets.Spreadsheets.Values.get(
      spreadsheetId,
      "'" + ALLTIME_LEADERBOARD_SHEET_NAME + "'!A2:" + endCol
    );
    const rows = res && Array.isArray(res.values) ? res.values : [];
    return { ok: true, rows: rows, headers: headers };
  } catch (v4ReadErr) {
    console.warn(
      'Sheets v4 read failed for ' +
        ALLTIME_LEADERBOARD_SHEET_NAME +
        '; falling back to SpreadsheetApp:',
      v4ReadErr
    );
    safeCacheRemoveKeys_([
      SHEET_INIT_CACHE_KEY_ALLTIME_LEADERBOARD,
      SHEET_HEADERS_CACHE_KEY_ALLTIME_LEADERBOARD,
    ]);
    return { ok: false, rows: [], headers: null };
  }
}

function readDailyAndAllTimeLeaderboardRowsViaSheetsV4_(spreadsheetId) {
  if (!spreadsheetId || !hasSheetsValuesMethod_('batchGet')) {
    return { ok: false, rows: [], headers: null, allTimeRows: [], allTimeHeaders: null };
  }
  const cachedHeaders = getCachedSheetHeadersBatchForV4_([
    {
      config: DAILY_LEADERBOARD_SHEET_HEADER_CONFIG_,
      initCacheKey: SHEET_INIT_CACHE_KEY_DAILY_LEADERBOARD,
    },
    {
      config: ALLTIME_LEADERBOARD_SHEET_HEADER_CONFIG_,
      initCacheKey: SHEET_INIT_CACHE_KEY_ALLTIME_LEADERBOARD,
    },
  ]);
  const dailyHeaders = cachedHeaders[0];
  const allTimeHeaders = cachedHeaders[1];
  if (!dailyHeaders || !allTimeHeaders) {
    return { ok: false, rows: [], headers: null, allTimeRows: [], allTimeHeaders: null };
  }
  const keysToClearOnFail = [
    SHEET_INIT_CACHE_KEY_DAILY_LEADERBOARD,
    SHEET_HEADERS_CACHE_KEY_DAILY_LEADERBOARD,
    SHEET_INIT_CACHE_KEY_ALLTIME_LEADERBOARD,
    SHEET_HEADERS_CACHE_KEY_ALLTIME_LEADERBOARD,
  ];
  try {
    const dailyEndCol = colIndexToLetter_(dailyHeaders.length - 1);
    const allTimeEndCol = colIndexToLetter_(allTimeHeaders.length - 1);
    const batch = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
      ranges: [
        "'" + DAILY_LEADERBOARD_SHEET_NAME + "'!A2:" + dailyEndCol,
        "'" + ALLTIME_LEADERBOARD_SHEET_NAME + "'!A2:" + allTimeEndCol,
      ],
    });
    if (batch && Array.isArray(batch.valueRanges) && batch.valueRanges.length >= 2) {
      const dailyRows = Array.isArray(batch.valueRanges[0] && batch.valueRanges[0].values)
        ? batch.valueRanges[0].values
        : [];
      const allTimeRows = Array.isArray(batch.valueRanges[1] && batch.valueRanges[1].values)
        ? batch.valueRanges[1].values
        : [];
      return {
        ok: true,
        rows: dailyRows,
        headers: dailyHeaders,
        allTimeRows: allTimeRows,
        allTimeHeaders: allTimeHeaders,
      };
    }
    console.warn(
      'Sheets v4 batchGet returned malformed valueRanges for ' +
        DAILY_LEADERBOARD_SHEET_NAME +
        ' and ' +
        ALLTIME_LEADERBOARD_SHEET_NAME +
        '; falling back to SpreadsheetApp.'
    );
    safeCacheRemoveKeys_(keysToClearOnFail);
    return { ok: false, rows: [], headers: null, allTimeRows: [], allTimeHeaders: null };
  } catch (v4ReadErr) {
    console.warn(
      'Sheets v4 batchGet failed for ' +
        DAILY_LEADERBOARD_SHEET_NAME +
        ' and ' +
        ALLTIME_LEADERBOARD_SHEET_NAME +
        '; falling back to SpreadsheetApp:',
      v4ReadErr
    );
    safeCacheRemoveKeys_(keysToClearOnFail);
    return { ok: false, rows: [], headers: null, allTimeRows: [], allTimeHeaders: null };
  }
}

function readAllTimeLeaderboardRollupWatermark_() {
  const props = getScriptPropertiesSafe_();
  if (!props) return '';
  try {
    const raw = String(
      props.getProperty(ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_PROP_KEY) || ''
    ).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
  } catch (_) {
    return '';
  }
}

function writeAllTimeLeaderboardRollupWatermark_(utcDate) {
  const clean = String(utcDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
  const props = getScriptPropertiesSafe_();
  if (!props) return false;
  try {
    props.setProperty(ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_PROP_KEY, clean);
    return true;
  } catch (err) {
    console.warn('Failed to persist AllTime rollup watermark:', err);
    return false;
  }
}

function isValidLeaderboardPeriod_(period) {
  return period === 'daily' || period === 'weekly' || period === 'all_time';
}

function validateDailyLeaderboardEntries_(payload, todayUtc, options) {
  const opts = options || {};
  const allowEmpty = Boolean(opts.allowEmpty);
  const allowSingleGame = Boolean(opts.allowSingleGame);
  const ignoreStaleDate = Boolean(opts.ignoreStaleDate);

  const suppliedDate =
    payload.utcDate !== undefined && payload.utcDate !== null && String(payload.utcDate).trim()
      ? String(payload.utcDate).trim()
      : payload.date !== undefined && payload.date !== null && String(payload.date).trim()
        ? String(payload.date).trim()
        : '';

  if (suppliedDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(suppliedDate)) {
      return {
        valid: false,
        code: 'invalid_date',
        message: 'Backfilling past or future dates is not allowed',
        entries: [],
      };
    }
    if (suppliedDate !== todayUtc) {
      if (ignoreStaleDate) {
        return { valid: true, entries: [], skippedStaleDate: true };
      }
      return {
        valid: false,
        code: 'invalid_date',
        message: 'Backfilling past or future dates is not allowed',
        entries: [],
      };
    }
  }

  const normalizedEntries = [];
  if (Array.isArray(payload.entries)) {
    if (payload.entries.length > DAILY_LEADERBOARD_MAX_GAMES) {
      return {
        valid: false,
        code: 'invalid_entries',
        message: 'Too many entries in batch',
        entries: [],
      };
    }
    const seenGames = new Set();
    for (let i = 0; i < payload.entries.length; i++) {
      const item = payload.entries[i] || {};
      const gameId = String(item.gameId || '')
        .trim()
        .toLowerCase();
      if (seenGames.has(gameId)) continue;
      const check = normalizeDailyLeaderboardPoints_(gameId, item.score, item.maxScore, item.won);
      if (!check.valid) {
        return { valid: false, code: 'invalid_entries', message: check.reason, entries: [] };
      }
      seenGames.add(gameId);
      normalizedEntries.push({
        gameId: gameId,
        rawScore: check.rawScore,
        maxScore: check.maxScore,
        normalizedPoints: check.normalizedPoints,
      });
    }
  } else if (allowSingleGame) {
    const gameId = String(payload.gameId || '')
      .trim()
      .toLowerCase();
    const check = normalizeDailyLeaderboardPoints_(
      gameId,
      payload.score,
      payload.maxScore,
      payload.won
    );
    if (!check.valid) {
      return { valid: false, code: 'invalid_entries', message: check.reason, entries: [] };
    }
    normalizedEntries.push({
      gameId: gameId,
      rawScore: check.rawScore,
      maxScore: check.maxScore,
      normalizedPoints: check.normalizedPoints,
    });
  }

  if (!allowEmpty && normalizedEntries.length === 0) {
    return {
      valid: false,
      code: 'invalid_entries',
      message: 'At least one game entry is required',
      entries: [],
    };
  }

  return { valid: true, entries: normalizedEntries, skippedStaleDate: false };
}

function upsertDailyLeaderboardEntriesInLock_(params) {
  let doc = params.doc || null;
  const persistedSpreadsheetId = params.persistedSpreadsheetId || '';
  const participantId = params.participantId;
  const nickname = params.nickname;
  const todayUtc = params.todayUtc;
  const updatedAt = params.updatedAt;
  const normalizedEntries = params.normalizedEntries || [];
  const updateNicknameOnly = Boolean(params.updateNicknameOnly);

  if (normalizedEntries.length === 0 && !updateNicknameOnly) {
    return { doc: doc, upsertedCount: 0, nicknameChanged: false };
  }

  const plainTodayUtc = formatSheetPlainTextDate_(todayUtc);
  const sanitizedNickname = sanitizeCellValue(nickname);
  const sanitizedUpdatedAt = sanitizeCellValue(updatedAt);
  let upsertedCount = 0;

  let sheet = null;
  let sheetTz = null;
  let existingRows = null;
  let headers = null;

  if (!doc && persistedSpreadsheetId) {
    const v4Read = readDailyLeaderboardRowsViaSheetsV4_(persistedSpreadsheetId);
    if (v4Read.ok) {
      existingRows = v4Read.rows;
      headers = v4Read.headers;
    }
  }

  if (existingRows === null) {
    doc = doc || getActiveSpreadsheetAndPersistId_();
    sheetTz = getSpreadsheetTimeZoneSafe_(doc);
    sheet = ensureDailyLeaderboardSheet_(doc);
    headers = ensureDailyLeaderboardHeaders_(sheet);
    const lastRow = sheet.getLastRow();
    existingRows =
      lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, headers.length).getValues() : [];
  }

  const cols = getDailyLeaderboardColIndices_(headers);
  const headerMap = cols.headerMap;
  const numCols = headers.length;
  const endColLetter = colIndexToLetter_(numCols - 1);

  const existingIndexByKey = new Map();
  const isNicknameOnlyMode = updateNicknameOnly && normalizedEntries.length === 0;
  let latestParticipantRowIdx = -1;
  let latestParticipantTs = -Infinity;

  for (let i = 0; i < existingRows.length; i++) {
    const row = existingRows[i];
    if (!Array.isArray(row)) continue;
    const rowPid = String(unquoteSheetCell_(row[cols.participantIdIdx]) || '').trim();
    if (rowPid === participantId) {
      const rowDate = normalizeSheetDateString_(row[cols.utcDateIdx], sheetTz);
      const rowGame = String(unquoteSheetCell_(row[cols.gameIdIdx]) || '')
        .trim()
        .toLowerCase();
      if (rowDate === todayUtc && rowGame) {
        existingIndexByKey.set(rowDate + '|' + rowPid + '|' + rowGame, i);
      }
      const tsMs = parseSheetTimestampMs_(row[cols.updatedAtIdx]);
      const safeTs = Number.isFinite(tsMs) ? tsMs : 0;
      if (safeTs >= latestParticipantTs) {
        latestParticipantTs = safeTs;
        latestParticipantRowIdx = i;
      }
    }
  }

  let nicknameChanged = latestParticipantRowIdx === -1;
  if (!nicknameChanged) {
    const latestRow = existingRows[latestParticipantRowIdx];
    const latestStoredNickname = String(
      unquoteSheetCell_(Array.isArray(latestRow) ? latestRow[cols.playerNameIdx] : '') || ''
    ).trim();
    if (latestStoredNickname !== nickname) {
      nicknameChanged = true;
    }
  }

  const updatedIndices = new Set();
  const rowsToAppend = [];

  for (let j = 0; j < normalizedEntries.length; j++) {
    const entry = normalizedEntries[j];
    const key = todayUtc + '|' + participantId + '|' + entry.gameId;
    const newRowFields = {
      'utc date': plainTodayUtc,
      'participant id': participantId,
      'player name': nickname,
      'game id': entry.gameId,
      'raw score': entry.rawScore,
      'max score': entry.maxScore,
      'normalized points': entry.normalizedPoints,
      'updated at': updatedAt,
    };
    if (existingIndexByKey.has(key)) {
      const idx = existingIndexByKey.get(key);
      const prevRow = existingRows[idx];
      const prevPts = Number(prevRow[cols.normalizedPointsIdx]) || 0;
      const prevNickname = String(unquoteSheetCell_(prevRow[cols.playerNameIdx]) || '').trim();
      if (entry.normalizedPoints > prevPts) {
        if (prevNickname !== nickname) {
          nicknameChanged = true;
        }
        existingRows[idx] = sanitizeRow(
          buildRowFromHeaderMap_(headers, headerMap, newRowFields, prevRow)
        );
        updatedIndices.add(idx);
      } else if (prevNickname !== nickname) {
        nicknameChanged = true;
        existingRows[idx] = sanitizeRow(
          buildRowFromHeaderMap_(
            headers,
            headerMap,
            {
              'utc date': plainTodayUtc,
              'participant id': participantId,
              'player name': nickname,
              'game id': entry.gameId,
              'raw score': Number(prevRow[cols.rawScoreIdx]) || 0,
              'max score': Number(prevRow[cols.maxScoreIdx]) || entry.maxScore,
              'normalized points': prevPts,
              'updated at': updatedAt,
            },
            prevRow
          )
        );
        updatedIndices.add(idx);
      }
    } else {
      rowsToAppend.push(sanitizeRow(buildRowFromHeaderMap_(headers, headerMap, newRowFields)));
    }
    upsertedCount += 1;
  }

  if (isNicknameOnlyMode && latestParticipantRowIdx >= 0) {
    const srcRow = Array.isArray(existingRows[latestParticipantRowIdx])
      ? existingRows[latestParticipantRowIdx]
      : [];
    const prevNickname = String(unquoteSheetCell_(srcRow[cols.playerNameIdx]) || '').trim();
    if (prevNickname !== nickname) {
      const targetRow = srcRow.slice(0, numCols);
      while (targetRow.length < numCols) {
        targetRow.push('');
      }
      if (targetRow[cols.utcDateIdx] instanceof Date) {
        targetRow[cols.utcDateIdx] = formatSheetPlainTextDate_(
          normalizeSheetDateString_(targetRow[cols.utcDateIdx], sheetTz)
        );
      }
      targetRow[cols.playerNameIdx] = sanitizedNickname;
      targetRow[cols.updatedAtIdx] = sanitizedUpdatedAt;
      existingRows[latestParticipantRowIdx] = targetRow;
      updatedIndices.add(latestParticipantRowIdx);
    }
  }

  const activeSpreadsheetId = persistedSpreadsheetId || getPersistedSpreadsheetId_();

  if (updatedIndices.size > 0) {
    const rowNumbers = [];
    updatedIndices.forEach((idx) => {
      rowNumbers.push(idx + 2);
    });
    const contiguousRanges = groupContiguousRowNumbers_(rowNumbers);

    let batchUpdatedV4 = false;
    if (activeSpreadsheetId && hasSheetsValuesMethod_('batchUpdate')) {
      try {
        const batchData = [];
        for (let r = 0; r < contiguousRanges.length; r++) {
          const seg = contiguousRanges[r];
          const rangeRows = [];
          for (let rowNum = seg.start; rowNum <= seg.end; rowNum++) {
            rangeRows.push(sanitizeRow(existingRows[rowNum - 2]));
          }
          batchData.push({
            range:
              "'" + DAILY_LEADERBOARD_SHEET_NAME + "'!A" + seg.start + ':' + endColLetter + seg.end,
            values: rangeRows,
          });
        }
        Sheets.Spreadsheets.Values.batchUpdate(
          {
            valueInputOption: 'RAW',
            data: batchData,
          },
          activeSpreadsheetId
        );
        batchUpdatedV4 = true;
      } catch (batchErr) {
        console.warn(
          'Sheets v4 batchUpdate failed for ' +
            DAILY_LEADERBOARD_SHEET_NAME +
            '; falling back to SpreadsheetApp:',
          batchErr
        );
      }
    }

    if (!batchUpdatedV4) {
      doc = doc || getActiveSpreadsheetAndPersistId_();
      sheet = sheet || ensureDailyLeaderboardSheet_(doc);
      for (let r = 0; r < contiguousRanges.length; r++) {
        const seg = contiguousRanges[r];
        const count = seg.end - seg.start + 1;
        const batchRows = [];
        for (let rowNum = seg.start; rowNum <= seg.end; rowNum++) {
          batchRows.push(sanitizeRow(existingRows[rowNum - 2]));
        }
        sheet.getRange(seg.start, 1, count, numCols).setValues(batchRows);
      }
    }
  }

  if (rowsToAppend.length > 0) {
    let appendedV4 = false;
    if (
      activeSpreadsheetId &&
      hasSheetsValuesMethod_('append') &&
      safeCacheGetJson_(SHEET_INIT_CACHE_KEY_DAILY_LEADERBOARD)
    ) {
      try {
        Sheets.Spreadsheets.Values.append(
          { values: rowsToAppend },
          activeSpreadsheetId,
          "'" + DAILY_LEADERBOARD_SHEET_NAME + "'!A1",
          { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' }
        );
        appendedV4 = true;
      } catch (appendErr) {
        console.warn(
          'Sheets v4 append failed for ' +
            DAILY_LEADERBOARD_SHEET_NAME +
            '; falling back to SpreadsheetApp:',
          appendErr
        );
        safeCacheRemoveKeys_([
          SHEET_INIT_CACHE_KEY_DAILY_LEADERBOARD,
          SHEET_HEADERS_CACHE_KEY_DAILY_LEADERBOARD,
        ]);
      }
    }

    if (!appendedV4) {
      doc = doc || getActiveSpreadsheetAndPersistId_();
      sheet = sheet || ensureDailyLeaderboardSheet_(doc);
      const appendStart = Math.max(2, sheet.getLastRow() + 1);
      sheet.getRange(appendStart, 1, rowsToAppend.length, numCols).setValues(rowsToAppend);
    }
  }

  const postWriteRows = rowsToAppend.length > 0 ? existingRows.concat(rowsToAppend) : existingRows;
  return {
    doc: doc,
    upsertedCount: upsertedCount,
    nicknameChanged: nicknameChanged,
    postWriteRows: postWriteRows,
    postWriteHeaders: headers,
    postWriteSheetTz: sheetTz,
  };
}

function validateLeaderboardParticipantPayload_(payload) {
  const rawParticipantId = payload.participantId;
  if (!isValidDailyLeaderboardParticipantId_(rawParticipantId)) {
    return {
      valid: false,
      response: jsonResponse_({
        status: 'error',
        code: 'invalid_participant',
        message: 'Invalid participant ID',
      }),
    };
  }
  const participantId = String(rawParticipantId).trim();

  const nickname = sanitizeOpenChallengeName_(
    payload.nickname !== undefined
      ? payload.nickname
      : payload.playerName !== undefined
        ? payload.playerName
        : payload.name
  );
  if (!nickname || nickname.length < 2) {
    return {
      valid: false,
      response: jsonResponse_({
        status: 'error',
        code: 'invalid_nickname',
        message: 'Nickname must be 2 to 16 characters',
      }),
    };
  }

  return {
    valid: true,
    participantId: participantId,
    nickname: nickname,
  };
}

function handleSubmitDailyLeaderboardScore_(payload) {
  const participantValidation = validateLeaderboardParticipantPayload_(payload);
  if (!participantValidation.valid) {
    return participantValidation.response;
  }
  const participantId = participantValidation.participantId;
  const nickname = participantValidation.nickname;

  const now = new Date();
  const todayUtc = formatDailyLeaderboardUtcDate_(now);

  const rl = checkOpenChallengeRateLimit_('submit_daily_leaderboard_score', participantId);
  if (!rl.allowed) {
    return buildOpenChallengeRateLimitResponse_(rl);
  }

  const updateNicknameOnly = Boolean(payload.updateNicknameOnly);
  const validated = validateDailyLeaderboardEntries_(payload, todayUtc, {
    allowEmpty: updateNicknameOnly,
    allowSingleGame: !updateNicknameOnly,
    ignoreStaleDate: false,
  });
  if (!validated.valid) {
    return jsonResponse_({
      status: 'error',
      code: validated.code,
      message: validated.message,
    });
  }
  const normalizedEntries = validated.entries;

  const persistedSpreadsheetId = getPersistedSpreadsheetId_();
  const canUseV4Read = Boolean(
    persistedSpreadsheetId &&
    hasSheetsValuesMethod_('get') &&
    safeCacheGetJson_(SHEET_INIT_CACHE_KEY_DAILY_LEADERBOARD)
  );
  let doc = canUseV4Read ? null : getActiveSpreadsheetAndPersistId_();

  const lockHandle = acquireSheetWriteLock_(OPEN_CHALLENGE_LOCK_TIMEOUT_MS);
  if (!lockHandle.acquired) {
    return jsonResponse_({
      status: 'error',
      code: 'lock_timeout',
      retryable: true,
      message: 'Server busy, please retry',
    });
  }

  const updatedAt = now.toISOString();
  let upsertedCount;
  let postWriteRows;
  let postWriteHeaders;
  let postWriteSheetTz;
  let discoveredActiveLeagueCodes = null;
  try {
    const upsertResult = upsertDailyLeaderboardEntriesInLock_({
      doc: doc,
      persistedSpreadsheetId: persistedSpreadsheetId,
      participantId: participantId,
      nickname: nickname,
      todayUtc: todayUtc,
      updatedAt: updatedAt,
      normalizedEntries: normalizedEntries,
      updateNicknameOnly: updateNicknameOnly,
    });
    doc = upsertResult.doc;
    upsertedCount = upsertResult.upsertedCount;
    postWriteRows = upsertResult.postWriteRows;
    postWriteHeaders = upsertResult.postWriteHeaders;
    postWriteSheetTz = upsertResult.postWriteSheetTz;

    if (updateNicknameOnly || upsertResult.nicknameChanged) {
      const memberNickSync = syncPrivateLeagueMemberNicknameInLock_({
        doc: doc,
        persistedSpreadsheetId: persistedSpreadsheetId,
        participantId: participantId,
        nickname: nickname,
        updatedAt: updatedAt,
      });
      doc = memberNickSync.doc;
      discoveredActiveLeagueCodes = memberNickSync.activeLeagueCodes;
    }
  } finally {
    releaseSheetWriteLock_(lockHandle, 'Daily Leaderboard');
  }

  if (normalizedEntries.length > 0) {
    touchPrivateLeaguesLastActiveForParticipant_(
      doc,
      persistedSpreadsheetId,
      participantId,
      todayUtc,
      updatedAt
    );
  }

  safeCacheRemoveKeys_([
    getDailyLeaderboardCacheKey_('daily', todayUtc),
    getDailyLeaderboardCacheKey_('weekly', todayUtc),
    getDailyLeaderboardCacheKey_('all_time', todayUtc),
  ]);
  invalidatePrivateLeagueCachesForParticipant_(
    participantId,
    todayUtc,
    discoveredActiveLeagueCodes
  );

  const rawSnapshotPeriod =
    payload.includeSnapshotPeriod !== undefined && payload.includeSnapshotPeriod !== null
      ? String(payload.includeSnapshotPeriod).trim().toLowerCase()
      : '';
  const responsePayload = {
    status: 'success',
    utcDate: todayUtc,
    nickname: nickname,
    upserted: upsertedCount,
    entries: normalizedEntries,
  };
  if (isValidLeaderboardPeriod_(rawSnapshotPeriod)) {
    try {
      const fullSnapshot = buildDailyLeaderboardSnapshot_(rawSnapshotPeriod, todayUtc, {
        rows: postWriteRows,
        headers: postWriteHeaders,
        sheetTz: postWriteSheetTz,
      });
      const cachedSnapshot = cacheDailyLeaderboardSnapshot_(
        rawSnapshotPeriod,
        todayUtc,
        fullSnapshot
      );
      responsePayload.snapshot = formatDailyLeaderboardResponse_(
        cachedSnapshot,
        participantId,
        rawSnapshotPeriod,
        todayUtc,
        false,
        fullSnapshot
      );
    } catch (err) {
      console.error('Daily leaderboard submit snapshot build failed:', err);
    }
  }

  return jsonResponse_(responsePayload);
}

function normalizeSheetDateString_(raw, timeZone) {
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    if (typeof Utilities !== 'undefined' && typeof Utilities.formatDate === 'function') {
      const tz = timeZone || getSpreadsheetTimeZoneSafe_();
      try {
        return Utilities.formatDate(raw, tz, 'yyyy-MM-dd');
      } catch (_) {}
    }
    return formatDailyLeaderboardUtcDate_(raw);
  }
  const s = unquoteSheetCell_(raw).trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) {
    return formatDailyLeaderboardUtcDate_(new Date(parsed));
  }
  return '';
}

function getLeaderboardWindowDatesForPeriod_(period, todayUtc) {
  if (period === 'all_time') return null;
  return period === 'weekly'
    ? getDailyLeaderboardWindowDates_(todayUtc, DAILY_LEADERBOARD_WEEKLY_DAYS)
    : new Set([todayUtc]);
}

function recordBestLeaderboardGameScore_(gamesMap, rowDate, gameId, rawPoints, safeTs) {
  const pts = Math.max(0, Math.min(100, Math.round(Number(rawPoints) || 0)));
  const dedupKey = rowDate + '|' + gameId;
  const prev = gamesMap.get(dedupKey);
  if (!prev || pts > prev.pts || (pts === prev.pts && safeTs >= prev.ts)) {
    gamesMap.set(dedupKey, { pts: pts, ts: safeTs });
  }
}

function buildRankedLeaderboardSnapshot_(participantsMap, period, todayUtc, leagueMeta) {
  const aggregated = [];
  participantsMap.forEach((rec) => {
    let totalPoints = Math.max(0, Math.round(Number(rec.basePoints) || 0));
    let lastUpdatedMs = Number.isFinite(rec.baseLastUpdatedMs) ? rec.baseLastUpdatedMs : 0;
    rec.games.forEach((g) => {
      totalPoints += g.pts;
      if (g.ts > lastUpdatedMs) lastUpdatedMs = g.ts;
    });
    const gamesCompleted = Math.max(0, Math.round(Number(rec.baseGames) || 0)) + rec.games.size;
    aggregated.push({
      participantId: rec.participantId,
      nickname: rec.nickname,
      totalPoints: totalPoints,
      gamesCompleted: gamesCompleted,
      lastUpdatedMs: gamesCompleted > 0 ? lastUpdatedMs : Number.MAX_SAFE_INTEGER,
    });
  });

  aggregated.sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.gamesCompleted !== a.gamesCompleted) return b.gamesCompleted - a.gamesCompleted;
    if (a.lastUpdatedMs !== b.lastUpdatedMs) return a.lastUpdatedMs - b.lastUpdatedMs;
    return a.nickname.localeCompare(b.nickname);
  });

  const ranked = [];
  for (let i = 0; i < aggregated.length; i++) {
    const item = aggregated[i];
    const prev = i > 0 ? ranked[i - 1] : null;
    const rank =
      prev && prev.totalPoints === item.totalPoints && prev.gamesCompleted === item.gamesCompleted
        ? prev.rank
        : i + 1;
    ranked.push({
      rank: rank,
      participantId: item.participantId,
      nickname: item.nickname,
      totalPoints: item.totalPoints,
      gamesCompleted: item.gamesCompleted,
    });
  }

  const isAllTime = period === 'all_time';
  const snapshot = {
    period: period,
    utcDate: todayUtc,
    maxPoints: isAllTime
      ? null
      : period === 'weekly'
        ? DAILY_LEADERBOARD_MAX_POINTS * DAILY_LEADERBOARD_WEEKLY_DAYS
        : DAILY_LEADERBOARD_MAX_POINTS,
    maxGames: isAllTime
      ? null
      : period === 'weekly'
        ? DAILY_LEADERBOARD_MAX_GAMES * DAILY_LEADERBOARD_WEEKLY_DAYS
        : DAILY_LEADERBOARD_MAX_GAMES,
    totalPlayers: ranked.length,
    updatedAt: new Date().toISOString(),
  };
  if (leagueMeta) {
    snapshot.league = {
      code: leagueMeta.code,
      name: leagueMeta.name,
      memberCount: ranked.length,
    };
  }
  snapshot.ranked = ranked;
  return snapshot;
}

function projectLeaderboardEntries_(rows, participantId) {
  const entries = [];
  let me = null;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const isMe = Boolean(participantId && row.participantId === participantId);
    if (isMe) {
      me = {
        rank: row.rank,
        nickname: row.nickname,
        totalPoints: row.totalPoints,
        gamesCompleted: row.gamesCompleted,
      };
    }
    entries.push({
      rank: row.rank,
      nickname: row.nickname,
      totalPoints: row.totalPoints,
      gamesCompleted: row.gamesCompleted,
      isMe: isMe,
    });
  }
  return {
    entries: entries,
    me: me,
  };
}

function loadAllTimeLeaderboardRows_(preloaded, existingDoc) {
  if (preloaded && Array.isArray(preloaded.allTimeRows)) {
    return {
      rows: preloaded.allTimeRows,
      headers: Array.isArray(preloaded.allTimeHeaders)
        ? preloaded.allTimeHeaders
        : ALLTIME_LEADERBOARD_HEADERS,
    };
  }
  const persistedSpreadsheetId = getPersistedSpreadsheetId_();
  if (persistedSpreadsheetId) {
    const v4Read = readAllTimeLeaderboardRowsViaSheetsV4_(persistedSpreadsheetId);
    if (v4Read.ok) {
      return { rows: v4Read.rows, headers: v4Read.headers };
    }
  }
  const doc = existingDoc || getActiveSpreadsheetAndPersistId_();
  const sheet = doc.getSheetByName(ALLTIME_LEADERBOARD_SHEET_NAME);
  if (sheet && sheet.getLastRow() >= 2) {
    const headers = ensureAllTimeLeaderboardHeaders_(sheet);
    return { rows: sheet.getDataRange().getValues().slice(1), headers: headers };
  }
  return { rows: [], headers: ALLTIME_LEADERBOARD_HEADERS };
}

function buildDailyLeaderboardSnapshot_(period, todayUtc, preloaded) {
  const isAllTime = period === 'all_time';
  const windowDates = getLeaderboardWindowDatesForPeriod_(period, todayUtc);
  const watermarkDate = isAllTime ? readAllTimeLeaderboardRollupWatermark_() : '';

  let sheetTz = null;
  let dataRows = null;
  let headers = null;
  let allTimePreloaded = preloaded;
  let doc = null;
  if (preloaded && Array.isArray(preloaded.rows)) {
    dataRows = preloaded.rows;
    headers = Array.isArray(preloaded.headers) ? preloaded.headers : DAILY_LEADERBOARD_HEADERS;
    if (preloaded.sheetTz) {
      sheetTz = preloaded.sheetTz;
    }
  } else {
    const persistedSpreadsheetId = getPersistedSpreadsheetId_();
    if (persistedSpreadsheetId) {
      const hasPreloadedAllTime = Boolean(preloaded && Array.isArray(preloaded.allTimeRows));
      if (isAllTime && !hasPreloadedAllTime) {
        const v4BatchRead = readDailyAndAllTimeLeaderboardRowsViaSheetsV4_(persistedSpreadsheetId);
        if (v4BatchRead.ok) {
          dataRows = v4BatchRead.rows;
          headers = v4BatchRead.headers;
          allTimePreloaded = {
            allTimeRows: v4BatchRead.allTimeRows,
            allTimeHeaders: v4BatchRead.allTimeHeaders,
          };
        }
      }
      if (dataRows === null) {
        const v4Read = readDailyLeaderboardRowsViaSheetsV4_(persistedSpreadsheetId);
        if (v4Read.ok) {
          dataRows = v4Read.rows;
          headers = v4Read.headers;
        }
      }
    }

    if (dataRows === null) {
      doc = getActiveSpreadsheetAndPersistId_();
      sheetTz = getSpreadsheetTimeZoneSafe_(doc);
      const sheet = doc.getSheetByName(DAILY_LEADERBOARD_SHEET_NAME);
      if (sheet && sheet.getLastRow() >= 2) {
        headers = ensureDailyLeaderboardHeaders_(sheet);
        dataRows = sheet.getDataRange().getValues().slice(1);
      } else {
        headers = DAILY_LEADERBOARD_HEADERS;
        dataRows = [];
      }
    }
  }

  const cols = getDailyLeaderboardColIndices_(headers);
  const byParticipant = new Map();

  if (isAllTime) {
    const allTimeData = loadAllTimeLeaderboardRows_(allTimePreloaded, doc);
    const atCols = getAllTimeLeaderboardColIndices_(allTimeData.headers);
    for (let i = 0; i < allTimeData.rows.length; i++) {
      const row = allTimeData.rows[i];
      if (!Array.isArray(row)) continue;
      const pid = String(unquoteSheetCell_(row[atCols.participantIdIdx]) || '').trim();
      if (!pid) continue;
      const nickname =
        sanitizeOpenChallengeName_(unquoteSheetCell_(row[atCols.playerNameIdx])) || 'Player';
      const basePoints = Math.max(0, Math.round(Number(row[atCols.totalPointsIdx]) || 0));
      const baseGames = Math.max(0, Math.round(Number(row[atCols.gamesCompletedIdx]) || 0));
      const tsMs = parseSheetTimestampMs_(row[atCols.updatedAtIdx]);
      const safeTs = Number.isFinite(tsMs) ? tsMs : 0;
      const existing = byParticipant.get(pid);
      if (!existing) {
        byParticipant.set(pid, {
          participantId: pid,
          nickname: nickname,
          latestTs: safeTs,
          basePoints: basePoints,
          baseGames: baseGames,
          baseLastUpdatedMs: safeTs,
          games: new Map(),
        });
      } else {
        existing.basePoints += basePoints;
        existing.baseGames += baseGames;
        if (safeTs >= existing.latestTs) {
          existing.latestTs = safeTs;
          existing.nickname = nickname;
        }
        if (safeTs > existing.baseLastUpdatedMs) {
          existing.baseLastUpdatedMs = safeTs;
        }
      }
    }
  }

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    if (!Array.isArray(row)) continue;
    const rowDate = normalizeSheetDateString_(row[cols.utcDateIdx], sheetTz);
    if (!rowDate) continue;
    if (isAllTime) {
      if (watermarkDate && rowDate <= watermarkDate) continue;
    } else if (!windowDates.has(rowDate)) {
      continue;
    }
    const pid = String(unquoteSheetCell_(row[cols.participantIdIdx]) || '').trim();
    if (!pid) continue;
    const gameId = String(unquoteSheetCell_(row[cols.gameIdIdx]) || '')
      .trim()
      .toLowerCase();
    if (!getOpenChallengeGameRules_(gameId)) continue;
    const nickname =
      sanitizeOpenChallengeName_(unquoteSheetCell_(row[cols.playerNameIdx])) || 'Player';
    const tsMs = parseSheetTimestampMs_(row[cols.updatedAtIdx]);
    const safeTs = Number.isFinite(tsMs) ? tsMs : 0;

    let rec = byParticipant.get(pid);
    if (!rec) {
      rec = {
        participantId: pid,
        nickname: nickname,
        latestTs: safeTs,
        basePoints: 0,
        baseGames: 0,
        baseLastUpdatedMs: 0,
        games: new Map(),
      };
      byParticipant.set(pid, rec);
    }
    if (safeTs >= rec.latestTs) {
      rec.latestTs = safeTs;
      rec.nickname = nickname;
    }
    recordBestLeaderboardGameScore_(
      rec.games,
      rowDate,
      gameId,
      row[cols.normalizedPointsIdx],
      safeTs
    );
  }

  return buildRankedLeaderboardSnapshot_(byParticipant, period, todayUtc);
}

function cacheDailyLeaderboardSnapshot_(period, todayUtc, snapshot) {
  const topRanked = snapshot.ranked.slice(0, DAILY_LEADERBOARD_MAX_RANKED);
  const tail = snapshot.ranked.slice(DAILY_LEADERBOARD_MAX_RANKED);
  const indexVersion = Date.now().toString(36);
  let indexBuckets = 0;

  if (tail.length > 0) {
    // Estimate compact index size (~48 bytes per tail entry) and shard below CACHE_MAX_BYTES
    const singleMap = {};
    for (let i = 0; i < tail.length; i++) {
      const r = tail[i];
      singleMap[r.participantId] = [r.rank, r.nickname, r.totalPoints, r.gamesCompleted];
    }
    const singleKey = getDailyLeaderboardIndexCacheKey_(period, todayUtc, indexVersion, 0);
    if (safeCachePutJson_(singleKey, singleMap, DAILY_LEADERBOARD_CACHE_TTL_SECONDS)) {
      indexBuckets = 1;
    } else {
      const estBytes = getUtf8ByteLength_(JSON.stringify(singleMap));
      const numBuckets = Math.min(16, Math.max(2, Math.ceil(estBytes / (CACHE_MAX_BYTES * 0.7))));
      const buckets = [];
      for (let b = 0; b < numBuckets; b++) buckets.push({});
      for (let i = 0; i < tail.length; i++) {
        const r = tail[i];
        const b = hashDailyLeaderboardBucket_(r.participantId, numBuckets);
        buckets[b][r.participantId] = [r.rank, r.nickname, r.totalPoints, r.gamesCompleted];
      }
      let allWritten = true;
      for (let b = 0; b < numBuckets; b++) {
        const bKey = getDailyLeaderboardIndexCacheKey_(period, todayUtc, indexVersion, b);
        if (!safeCachePutJson_(bKey, buckets[b], DAILY_LEADERBOARD_CACHE_TTL_SECONDS)) {
          allWritten = false;
        }
      }
      if (allWritten) {
        indexBuckets = numBuckets;
      }
    }
  }

  const cachedPayload = {
    period: snapshot.period,
    utcDate: snapshot.utcDate,
    maxPoints: snapshot.maxPoints,
    maxGames: snapshot.maxGames,
    totalPlayers: snapshot.totalPlayers,
    updatedAt: snapshot.updatedAt,
    topEntries: topRanked,
    indexVersion: indexVersion,
    indexBuckets: indexBuckets,
  };
  const cacheKey = getDailyLeaderboardCacheKey_(period, todayUtc);
  safeCachePutJson_(cacheKey, cachedPayload, DAILY_LEADERBOARD_CACHE_TTL_SECONDS);
  return cachedPayload;
}

function formatDailyLeaderboardResponse_(
  cachedSnapshot,
  participantId,
  period,
  todayUtc,
  fromCache,
  fullSnapshot
) {
  const projected = projectLeaderboardEntries_(cachedSnapshot.topEntries, participantId);
  const topEntries = projected.entries;
  let me = projected.me;

  if (participantId && !me && cachedSnapshot.totalPlayers > DAILY_LEADERBOARD_MAX_RANKED) {
    if (fullSnapshot && Array.isArray(fullSnapshot.ranked)) {
      for (let i = DAILY_LEADERBOARD_MAX_RANKED; i < fullSnapshot.ranked.length; i++) {
        const row = fullSnapshot.ranked[i];
        if (row.participantId === participantId) {
          me = {
            rank: row.rank,
            nickname: row.nickname,
            totalPoints: row.totalPoints,
            gamesCompleted: row.gamesCompleted,
          };
          break;
        }
      }
    } else {
      let resolvedFromIndex = false;
      if (cachedSnapshot.indexBuckets > 0 && cachedSnapshot.indexVersion) {
        const bucket = hashDailyLeaderboardBucket_(participantId, cachedSnapshot.indexBuckets);
        const idxKey = getDailyLeaderboardIndexCacheKey_(
          period,
          todayUtc,
          cachedSnapshot.indexVersion,
          bucket
        );
        const idxObj = safeCacheGetJson_(idxKey);
        if (idxObj && typeof idxObj === 'object') {
          resolvedFromIndex = true;
          const tuple = idxObj[participantId];
          if (Array.isArray(tuple) && tuple.length >= 4) {
            me = {
              rank: tuple[0],
              nickname: tuple[1],
              totalPoints: tuple[2],
              gamesCompleted: tuple[3],
            };
          }
        }
      }
      if (!resolvedFromIndex) {
        const fallbackSnapshot = buildDailyLeaderboardSnapshot_(period, todayUtc);
        for (let i = 0; i < fallbackSnapshot.ranked.length; i++) {
          const row = fallbackSnapshot.ranked[i];
          if (row.participantId === participantId) {
            me = {
              rank: row.rank,
              nickname: row.nickname,
              totalPoints: row.totalPoints,
              gamesCompleted: row.gamesCompleted,
            };
            break;
          }
        }
      }
    }
  }

  return {
    status: 'success',
    period: cachedSnapshot.period,
    utcDate: cachedSnapshot.utcDate,
    maxPoints: cachedSnapshot.maxPoints,
    maxGames: cachedSnapshot.maxGames,
    totalPlayers: cachedSnapshot.totalPlayers,
    updatedAt: cachedSnapshot.updatedAt,
    cached: fromCache,
    entries: topEntries,
    me: me,
  };
}

function handleGetDailyLeaderboard_(params) {
  const rawPeriod =
    params && params.period !== undefined && params.period !== null
      ? String(params.period).trim().toLowerCase()
      : 'daily';
  const period = rawPeriod || 'daily';
  if (!isValidLeaderboardPeriod_(period)) {
    return jsonResponse_({
      status: 'error',
      message: 'Invalid period (use daily, weekly, or all_time)',
    });
  }

  const participantId =
    params && params.participantId ? sanitizeOpenChallengeParticipantId_(params.participantId) : '';

  const rawLeagueCode =
    params && params.leagueCode !== undefined && params.leagueCode !== null
      ? params.leagueCode
      : params && params.league !== undefined && params.league !== null
        ? params.league
        : '';
  const hasLeagueParam = String(rawLeagueCode || '').trim() !== '';
  const todayUtc = formatDailyLeaderboardUtcDate_(new Date());

  if (hasLeagueParam) {
    const leagueCode = normalizePrivateLeagueCode_(rawLeagueCode);
    if (!leagueCode) {
      return jsonResponse_({
        status: 'error',
        code: 'invalid_league_code',
        message: 'Invalid league code (must be 6 alphanumeric characters)',
      });
    }
    return handleGetPrivateLeagueLeaderboard_(leagueCode, period, participantId, todayUtc);
  }
  const cacheKey = getDailyLeaderboardCacheKey_(period, todayUtc);
  let cachedSnapshot = safeCacheGetJson_(cacheKey);
  let fullSnapshot = null;
  let fromCache = true;
  if (!cachedSnapshot || !Array.isArray(cachedSnapshot.topEntries)) {
    const rl = checkOpenChallengeRateLimit_('get_daily_leaderboard', participantId);
    if (!rl.allowed) {
      return buildOpenChallengeRateLimitResponse_(rl);
    }
    fromCache = false;
    fullSnapshot = buildDailyLeaderboardSnapshot_(period, todayUtc);
    cachedSnapshot = cacheDailyLeaderboardSnapshot_(period, todayUtc, fullSnapshot);
  }

  return jsonResponse_(
    formatDailyLeaderboardResponse_(
      cachedSnapshot,
      participantId,
      period,
      todayUtc,
      fromCache,
      fullSnapshot
    )
  );
}

/**
 * Rolls up expired Daily_Leaderboard_Entries rows into AllTime_Leaderboard_Totals
 * one ascending UTC date at a time (deduplicated by UTC Date + Game ID, guarded by
 * both a per-row Last Rolled UTC Date column and a persisted watermark date, and
 * bounded by the shared execution timer) before deleting confirmed expired rows.
 */
function rollupExpiredRowsToAllTimeInLock_(doc, expiredRows, lbCols, sheetTz, timer) {
  const isTimerExpired = () =>
    Boolean(timer && typeof timer.isExpired === 'function' && timer.isExpired());
  const initialWatermarkDate = readAllTimeLeaderboardRollupWatermark_();
  let confirmedWatermarkDate = initialWatermarkDate;
  const deltaByDate = new Map();

  for (let i = 0; i < expiredRows.length; i++) {
    const row = expiredRows[i];
    if (!Array.isArray(row)) continue;
    const rowDate = normalizeSheetDateString_(row[lbCols.utcDateIdx], sheetTz);
    if (!rowDate) continue;
    if (initialWatermarkDate && rowDate <= initialWatermarkDate) continue;
    const pid = String(unquoteSheetCell_(row[lbCols.participantIdIdx]) || '').trim();
    if (!pid) continue;
    const gameId = String(unquoteSheetCell_(row[lbCols.gameIdIdx]) || '')
      .trim()
      .toLowerCase();
    if (!getOpenChallengeGameRules_(gameId)) continue;
    const nickname =
      sanitizeOpenChallengeName_(unquoteSheetCell_(row[lbCols.playerNameIdx])) || 'Player';
    const tsMs = parseSheetTimestampMs_(row[lbCols.updatedAtIdx]);
    const safeTs = Number.isFinite(tsMs) ? tsMs : 0;

    let deltaByPid = deltaByDate.get(rowDate);
    if (!deltaByPid) {
      deltaByPid = new Map();
      deltaByDate.set(rowDate, deltaByPid);
    }

    let rec = deltaByPid.get(pid);
    if (!rec) {
      rec = {
        participantId: pid,
        nickname: nickname,
        latestTs: safeTs,
        lastPlayedUtcDate: rowDate,
        daysSet: new Set(),
        games: new Map(),
        entryCount: 0,
      };
      deltaByPid.set(pid, rec);
    }
    rec.entryCount += 1;
    rec.daysSet.add(rowDate);
    if (rowDate > rec.lastPlayedUtcDate) {
      rec.lastPlayedUtcDate = rowDate;
    }
    if (safeTs >= rec.latestTs) {
      rec.latestTs = safeTs;
      rec.nickname = nickname;
    }
    recordBestLeaderboardGameScore_(
      rec.games,
      rowDate,
      gameId,
      row[lbCols.normalizedPointsIdx],
      safeTs
    );
  }

  if (deltaByDate.size === 0) {
    return {
      rolledUpEntries: 0,
      rolledUpParticipants: 0,
      watermarkDate: confirmedWatermarkDate,
      partial: false,
    };
  }

  const sortedDates = Array.from(deltaByDate.keys()).sort();

  const persistedSpreadsheetId = getPersistedSpreadsheetId_();
  let atSheet = null;
  let existingRows = null;
  let atHeaders = null;

  if (persistedSpreadsheetId) {
    const v4Read = readAllTimeLeaderboardRowsViaSheetsV4_(persistedSpreadsheetId);
    if (v4Read.ok) {
      existingRows = v4Read.rows;
      atHeaders = v4Read.headers;
    }
  }
  if (existingRows === null) {
    atSheet = ensureAllTimeLeaderboardSheet_(doc);
    atHeaders = ensureAllTimeLeaderboardHeaders_(atSheet);
    existingRows = atSheet.getLastRow() >= 2 ? atSheet.getDataRange().getValues().slice(1) : [];
  }

  const atCols = getAllTimeLeaderboardColIndices_(atHeaders);
  const numCols = Math.max(atHeaders.length, ALLTIME_LEADERBOARD_HEADERS.length);
  const endColLetter = colIndexToLetter_(numCols - 1);

  const existingRowIdxByPid = new Map();
  for (let i = 0; i < existingRows.length; i++) {
    const r = existingRows[i];
    if (!Array.isArray(r)) continue;
    const pid = String(unquoteSheetCell_(r[atCols.participantIdIdx]) || '').trim();
    if (pid && !existingRowIdxByPid.has(pid)) {
      existingRowIdxByPid.set(pid, i);
    }
  }

  const nowIso = new Date().toISOString();
  let rolledUpEntries = 0;
  const rolledUpParticipantIds = new Set();
  let partial = false;
  let partialReason = '';

  for (let d = 0; d < sortedDates.length; d++) {
    if (isTimerExpired()) {
      partial = true;
      partialReason = 'time_budget_exceeded';
      break;
    }

    const batchDate = sortedDates[d];
    const batchDatePlain = formatSheetPlainTextDate_(batchDate);
    const deltaByPid = deltaByDate.get(batchDate);
    const modifiedRowIndices = new Set();
    const rowsToAppend = [];
    const appendedPids = [];
    let batchEntryCount = 0;
    const batchParticipantIds = new Set();

    deltaByPid.forEach((delta, pid) => {
      let deltaPoints = 0;
      delta.games.forEach((g) => {
        deltaPoints += g.pts;
      });
      const deltaGames = delta.games.size;
      const deltaDays = delta.daysSet.size;
      const deltaUpdatedIso = delta.latestTs > 0 ? new Date(delta.latestTs).toISOString() : nowIso;

      if (existingRowIdxByPid.has(pid)) {
        const idx = existingRowIdxByPid.get(pid);
        const row = existingRows[idx].slice();
        while (row.length < numCols) row.push('');
        const prevLastRolledDate = normalizeSheetDateString_(
          row[atCols.lastRolledUtcDateIdx],
          sheetTz
        );
        if (prevLastRolledDate && prevLastRolledDate >= batchDate) {
          return;
        }
        const prevPoints = Math.max(0, Math.round(Number(row[atCols.totalPointsIdx]) || 0));
        const prevGames = Math.max(0, Math.round(Number(row[atCols.gamesCompletedIdx]) || 0));
        const prevDays = Math.max(0, Math.round(Number(row[atCols.daysPlayedIdx]) || 0));
        const prevLastDate = normalizeSheetDateString_(row[atCols.lastPlayedUtcDateIdx], sheetTz);
        const prevTs = parseSheetTimestampMs_(row[atCols.updatedAtIdx]);
        const prevSafeTs = Number.isFinite(prevTs) ? prevTs : 0;

        row[atCols.participantIdIdx] = pid;
        if (
          delta.latestTs >= prevSafeTs ||
          !String(unquoteSheetCell_(row[atCols.playerNameIdx]) || '').trim()
        ) {
          row[atCols.playerNameIdx] = delta.nickname;
          row[atCols.updatedAtIdx] = deltaUpdatedIso;
        }
        row[atCols.totalPointsIdx] = prevPoints + deltaPoints;
        row[atCols.gamesCompletedIdx] = prevGames + deltaGames;
        row[atCols.daysPlayedIdx] = prevDays + deltaDays;
        const mergedLastDate =
          !prevLastDate || delta.lastPlayedUtcDate > prevLastDate
            ? delta.lastPlayedUtcDate
            : prevLastDate;
        row[atCols.lastPlayedUtcDateIdx] = formatSheetPlainTextDate_(mergedLastDate);
        row[atCols.lastRolledUtcDateIdx] = batchDatePlain;
        existingRows[idx] = row;
        modifiedRowIndices.add(idx);
        batchEntryCount += delta.entryCount;
        batchParticipantIds.add(pid);
      } else {
        const newRow = new Array(numCols).fill('');
        newRow[atCols.participantIdIdx] = pid;
        newRow[atCols.playerNameIdx] = delta.nickname;
        newRow[atCols.totalPointsIdx] = deltaPoints;
        newRow[atCols.gamesCompletedIdx] = deltaGames;
        newRow[atCols.daysPlayedIdx] = deltaDays;
        newRow[atCols.lastPlayedUtcDateIdx] = formatSheetPlainTextDate_(delta.lastPlayedUtcDate);
        newRow[atCols.updatedAtIdx] = deltaUpdatedIso;
        newRow[atCols.lastRolledUtcDateIdx] = batchDatePlain;
        rowsToAppend.push(sanitizeRow(newRow));
        appendedPids.push(pid);
        batchEntryCount += delta.entryCount;
        batchParticipantIds.add(pid);
      }
    });

    let abortedMidBatch = false;

    if (modifiedRowIndices.size > 0) {
      const rowNumbers = [];
      modifiedRowIndices.forEach((idx) => {
        rowNumbers.push(idx + 2);
      });
      const contiguousRanges = groupContiguousRowNumbers_(rowNumbers);

      let batchUpdatedV4 = false;
      if (persistedSpreadsheetId && hasSheetsValuesMethod_('batchUpdate')) {
        try {
          const batchData = [];
          for (let r = 0; r < contiguousRanges.length; r++) {
            const seg = contiguousRanges[r];
            const rangeRows = [];
            for (let rowNum = seg.start; rowNum <= seg.end; rowNum++) {
              rangeRows.push(sanitizeRow(existingRows[rowNum - 2]));
            }
            batchData.push({
              range:
                "'" +
                ALLTIME_LEADERBOARD_SHEET_NAME +
                "'!A" +
                seg.start +
                ':' +
                endColLetter +
                seg.end,
              values: rangeRows,
            });
          }
          Sheets.Spreadsheets.Values.batchUpdate(
            { valueInputOption: 'RAW', data: batchData },
            persistedSpreadsheetId
          );
          batchUpdatedV4 = true;
        } catch (batchErr) {
          console.warn(
            'Sheets v4 batchUpdate failed for ' +
              ALLTIME_LEADERBOARD_SHEET_NAME +
              '; falling back to SpreadsheetApp:',
            batchErr
          );
        }
      }

      if (!batchUpdatedV4) {
        atSheet = atSheet || ensureAllTimeLeaderboardSheet_(doc);
        for (let r = 0; r < contiguousRanges.length; r++) {
          if (isTimerExpired()) {
            partial = true;
            partialReason = 'time_budget_exceeded';
            abortedMidBatch = true;
            break;
          }
          const seg = contiguousRanges[r];
          const count = seg.end - seg.start + 1;
          const batchRows = [];
          for (let rowNum = seg.start; rowNum <= seg.end; rowNum++) {
            batchRows.push(sanitizeRow(existingRows[rowNum - 2]));
          }
          atSheet.getRange(seg.start, 1, count, numCols).setValues(batchRows);
        }
      }
    }

    if (abortedMidBatch) {
      break;
    }

    if (rowsToAppend.length > 0) {
      let appendedV4 = false;
      if (
        persistedSpreadsheetId &&
        hasSheetsValuesMethod_('append') &&
        safeCacheGetJson_(SHEET_INIT_CACHE_KEY_ALLTIME_LEADERBOARD)
      ) {
        try {
          Sheets.Spreadsheets.Values.append(
            { values: rowsToAppend },
            persistedSpreadsheetId,
            "'" + ALLTIME_LEADERBOARD_SHEET_NAME + "'!A1",
            { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' }
          );
          appendedV4 = true;
        } catch (appendErr) {
          console.warn(
            'Sheets v4 append failed for ' +
              ALLTIME_LEADERBOARD_SHEET_NAME +
              '; falling back to SpreadsheetApp:',
            appendErr
          );
          safeCacheRemoveKeys_([
            SHEET_INIT_CACHE_KEY_ALLTIME_LEADERBOARD,
            SHEET_HEADERS_CACHE_KEY_ALLTIME_LEADERBOARD,
          ]);
        }
      }

      if (!appendedV4) {
        if (isTimerExpired()) {
          partial = true;
          partialReason = 'time_budget_exceeded';
          break;
        }
        atSheet = atSheet || ensureAllTimeLeaderboardSheet_(doc);
        const appendStart = Math.max(2, atSheet.getLastRow() + 1);
        atSheet.getRange(appendStart, 1, rowsToAppend.length, numCols).setValues(rowsToAppend);
      }

      for (let a = 0; a < rowsToAppend.length; a++) {
        existingRowIdxByPid.set(appendedPids[a], existingRows.length);
        existingRows.push(rowsToAppend[a].slice());
      }
    }

    rolledUpEntries += batchEntryCount;
    batchParticipantIds.forEach((pid) => {
      rolledUpParticipantIds.add(pid);
    });

    if (!confirmedWatermarkDate || batchDate > confirmedWatermarkDate) {
      const watermarkPersisted = writeAllTimeLeaderboardRollupWatermark_(batchDate);
      if (!watermarkPersisted) {
        partial = true;
        partialReason = 'watermark_write_failed';
        break;
      }
      confirmedWatermarkDate = batchDate;
    }
  }

  const rollupResult = {
    rolledUpEntries: rolledUpEntries,
    rolledUpParticipants: rolledUpParticipantIds.size,
    watermarkDate: confirmedWatermarkDate,
    partial: partial,
  };
  if (partialReason) {
    rollupResult.reason = partialReason;
  }
  return rollupResult;
}

/**
 * Rolls up expired Daily_Leaderboard_Entries rows older than DAILY_LEADERBOARD_TTL_DAYS (14 days)
 * into AllTime_Leaderboard_Totals before deleting them.
 * Uses DocumentLock and batched setValues + deleteRows compaction to keep the sheet fast.
 */
function pruneExpiredDailyLeaderboardEntries(nowMsOverride) {
  const timer = createExecutionTimer_();
  const lockHandle = acquireSheetWriteLock_(OPEN_CHALLENGE_LOCK_TIMEOUT_MS);
  if (!lockHandle.acquired) {
    console.warn(
      '[pruneExpiredDailyLeaderboardEntries] Skipped due to lock_timeout (could not acquire sheet write lock within ' +
        OPEN_CHALLENGE_LOCK_TIMEOUT_MS +
        'ms).'
    );
    return {
      prunedEntries: 0,
      remainingEntries: 0,
      rolledUpEntries: 0,
      rolledUpParticipants: 0,
      skipped: true,
      reason: 'lock_timeout',
    };
  }
  try {
    const nowMs =
      typeof nowMsOverride === 'number' && Number.isFinite(nowMsOverride)
        ? nowMsOverride
        : Date.now();
    const todayUtc = formatDailyLeaderboardUtcDate_(new Date(nowMs));
    const cutoffDate = formatDailyLeaderboardUtcDate_(
      new Date(nowMs - DAILY_LEADERBOARD_TTL_DAYS * 86400 * 1000)
    );
    const doc = getActiveSpreadsheetAndPersistId_();
    const sheetTz = getSpreadsheetTimeZoneSafe_(doc);
    const sheet = doc.getSheetByName(DAILY_LEADERBOARD_SHEET_NAME);

    let prunedEntries = 0;
    let remainingEntries = 0;
    let rolledUpEntries = 0;
    let rolledUpParticipants = 0;
    let rollupWatermarkDate = readAllTimeLeaderboardRollupWatermark_();
    let partial = false;
    let partialReason = '';
    if (sheet && sheet.getLastRow() >= 2) {
      if (timer.isExpired()) {
        partial = true;
        partialReason = 'time_budget_exceeded';
        remainingEntries = sheet.getLastRow() - 1;
      } else {
        const headers = ensureDailyLeaderboardHeaders_(sheet);
        const cols = getDailyLeaderboardColIndices_(headers);
        const data = sheet.getDataRange().getValues();
        const numCols = data[0].length || headers.length;
        const keptRows = [];
        const expiredRows = [];
        for (let i = 1; i < data.length; i++) {
          if (timer.isExpired()) {
            partial = true;
            partialReason = 'time_budget_exceeded';
            break;
          }
          const row = data[i];
          const rowDate = normalizeSheetDateString_(row[cols.utcDateIdx], sheetTz);
          if (rowDate && rowDate < cutoffDate) {
            expiredRows.push(row);
          } else {
            keptRows.push(row);
          }
        }
        if (partial) {
          prunedEntries = 0;
          remainingEntries = data.length - 1;
        } else {
          remainingEntries = keptRows.length;
          if (expiredRows.length > 0) {
            if (timer.isExpired()) {
              partial = true;
              partialReason = 'time_budget_exceeded';
              prunedEntries = 0;
              remainingEntries = data.length - 1;
            } else {
              const rollupRes = rollupExpiredRowsToAllTimeInLock_(
                doc,
                expiredRows,
                cols,
                sheetTz,
                timer
              );
              rolledUpEntries = rollupRes.rolledUpEntries;
              rolledUpParticipants = rollupRes.rolledUpParticipants;
              rollupWatermarkDate = rollupRes.watermarkDate;
              if (rollupRes.partial) {
                partial = true;
                partialReason = rollupRes.reason || 'time_budget_exceeded';
              }

              const finalKeptRows = keptRows.slice();
              let confirmedPrunedCount = 0;
              for (let i = 0; i < expiredRows.length; i++) {
                const expRow = expiredRows[i];
                const expDate = normalizeSheetDateString_(expRow[cols.utcDateIdx], sheetTz);
                if (rollupWatermarkDate && expDate && expDate <= rollupWatermarkDate) {
                  confirmedPrunedCount += 1;
                } else {
                  finalKeptRows.push(expRow);
                }
              }

              prunedEntries = confirmedPrunedCount;
              remainingEntries = finalKeptRows.length;
              if (confirmedPrunedCount > 0) {
                if (finalKeptRows.length > 0) {
                  sheet
                    .getRange(2, 1, finalKeptRows.length, numCols)
                    .setValues(finalKeptRows.map(sanitizeRow));
                }
                sheet.deleteRows(2 + finalKeptRows.length, confirmedPrunedCount);
              }
            }
          }
        }
      }
    }

    let leaguePrune = { prunedLeagues: 0, prunedLeagueMembers: 0, partial: false };
    if (!partial && !timer.isExpired()) {
      leaguePrune = pruneInactivePrivateLeaguesInDoc_(doc, nowMs, timer);
      if (leaguePrune.partial) {
        partial = true;
        partialReason = 'time_budget_exceeded';
      }
    } else if (!partial) {
      partial = true;
      partialReason = 'time_budget_exceeded';
    }

    safeCacheRemoveKeys_([
      getDailyLeaderboardCacheKey_('daily', todayUtc),
      getDailyLeaderboardCacheKey_('weekly', todayUtc),
      getDailyLeaderboardCacheKey_('all_time', todayUtc),
    ]);

    const result = {
      prunedEntries: prunedEntries,
      remainingEntries: remainingEntries,
      rolledUpEntries: rolledUpEntries,
      rolledUpParticipants: rolledUpParticipants,
      rollupWatermarkDate: rollupWatermarkDate,
      cutoffDate: cutoffDate,
      prunedLeagues: leaguePrune.prunedLeagues,
      prunedLeagueMembers: leaguePrune.prunedLeagueMembers,
      partial: partial,
    };
    if (partial) {
      result.reason = partialReason || 'time_budget_exceeded';
      result.elapsedMs = timer.elapsedMs();
    }
    return result;
  } finally {
    releaseSheetWriteLock_(lockHandle, 'Daily Leaderboard prune');
  }
}

// ── Invite-Code Private Friend Leagues ─────────────────────────────────────

function normalizePrivateLeagueCode_(raw) {
  if (raw === undefined || raw === null) return '';
  const cleaned = String(raw).trim().toUpperCase();
  return /^[A-Z0-9]{6}$/.test(cleaned) ? cleaned : '';
}

function generatePrivateLeagueCode_() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

function sanitizePrivateLeagueName_(raw) {
  if (raw === undefined || raw === null) return '';
  return (
    String(raw)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 24)
      .trim()
  );
}

function getPrivateLeagueCacheKey_(leagueCode, period, utcDate) {
  return PRIVATE_LEAGUE_CACHE_PREFIX + leagueCode + '_' + period + '_' + utcDate;
}

function getPrivateLeagueMemberCacheKey_(participantId) {
  return PRIVATE_LEAGUE_MEMBER_CACHE_PREFIX + participantId;
}

function getPrivateLeagueTouchedCacheKey_(leagueCode, utcDate) {
  return PRIVATE_LEAGUE_TOUCHED_CACHE_PREFIX + leagueCode + '_' + utcDate;
}

const PRIVATE_LEAGUES_SHEET_HEADER_CONFIG_ = {
  cacheKey: SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUES,
  defaultHeaders: PRIVATE_LEAGUE_HEADERS,
  fontColor: '#39ff14',
  expectedCols: PRIVATE_LEAGUE_HEADERS.map((name) => ({
    name: name,
    exact: [name.toLowerCase()],
  })),
};

const PRIVATE_LEAGUE_MEMBERS_SHEET_HEADER_CONFIG_ = {
  cacheKey: SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
  defaultHeaders: PRIVATE_LEAGUE_MEMBERS_HEADERS,
  fontColor: '#39ff14',
  expectedCols: PRIVATE_LEAGUE_MEMBERS_HEADERS.map((name) => ({
    name: name,
    exact: [name.toLowerCase()],
  })),
};

function markPrivateLeaguesSheetInitialized_() {
  safeCachePutJson_(SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES, true, SHEET_HEADERS_CACHE_TTL_SECONDS);
}

function markPrivateLeagueMembersSheetInitialized_() {
  safeCachePutJson_(
    SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
    true,
    SHEET_HEADERS_CACHE_TTL_SECONDS
  );
}

function ensurePrivateLeaguesHeaders_(sheet) {
  const headers = ensureSheetHeaders_(sheet, PRIVATE_LEAGUES_SHEET_HEADER_CONFIG_);
  markPrivateLeaguesSheetInitialized_();
  return headers;
}

function ensurePrivateLeagueMembersHeaders_(sheet) {
  const headers = ensureSheetHeaders_(sheet, PRIVATE_LEAGUE_MEMBERS_SHEET_HEADER_CONFIG_);
  markPrivateLeagueMembersSheetInitialized_();
  return headers;
}

function getPrivateLeaguesColIndices_(headers) {
  const headerMap = buildHeaderIndexMap_(headers || PRIVATE_LEAGUE_HEADERS);
  return {
    headerMap: headerMap,
    leagueCodeIdx: resolveHeaderIdx_(headerMap, 'league code', 0),
    leagueNameIdx: resolveHeaderIdx_(headerMap, 'league name', 1),
    createdByIdx: resolveHeaderIdx_(headerMap, 'created by', 2),
    createdAtIdx: resolveHeaderIdx_(headerMap, 'created at', 3),
    lastActiveAtIdx: resolveHeaderIdx_(headerMap, 'last active at', 4),
  };
}

function getPrivateLeagueMembersColIndices_(headers) {
  const headerMap = buildHeaderIndexMap_(headers || PRIVATE_LEAGUE_MEMBERS_HEADERS);
  return {
    headerMap: headerMap,
    leagueCodeIdx: resolveHeaderIdx_(headerMap, 'league code', 0),
    participantIdIdx: resolveHeaderIdx_(headerMap, 'participant id', 1),
    playerNameIdx: resolveHeaderIdx_(headerMap, 'player name', 2),
    joinedAtIdx: resolveHeaderIdx_(headerMap, 'joined at', 3),
    statusIdx: resolveHeaderIdx_(headerMap, 'status', 4),
  };
}

function readPrivateLeagueRangesViaSheetsV4_(
  spreadsheetId,
  ranges,
  initCacheKeys,
  headerCacheKeys,
  skipInitCheck
) {
  if (!spreadsheetId || !hasSheetsValuesMethod_('batchGet')) {
    return { ok: false, valueRanges: [] };
  }
  const safeInitKeys = Array.isArray(initCacheKeys) ? initCacheKeys : [];
  if (!skipInitCheck && safeInitKeys.length > 0) {
    const initCached = safeCacheGetAllJson_(safeInitKeys);
    for (let i = 0; i < safeInitKeys.length; i++) {
      if (!initCached[safeInitKeys[i]]) {
        return { ok: false, valueRanges: [] };
      }
    }
  }
  const keysToClearOnFail = safeInitKeys.concat(
    Array.isArray(headerCacheKeys) ? headerCacheKeys : []
  );
  try {
    const batch = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, { ranges: ranges });
    if (batch && Array.isArray(batch.valueRanges) && batch.valueRanges.length >= ranges.length) {
      const valueRanges = [];
      for (let i = 0; i < ranges.length; i++) {
        valueRanges.push(
          Array.isArray(batch.valueRanges[i] && batch.valueRanges[i].values)
            ? batch.valueRanges[i].values
            : []
        );
      }
      return { ok: true, valueRanges: valueRanges };
    }
    safeCacheRemoveKeys_(keysToClearOnFail);
    return { ok: false, valueRanges: [] };
  } catch (v4Err) {
    console.warn(
      'Sheets v4 batchGet failed for private leagues; falling back to SpreadsheetApp:',
      v4Err
    );
    safeCacheRemoveKeys_(keysToClearOnFail);
    return { ok: false, valueRanges: [] };
  }
}

function buildActivePrivateLeaguesByParticipant_(memberRows, memberHeaders) {
  const byPid = {};
  if (!Array.isArray(memberRows)) return byPid;
  const cols = getPrivateLeagueMembersColIndices_(memberHeaders);
  for (let i = 0; i < memberRows.length; i++) {
    const row = memberRows[i];
    if (!Array.isArray(row) || row.length === 0) continue;
    const pid = String(unquoteSheetCell_(row[cols.participantIdIdx]) || '').trim();
    const status = String(unquoteSheetCell_(row[cols.statusIdx]) || '')
      .trim()
      .toLowerCase();
    if (!pid || status !== 'active') continue;
    const code = normalizePrivateLeagueCode_(unquoteSheetCell_(row[cols.leagueCodeIdx]));
    if (!code) continue;
    if (!byPid[pid]) {
      byPid[pid] = [code];
    } else if (byPid[pid].indexOf(code) === -1) {
      byPid[pid].push(code);
    }
  }
  return byPid;
}

function getPrivateLeagueActiveMembersGen_() {
  const token = safeCacheGetJson_(PRIVATE_LEAGUE_ACTIVE_MEMBERS_GEN_CACHE_KEY);
  return typeof token === 'string' && token.length > 0 ? token : null;
}

function bumpPrivateLeagueActiveMembersGen_() {
  const nextToken = nextShardedCacheIndexVersion_();
  safeCachePutJson_(
    PRIVATE_LEAGUE_ACTIVE_MEMBERS_GEN_CACHE_KEY,
    nextToken,
    SHEET_HEADERS_CACHE_TTL_SECONDS
  );
  return nextToken;
}

function cachePrivateLeagueParticipantMemberships_(participantIds, allActiveMembers) {
  const activeMap =
    allActiveMembers && typeof allActiveMembers === 'object' ? allActiveMembers : {};
  const entries = {};
  let count = 0;
  if (Array.isArray(participantIds)) {
    for (let i = 0; i < participantIds.length; i++) {
      const pid = String(participantIds[i] || '').trim();
      if (!pid) continue;
      const codes = Array.isArray(activeMap[pid]) ? activeMap[pid] : [];
      entries[getPrivateLeagueMemberCacheKey_(pid)] = codes;
      count += 1;
    }
  }
  if (count > 0) {
    safeCachePutAllJson_(entries, PRIVATE_LEAGUE_CACHE_TTL_SECONDS);
  }
  putShardedCacheIndex_(
    PRIVATE_LEAGUE_ACTIVE_MEMBERS_CACHE_KEY,
    activeMap,
    PRIVATE_LEAGUE_CACHE_TTL_SECONDS
  );
}

function updatePrivateLeagueParticipantMembershipCache_(
  participantId,
  activeCodes,
  allActiveMembers
) {
  if (!participantId) return;
  const normalized = [];
  const seen = new Set();
  if (Array.isArray(activeCodes)) {
    for (let i = 0; i < activeCodes.length; i++) {
      const code = normalizePrivateLeagueCode_(activeCodes[i]);
      if (code && !seen.has(code)) {
        seen.add(code);
        normalized.push(code);
      }
    }
  }
  safeCachePutJson_(
    getPrivateLeagueMemberCacheKey_(participantId),
    normalized,
    PRIVATE_LEAGUE_CACHE_TTL_SECONDS
  );
  if (allActiveMembers && typeof allActiveMembers === 'object') {
    if (normalized.length > 0) {
      allActiveMembers[participantId] = normalized;
    } else {
      delete allActiveMembers[participantId];
    }
    putShardedCacheIndex_(
      PRIVATE_LEAGUE_ACTIVE_MEMBERS_CACHE_KEY,
      allActiveMembers,
      PRIVATE_LEAGUE_CACHE_TTL_SECONDS
    );
  } else {
    updateShardedCacheIndexEntry_(
      PRIVATE_LEAGUE_ACTIVE_MEMBERS_CACHE_KEY,
      participantId,
      normalized.length > 0 ? normalized : undefined,
      PRIVATE_LEAGUE_CACHE_TTL_SECONDS
    );
  }
}

function ensurePrivateLeaguesSheet_(doc) {
  let sheet = doc.getSheetByName(PRIVATE_LEAGUES_SHEET_NAME);
  if (!sheet) {
    sheet = doc.insertSheet(PRIVATE_LEAGUES_SHEET_NAME);
  }
  ensurePrivateLeaguesHeaders_(sheet);
  return sheet;
}

function ensurePrivateLeagueMembersSheet_(doc) {
  let sheet = doc.getSheetByName(PRIVATE_LEAGUE_MEMBERS_SHEET_NAME);
  if (!sheet) {
    sheet = doc.insertSheet(PRIVATE_LEAGUE_MEMBERS_SHEET_NAME);
  }
  ensurePrivateLeagueMembersHeaders_(sheet);
  return sheet;
}

function invalidatePrivateLeagueCache_(leagueCode, todayUtc) {
  const code = normalizePrivateLeagueCode_(leagueCode);
  if (!code) return;
  const dateStr = todayUtc || formatDailyLeaderboardUtcDate_(new Date());
  safeCacheRemoveKeys_([
    getPrivateLeagueCacheKey_(code, 'daily', dateStr),
    getPrivateLeagueCacheKey_(code, 'weekly', dateStr),
    getPrivateLeagueCacheKey_(code, 'all_time', dateStr),
    PRIVATE_LEAGUE_NEGATIVE_CACHE_PREFIX + code,
  ]);
}

function syncPrivateLeagueMemberNicknameInLock_(params) {
  let doc = params.doc || null;
  const persistedSpreadsheetId = params.persistedSpreadsheetId || getPersistedSpreadsheetId_();
  const participantId = String(params.participantId || '').trim();
  const nickname = String(params.nickname || '').trim();
  const hasPreloadedMemberRows =
    Array.isArray(params.memberRows) && Array.isArray(params.memberHeaders);
  const updatedAt =
    params.updatedAt !== undefined && params.updatedAt !== null
      ? String(params.updatedAt).trim()
      : '';
  const skipMembershipCacheWrite = Boolean(params.skipMembershipCacheWrite);
  if (!participantId || !nickname) {
    return { doc: doc, updatedCount: 0, activeLeagueCodes: [] };
  }

  if (!hasPreloadedMemberRows) {
    // Fast exit when per-participant or sharded membership cache explicitly confirms zero active leagues
    const cachedMemberCodes = safeCacheGetJson_(getPrivateLeagueMemberCacheKey_(participantId));
    if (Array.isArray(cachedMemberCodes) && cachedMemberCodes.length === 0) {
      return { doc: doc, updatedCount: 0, activeLeagueCodes: [] };
    }
    if (!Array.isArray(cachedMemberCodes)) {
      const activeLookup = getShardedCacheIndexEntry_(
        PRIVATE_LEAGUE_ACTIVE_MEMBERS_CACHE_KEY,
        participantId
      );
      if (activeLookup.hit) {
        const rawCodes = Array.isArray(activeLookup.value) ? activeLookup.value : [];
        const normalizedCodes = [];
        const seenCodes = new Set();
        for (let i = 0; i < rawCodes.length; i++) {
          const code = normalizePrivateLeagueCode_(rawCodes[i]);
          if (code && !seenCodes.has(code)) {
            seenCodes.add(code);
            normalizedCodes.push(code);
          }
        }
        safeCachePutJson_(
          getPrivateLeagueMemberCacheKey_(participantId),
          normalizedCodes,
          PRIVATE_LEAGUE_CACHE_TTL_SECONDS
        );
        if (normalizedCodes.length === 0) {
          return { doc: doc, updatedCount: 0, activeLeagueCodes: [] };
        }
      }
    }
  }

  let membersSheet = hasPreloadedMemberRows ? params.membersSheet || null : null;
  let memberRows = hasPreloadedMemberRows ? params.memberRows : null;
  let memberHeaders = hasPreloadedMemberRows ? params.memberHeaders : null;

  if (memberRows === null && !doc && persistedSpreadsheetId) {
    const cachedMemberHeaders = getCachedSheetHeadersForV4_(
      PRIVATE_LEAGUE_MEMBERS_SHEET_HEADER_CONFIG_,
      SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS
    );
    if (cachedMemberHeaders) {
      const memberEndCol = colIndexToLetter_(cachedMemberHeaders.length - 1);
      const v4Read = readPrivateLeagueRangesViaSheetsV4_(
        persistedSpreadsheetId,
        ["'" + PRIVATE_LEAGUE_MEMBERS_SHEET_NAME + "'!A2:" + memberEndCol],
        [SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS],
        [SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS]
      );
      if (v4Read.ok) {
        memberRows = v4Read.valueRanges[0];
        memberHeaders = cachedMemberHeaders;
      }
    } else if (hasSheetsValuesMethod_('get')) {
      try {
        const cachedRawHeaders = safeCacheGetJson_(
          PRIVATE_LEAGUE_MEMBERS_SHEET_HEADER_CONFIG_.cacheKey
        );
        const resolvedHeaders = hasValidSheetHeaders_(
          cachedRawHeaders,
          PRIVATE_LEAGUE_MEMBERS_SHEET_HEADER_CONFIG_
        )
          ? cachedRawHeaders
          : PRIVATE_LEAGUE_MEMBERS_HEADERS;
        const memberEndCol = colIndexToLetter_(resolvedHeaders.length - 1);
        const resp = Sheets.Spreadsheets.Values.get(
          persistedSpreadsheetId,
          "'" + PRIVATE_LEAGUE_MEMBERS_SHEET_NAME + "'!A2:" + memberEndCol
        );
        memberRows = resp && Array.isArray(resp.values) ? resp.values : [];
        memberHeaders = resolvedHeaders;
      } catch (_) {
        // Private_League_Members sheet not initialized yet on warm Sheets v4 path
        return { doc: doc, updatedCount: 0, activeLeagueCodes: [] };
      }
    }
  }

  if (memberRows === null) {
    doc = doc || getActiveSpreadsheetAndPersistId_();
    membersSheet = doc.getSheetByName(PRIVATE_LEAGUE_MEMBERS_SHEET_NAME);
    if (!membersSheet || membersSheet.getLastRow() < 2) {
      return { doc: doc, updatedCount: 0, activeLeagueCodes: [] };
    }
    memberHeaders = ensurePrivateLeagueMembersHeaders_(membersSheet);
    memberRows = membersSheet
      .getRange(2, 1, membersSheet.getLastRow() - 1, memberHeaders.length)
      .getValues();
  }

  const mCols = getPrivateLeagueMembersColIndices_(memberHeaders);
  const nickColLetter = colIndexToLetter_(mCols.playerNameIdx);
  const activeLeagueCodes = [];
  const rowNumbersToUpdate = [];

  for (let i = 0; i < memberRows.length; i++) {
    const row = memberRows[i];
    if (!Array.isArray(row) || row.length === 0) continue;
    const rPid = String(unquoteSheetCell_(row[mCols.participantIdIdx]) || '').trim();
    if (rPid !== participantId) continue;
    const rStatus = String(unquoteSheetCell_(row[mCols.statusIdx]) || '')
      .trim()
      .toLowerCase();
    if (rStatus !== 'active') continue;
    const rCode = normalizePrivateLeagueCode_(unquoteSheetCell_(row[mCols.leagueCodeIdx]));
    if (rCode && activeLeagueCodes.indexOf(rCode) === -1) {
      activeLeagueCodes.push(rCode);
    }
    const prevNick = String(unquoteSheetCell_(row[mCols.playerNameIdx]) || '').trim();
    if (prevNick !== nickname) {
      rowNumbersToUpdate.push(i + 2);
    }
  }

  if (rowNumbersToUpdate.length > 0) {
    const sanitizedNickname = sanitizeCellValue(nickname);
    const sanitizedUpdatedAt = updatedAt ? sanitizeCellValue(updatedAt) : '';
    const shouldUpdateJoinedAt = Boolean(sanitizedUpdatedAt && mCols.joinedAtIdx >= 0);
    const nickAndJoinedContiguous =
      shouldUpdateJoinedAt && mCols.joinedAtIdx === mCols.playerNameIdx + 1;
    const joinedColLetter = shouldUpdateJoinedAt ? colIndexToLetter_(mCols.joinedAtIdx) : '';

    for (let u = 0; u < rowNumbersToUpdate.length; u++) {
      const rowIdx = rowNumbersToUpdate[u] - 2;
      const targetRow = Array.isArray(memberRows[rowIdx]) ? memberRows[rowIdx].slice() : [];
      while (targetRow.length < memberHeaders.length) {
        targetRow.push('');
      }
      targetRow[mCols.playerNameIdx] = sanitizedNickname;
      if (shouldUpdateJoinedAt) {
        targetRow[mCols.joinedAtIdx] = sanitizedUpdatedAt;
      }
      memberRows[rowIdx] = targetRow;
    }

    const contiguousRanges = groupContiguousRowNumbers_(rowNumbersToUpdate);
    const activeSpreadsheetId = persistedSpreadsheetId || getPersistedSpreadsheetId_();
    let wroteV4 = false;

    if (
      activeSpreadsheetId &&
      hasSheetsValuesMethod_('batchUpdate') &&
      safeCacheGetJson_(SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS)
    ) {
      try {
        const batchData = [];
        for (let r = 0; r < contiguousRanges.length; r++) {
          const seg = contiguousRanges[r];
          if (nickAndJoinedContiguous) {
            const values = [];
            for (let rowNum = seg.start; rowNum <= seg.end; rowNum++) {
              values.push([sanitizedNickname, sanitizedUpdatedAt]);
            }
            batchData.push({
              range:
                "'" +
                PRIVATE_LEAGUE_MEMBERS_SHEET_NAME +
                "'!" +
                nickColLetter +
                seg.start +
                ':' +
                joinedColLetter +
                seg.end,
              values: values,
            });
          } else {
            const nickValues = [];
            const joinedValues = [];
            for (let rowNum = seg.start; rowNum <= seg.end; rowNum++) {
              nickValues.push([sanitizedNickname]);
              if (shouldUpdateJoinedAt) {
                joinedValues.push([sanitizedUpdatedAt]);
              }
            }
            batchData.push({
              range:
                "'" +
                PRIVATE_LEAGUE_MEMBERS_SHEET_NAME +
                "'!" +
                nickColLetter +
                seg.start +
                ':' +
                nickColLetter +
                seg.end,
              values: nickValues,
            });
            if (shouldUpdateJoinedAt) {
              batchData.push({
                range:
                  "'" +
                  PRIVATE_LEAGUE_MEMBERS_SHEET_NAME +
                  "'!" +
                  joinedColLetter +
                  seg.start +
                  ':' +
                  joinedColLetter +
                  seg.end,
                values: joinedValues,
              });
            }
          }
        }
        Sheets.Spreadsheets.Values.batchUpdate(
          {
            valueInputOption: 'RAW',
            data: batchData,
          },
          activeSpreadsheetId
        );
        wroteV4 = true;
      } catch (v4NickErr) {
        console.warn(
          'Sheets v4 batchUpdate failed on Private_League_Members nickname sync; falling back to SpreadsheetApp:',
          v4NickErr
        );
        safeCacheRemoveKeys_([
          SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
          SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
        ]);
      }
    }

    if (!wroteV4) {
      doc = doc || getActiveSpreadsheetAndPersistId_();
      membersSheet = membersSheet || doc.getSheetByName(PRIVATE_LEAGUE_MEMBERS_SHEET_NAME);
      if (membersSheet) {
        for (let r = 0; r < contiguousRanges.length; r++) {
          const seg = contiguousRanges[r];
          const count = seg.end - seg.start + 1;
          if (nickAndJoinedContiguous) {
            const values = [];
            for (let rowNum = seg.start; rowNum <= seg.end; rowNum++) {
              values.push([sanitizedNickname, sanitizedUpdatedAt]);
            }
            membersSheet.getRange(seg.start, mCols.playerNameIdx + 1, count, 2).setValues(values);
          } else {
            const nickValues = [];
            const joinedValues = [];
            for (let rowNum = seg.start; rowNum <= seg.end; rowNum++) {
              nickValues.push([sanitizedNickname]);
              if (shouldUpdateJoinedAt) {
                joinedValues.push([sanitizedUpdatedAt]);
              }
            }
            membersSheet
              .getRange(seg.start, mCols.playerNameIdx + 1, count, 1)
              .setValues(nickValues);
            if (shouldUpdateJoinedAt) {
              membersSheet
                .getRange(seg.start, mCols.joinedAtIdx + 1, count, 1)
                .setValues(joinedValues);
            }
          }
        }
      }
    }
  }

  if (!skipMembershipCacheWrite) {
    const allActiveMembers = buildActivePrivateLeaguesByParticipant_(memberRows, memberHeaders);
    updatePrivateLeagueParticipantMembershipCache_(
      participantId,
      activeLeagueCodes,
      allActiveMembers
    );
  }

  return {
    doc: doc,
    updatedCount: rowNumbersToUpdate.length,
    activeLeagueCodes: activeLeagueCodes,
  };
}

function invalidatePrivateLeagueCachesForParticipant_(participantId, todayUtc, knownActiveCodes) {
  if (!participantId) return;
  let codes = Array.isArray(knownActiveCodes) ? knownActiveCodes : null;
  if (!codes) {
    const cachedCodes = safeCacheGetJson_(getPrivateLeagueMemberCacheKey_(participantId));
    if (Array.isArray(cachedCodes)) {
      codes = cachedCodes;
    } else {
      const activeMembersGenBefore = getPrivateLeagueActiveMembersGen_();
      const activeLookup = getShardedCacheIndexEntry_(
        PRIVATE_LEAGUE_ACTIVE_MEMBERS_CACHE_KEY,
        participantId
      );
      if (activeLookup.hit) {
        const rawCodes = Array.isArray(activeLookup.value) ? activeLookup.value : [];
        const normalizedCodes = [];
        const seenCodes = new Set();
        for (let i = 0; i < rawCodes.length; i++) {
          const code = normalizePrivateLeagueCode_(rawCodes[i]);
          if (code && !seenCodes.has(code)) {
            seenCodes.add(code);
            normalizedCodes.push(code);
          }
        }
        if (getPrivateLeagueActiveMembersGen_() === activeMembersGenBefore) {
          safeCachePutJson_(
            getPrivateLeagueMemberCacheKey_(participantId),
            normalizedCodes,
            PRIVATE_LEAGUE_CACHE_TTL_SECONDS
          );
        }
        codes = normalizedCodes;
      }
    }
  }
  if (!Array.isArray(codes) || codes.length === 0) return;
  const dateStr = todayUtc || formatDailyLeaderboardUtcDate_(new Date());
  const keys = [];
  const seen = new Set();
  for (let i = 0; i < codes.length; i++) {
    const code = normalizePrivateLeagueCode_(codes[i]);
    if (code && !seen.has(code)) {
      seen.add(code);
      keys.push(getPrivateLeagueCacheKey_(code, 'daily', dateStr));
      keys.push(getPrivateLeagueCacheKey_(code, 'weekly', dateStr));
      keys.push(getPrivateLeagueCacheKey_(code, 'all_time', dateStr));
    }
  }
  if (keys.length > 0) {
    safeCacheRemoveKeys_(keys);
  }
}

function touchPrivateLeaguesLastActiveForParticipant_(
  doc,
  activeSpreadsheetId,
  participantId,
  todayUtc,
  updatedAt
) {
  if (!participantId || !todayUtc || !updatedAt) return;
  try {
    let activeDoc = doc;
    const spreadsheetId = activeSpreadsheetId || getPersistedSpreadsheetId_();
    let activeCodes = null;

    const cachedMemberCodes = safeCacheGetJson_(getPrivateLeagueMemberCacheKey_(participantId));
    if (Array.isArray(cachedMemberCodes)) {
      activeCodes = new Set();
      for (let i = 0; i < cachedMemberCodes.length; i++) {
        const code = normalizePrivateLeagueCode_(cachedMemberCodes[i]);
        if (code) activeCodes.add(code);
      }
    } else {
      const activeMembersGenBefore = getPrivateLeagueActiveMembersGen_();
      const activeLookup = getShardedCacheIndexEntry_(
        PRIVATE_LEAGUE_ACTIVE_MEMBERS_CACHE_KEY,
        participantId
      );
      if (activeLookup.hit) {
        activeCodes = new Set();
        const pidCodes = Array.isArray(activeLookup.value) ? activeLookup.value : [];
        const normalizedCodes = [];
        for (let i = 0; i < pidCodes.length; i++) {
          const code = normalizePrivateLeagueCode_(pidCodes[i]);
          if (code && !activeCodes.has(code)) {
            activeCodes.add(code);
            normalizedCodes.push(code);
          }
        }
        if (getPrivateLeagueActiveMembersGen_() === activeMembersGenBefore) {
          safeCachePutJson_(
            getPrivateLeagueMemberCacheKey_(participantId),
            normalizedCodes,
            PRIVATE_LEAGUE_CACHE_TTL_SECONDS
          );
        }
      }
    }

    if (activeCodes === null) {
      const activeMembersGenBefore = getPrivateLeagueActiveMembersGen_();
      let memberRows = null;
      let memberHeaders = null;
      if (!activeDoc && spreadsheetId && hasSheetsValuesMethod_('get')) {
        const cachedMemberHeaders = safeCacheGetJson_(
          PRIVATE_LEAGUE_MEMBERS_SHEET_HEADER_CONFIG_.cacheKey
        );
        memberHeaders = hasValidSheetHeaders_(
          cachedMemberHeaders,
          PRIVATE_LEAGUE_MEMBERS_SHEET_HEADER_CONFIG_
        )
          ? cachedMemberHeaders
          : PRIVATE_LEAGUE_MEMBERS_HEADERS;
        const endCol = colIndexToLetter_(memberHeaders.length - 1);
        const resp = Sheets.Spreadsheets.Values.get(
          spreadsheetId,
          "'" + PRIVATE_LEAGUE_MEMBERS_SHEET_NAME + "'!A2:" + endCol
        );
        memberRows = resp && Array.isArray(resp.values) ? resp.values : [];
      } else {
        activeDoc = activeDoc || getActiveSpreadsheetAndPersistId_();
        const membersSheet = activeDoc.getSheetByName(PRIVATE_LEAGUE_MEMBERS_SHEET_NAME);
        if (!membersSheet || membersSheet.getLastRow() < 2) return;
        memberHeaders = ensurePrivateLeagueMembersHeaders_(membersSheet);
        memberRows = membersSheet
          .getRange(2, 1, membersSheet.getLastRow() - 1, memberHeaders.length)
          .getValues();
      }
      const allActive = buildActivePrivateLeaguesByParticipant_(memberRows, memberHeaders);
      const pidCodes = Array.isArray(allActive[participantId]) ? allActive[participantId] : [];
      if (getPrivateLeagueActiveMembersGen_() === activeMembersGenBefore) {
        updatePrivateLeagueParticipantMembershipCache_(participantId, pidCodes, allActive);
      }
      activeCodes = new Set(pidCodes);
    }

    if (activeCodes.size === 0) return;

    const untouchedCodes = new Set();
    activeCodes.forEach((code) => {
      if (!safeCacheGetJson_(getPrivateLeagueTouchedCacheKey_(code, todayUtc))) {
        untouchedCodes.add(code);
      }
    });
    if (untouchedCodes.size === 0) return;

    const lockHandle = acquireSheetWriteLock_(OPEN_CHALLENGE_LOCK_TIMEOUT_MS);
    if (!lockHandle.acquired) {
      console.warn(
        'Could not acquire document write lock for Private_Leagues Last Active At touch; skipping.'
      );
      return;
    }

    let touchedCacheEntries = null;
    try {
      let leagueRows = null;
      let leagueHeaders = null;
      let leaguesSheet = null;
      if (!activeDoc && spreadsheetId && hasSheetsValuesMethod_('get')) {
        const cachedLeagueHeaders = safeCacheGetJson_(
          PRIVATE_LEAGUES_SHEET_HEADER_CONFIG_.cacheKey
        );
        leagueHeaders = hasValidSheetHeaders_(
          cachedLeagueHeaders,
          PRIVATE_LEAGUES_SHEET_HEADER_CONFIG_
        )
          ? cachedLeagueHeaders
          : PRIVATE_LEAGUE_HEADERS;
        const endCol = colIndexToLetter_(leagueHeaders.length - 1);
        const resp = Sheets.Spreadsheets.Values.get(
          spreadsheetId,
          "'" + PRIVATE_LEAGUES_SHEET_NAME + "'!A2:" + endCol
        );
        leagueRows = resp && Array.isArray(resp.values) ? resp.values : [];
      } else {
        activeDoc = activeDoc || getActiveSpreadsheetAndPersistId_();
        leaguesSheet = activeDoc.getSheetByName(PRIVATE_LEAGUES_SHEET_NAME);
        if (!leaguesSheet || leaguesSheet.getLastRow() < 2) return;
        leagueHeaders = ensurePrivateLeaguesHeaders_(leaguesSheet);
        leagueRows = leaguesSheet
          .getRange(2, 1, leaguesSheet.getLastRow() - 1, leagueHeaders.length)
          .getValues();
      }

      const lCols = getPrivateLeaguesColIndices_(leagueHeaders);
      const lastActiveColLetter = colIndexToLetter_(lCols.lastActiveAtIdx);

      const rowsToUpdate = [];
      for (let i = 0; i < leagueRows.length; i++) {
        const row = leagueRows[i];
        if (!row || row.length === 0) continue;
        const code = normalizePrivateLeagueCode_(unquoteSheetCell_(row[lCols.leagueCodeIdx]));
        if (!code || !untouchedCodes.has(code)) continue;
        const lastActiveMs = parseSheetTimestampMs_(row[lCols.lastActiveAtIdx]);
        if (
          Number.isFinite(lastActiveMs) &&
          formatDailyLeaderboardUtcDate_(new Date(lastActiveMs)) >= todayUtc
        ) {
          continue;
        }
        rowsToUpdate.push(i + 2);
      }

      touchedCacheEntries = {};
      untouchedCodes.forEach((code) => {
        touchedCacheEntries[getPrivateLeagueTouchedCacheKey_(code, todayUtc)] = true;
      });

      if (rowsToUpdate.length > 0) {
        const sanitizedUpdatedAt = sanitizeCellValue(updatedAt);
        let updatedViaV4 = false;
        if (spreadsheetId && hasSheetsValuesMethod_('batchUpdate')) {
          try {
            const batchData = rowsToUpdate.map((rowNum) => ({
              range: "'" + PRIVATE_LEAGUES_SHEET_NAME + "'!" + lastActiveColLetter + rowNum,
              values: [[sanitizedUpdatedAt]],
            }));
            Sheets.Spreadsheets.Values.batchUpdate(
              {
                valueInputOption: 'RAW',
                data: batchData,
              },
              spreadsheetId
            );
            updatedViaV4 = true;
          } catch (batchErr) {
            console.warn(
              'Sheets v4 batchUpdate failed for ' +
                PRIVATE_LEAGUES_SHEET_NAME +
                ' Last Active At; falling back to SpreadsheetApp:',
              batchErr
            );
          }
        }

        if (!updatedViaV4) {
          activeDoc = activeDoc || getActiveSpreadsheetAndPersistId_();
          leaguesSheet = leaguesSheet || activeDoc.getSheetByName(PRIVATE_LEAGUES_SHEET_NAME);
          if (!leaguesSheet) {
            touchedCacheEntries = null;
            return;
          }
          for (let r = 0; r < rowsToUpdate.length; r++) {
            leaguesSheet
              .getRange(rowsToUpdate[r], lCols.lastActiveAtIdx + 1, 1, 1)
              .setValues([[sanitizedUpdatedAt]]);
          }
        }
      }
    } finally {
      releaseSheetWriteLock_(lockHandle, 'Private Leagues Last Active At');
    }

    if (touchedCacheEntries) {
      safeCachePutAllJson_(touchedCacheEntries, PRIVATE_LEAGUE_CACHE_TTL_SECONDS);
    }
  } catch (touchErr) {
    console.warn('Private league Last Active At touch failed:', touchErr);
  }
}

function preparePrivateLeagueMutationRequest_(
  payload,
  rateLimitAction,
  allowAppendOnlyV4,
  validateTarget
) {
  const participantValidation = validateLeaderboardParticipantPayload_(payload);
  if (!participantValidation.valid) {
    return { ok: false, response: participantValidation.response };
  }
  const { participantId, nickname } = participantValidation;

  let target = null;
  if (typeof validateTarget === 'function') {
    const targetValidation = validateTarget(payload);
    if (!targetValidation.ok) return { ok: false, response: targetValidation.response };
    target = targetValidation;
  }

  const now = new Date();
  const todayUtc = formatDailyLeaderboardUtcDate_(now);
  const hasEntriesField = Array.isArray(payload.entries);
  const validatedEntries = hasEntriesField
    ? validateDailyLeaderboardEntries_(payload, todayUtc, {
        allowEmpty: true,
        allowSingleGame: false,
        ignoreStaleDate: true,
      })
    : { valid: true, entries: [], skippedStaleDate: false };
  if (!validatedEntries.valid) {
    return {
      ok: false,
      response: jsonResponse_({
        status: 'error',
        code: validatedEntries.code,
        message: validatedEntries.message,
      }),
    };
  }

  const rawSnapshotPeriod =
    payload.includeSnapshotPeriod !== undefined && payload.includeSnapshotPeriod !== null
      ? String(payload.includeSnapshotPeriod).trim().toLowerCase()
      : '';

  const rl = checkOpenChallengeRateLimit_(rateLimitAction, participantId);
  if (!rl.allowed) return { ok: false, response: buildOpenChallengeRateLimitResponse_(rl) };

  const persistedSpreadsheetId = getPersistedSpreadsheetId_();
  const hasV4Write = allowAppendOnlyV4
    ? hasSheetsValuesMethod_('batchUpdate') || hasSheetsValuesMethod_('append')
    : hasSheetsValuesMethod_('batchUpdate');
  const canUseV4 = Boolean(
    persistedSpreadsheetId &&
    hasSheetsValuesMethod_('batchGet') &&
    hasV4Write &&
    safeCacheGetJson_(SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES) &&
    safeCacheGetJson_(SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS)
  );
  const doc = canUseV4 ? null : getActiveSpreadsheetAndPersistId_();

  return {
    ok: true,
    participantId,
    nickname,
    target,
    nowIso: now.toISOString(),
    todayUtc,
    hasEntriesField,
    normalizedEntries: validatedEntries.entries,
    rawSnapshotPeriod,
    persistedSpreadsheetId,
    doc,
  };
}

function readPrivateLeagueTablesViaV4_(doc, persistedSpreadsheetId) {
  if (!doc && persistedSpreadsheetId) {
    const leagueHeaders = getCachedSheetHeadersForV4_(
      PRIVATE_LEAGUES_SHEET_HEADER_CONFIG_,
      SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES
    );
    const memberHeaders = getCachedSheetHeadersForV4_(
      PRIVATE_LEAGUE_MEMBERS_SHEET_HEADER_CONFIG_,
      SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS
    );
    if (leagueHeaders && memberHeaders) {
      const leagueEndCol = colIndexToLetter_(leagueHeaders.length - 1);
      const memberEndCol = colIndexToLetter_(memberHeaders.length - 1);
      const v4Read = readPrivateLeagueRangesViaSheetsV4_(
        persistedSpreadsheetId,
        [
          "'" + PRIVATE_LEAGUES_SHEET_NAME + "'!A2:" + leagueEndCol,
          "'" + PRIVATE_LEAGUE_MEMBERS_SHEET_NAME + "'!A2:" + memberEndCol,
        ],
        [SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES, SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS],
        [SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUES, SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS]
      );
      if (v4Read.ok) {
        return {
          leagueRows: v4Read.valueRanges[0],
          memberRows: v4Read.valueRanges[1],
          leagueHeaders,
          memberHeaders,
        };
      }
    }
  }
  return { leagueRows: null, memberRows: null, leagueHeaders: null, memberHeaders: null };
}

function appendPrivateLeagueRowViaV4_(
  spreadsheetId,
  sheetName,
  row,
  actionName,
  cacheKeysToRemove
) {
  try {
    Sheets.Spreadsheets.Values.append({ values: [row] }, spreadsheetId, "'" + sheetName + "'!A1", {
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
    });
    return true;
  } catch (v4AppendErr) {
    console.warn(
      'Sheets v4 append failed for ' +
        sheetName +
        ' on ' +
        actionName +
        '; falling back to SpreadsheetApp:',
      v4AppendErr
    );
    safeCacheRemoveKeys_(cacheKeysToRemove);
    return false;
  }
}

function finalizePrivateLeagueMutationInLock_(prep, state) {
  let doc = state.doc;
  const memberNickSync = syncPrivateLeagueMemberNicknameInLock_({
    doc,
    persistedSpreadsheetId: prep.persistedSpreadsheetId,
    participantId: prep.participantId,
    nickname: prep.nickname,
    memberRows: state.postWriteMemberRows,
    memberHeaders: state.memberHeaders,
    membersSheet: state.membersSheet,
    updatedAt: prep.nowIso,
    skipMembershipCacheWrite: true,
  });
  doc = memberNickSync.doc;

  let upsertedCount = 0;
  let postWriteLbRows = null;
  let postWriteLbHeaders = null;
  let postWriteSheetTz = null;
  if (prep.normalizedEntries.length > 0) {
    const upsertResult = upsertDailyLeaderboardEntriesInLock_({
      doc,
      persistedSpreadsheetId: prep.persistedSpreadsheetId,
      participantId: prep.participantId,
      nickname: prep.nickname,
      todayUtc: prep.todayUtc,
      updatedAt: prep.nowIso,
      normalizedEntries: prep.normalizedEntries,
      updateNicknameOnly: false,
    });
    doc = upsertResult.doc;
    upsertedCount = upsertResult.upsertedCount;
    postWriteLbRows = upsertResult.postWriteRows;
    postWriteLbHeaders = upsertResult.postWriteHeaders;
    postWriteSheetTz = upsertResult.postWriteSheetTz;
  }

  const allActiveMembers = buildActivePrivateLeaguesByParticipant_(
    state.postWriteMemberRows,
    state.memberHeaders
  );
  bumpPrivateLeagueActiveMembersGen_();
  updatePrivateLeagueParticipantMembershipCache_(
    prep.participantId,
    state.participantCodes,
    allActiveMembers
  );

  return {
    doc,
    syncedMemberNicknameCount: memberNickSync.updatedCount,
    upsertedCount,
    postWriteLbRows,
    postWriteLbHeaders,
    postWriteSheetTz,
    updatedParticipantCodes: state.participantCodes,
  };
}

function finalizePrivateLeagueMutationPostLock_(
  prep,
  state,
  inLock,
  responsePayload,
  snapshotErrorLabel
) {
  const { participantId, todayUtc, nowIso, persistedSpreadsheetId } = prep;
  const { leagueCode } = state;
  safeCachePutJson_(
    getPrivateLeagueTouchedCacheKey_(leagueCode, todayUtc),
    true,
    PRIVATE_LEAGUE_CACHE_TTL_SECONDS
  );
  if (inLock.upsertedCount > 0) {
    touchPrivateLeaguesLastActiveForParticipant_(
      state.doc,
      persistedSpreadsheetId,
      participantId,
      todayUtc,
      nowIso
    );
    safeCacheRemoveKeys_([
      getDailyLeaderboardCacheKey_('daily', todayUtc),
      getDailyLeaderboardCacheKey_('weekly', todayUtc),
      getDailyLeaderboardCacheKey_('all_time', todayUtc),
    ]);
  }
  if (inLock.upsertedCount > 0 || inLock.syncedMemberNicknameCount > 0) {
    invalidatePrivateLeagueCachesForParticipant_(
      participantId,
      todayUtc,
      inLock.updatedParticipantCodes
    );
  }
  invalidatePrivateLeagueCache_(leagueCode, todayUtc);

  if (prep.hasEntriesField) responsePayload.upserted = inLock.upsertedCount;
  if (isValidLeaderboardPeriod_(prep.rawSnapshotPeriod)) {
    try {
      const formattedSnapshot = buildAndCachePrivateLeagueSnapshot_(
        leagueCode,
        prep.rawSnapshotPeriod,
        participantId,
        todayUtc,
        {
          leagueRows: state.postWriteLeagueRows,
          leagueHeaders: state.postWriteLeagueHeaders,
          memberRows: state.postWriteMemberRows,
          memberHeaders: state.postWriteMemberHeaders,
          lbRows: inLock.postWriteLbRows,
          lbHeaders: inLock.postWriteLbHeaders,
          sheetTz: inLock.postWriteSheetTz,
          doc: state.doc,
        }
      );
      if (formattedSnapshot) responsePayload.snapshot = formattedSnapshot;
    } catch (err) {
      console.error(snapshotErrorLabel, err);
    }
  }

  return jsonResponse_(responsePayload);
}

function handleCreatePrivateLeague_(payload) {
  const prep = preparePrivateLeagueMutationRequest_(payload, 'create_private_league', true, (p) => {
    const leagueName = sanitizePrivateLeagueName_(
      p.leagueName !== undefined ? p.leagueName : p.name
    );
    if (!leagueName || leagueName.length < 2) {
      return {
        ok: false,
        response: jsonResponse_({
          status: 'error',
          code: 'invalid_league_name',
          message: 'League name must be 2 to 24 characters',
        }),
      };
    }
    return { ok: true, leagueName };
  });
  if (!prep.ok) return prep.response;

  const { participantId, nickname, nowIso, persistedSpreadsheetId } = prep;
  const { leagueName } = prep.target;
  let doc = prep.doc;

  const lockHandle = acquireSheetWriteLock_(OPEN_CHALLENGE_LOCK_TIMEOUT_MS);
  if (!lockHandle.acquired) return lockTimeoutResponse_();

  let leagueCode = '';
  let inLockResult;
  let postWriteLeagueRows;
  let postWriteMemberRows;
  let postWriteLeagueHeaders;
  let postWriteMemberHeaders;
  try {
    let leaguesSheet = null;
    let membersSheet = null;
    let { leagueRows, memberRows, leagueHeaders, memberHeaders } = readPrivateLeagueTablesViaV4_(
      doc,
      persistedSpreadsheetId
    );

    if (leagueRows === null || memberRows === null) {
      doc = doc || getActiveSpreadsheetAndPersistId_();
      leaguesSheet = ensurePrivateLeaguesSheet_(doc);
      leagueHeaders = ensurePrivateLeaguesHeaders_(leaguesSheet);
      membersSheet = ensurePrivateLeagueMembersSheet_(doc);
      memberHeaders = ensurePrivateLeagueMembersHeaders_(membersSheet);
      leagueRows =
        leaguesSheet.getLastRow() >= 2
          ? leaguesSheet
              .getRange(2, 1, leaguesSheet.getLastRow() - 1, leagueHeaders.length)
              .getValues()
          : [];
      memberRows =
        membersSheet.getLastRow() >= 2
          ? membersSheet
              .getRange(2, 1, membersSheet.getLastRow() - 1, memberHeaders.length)
              .getValues()
          : [];
    }

    const lCols = getPrivateLeaguesColIndices_(leagueHeaders);
    const mCols = getPrivateLeagueMembersColIndices_(memberHeaders);

    const existingCodes = new Set();
    for (let i = 0; i < leagueRows.length; i++) {
      const c = normalizePrivateLeagueCode_(
        unquoteSheetCell_(leagueRows[i] && leagueRows[i][lCols.leagueCodeIdx])
      );
      if (c) existingCodes.add(c);
    }

    let participantActiveLeagues = 0;
    const participantCodes = [];
    for (let i = 0; i < memberRows.length; i++) {
      const row = memberRows[i];
      if (!Array.isArray(row) || row.length === 0) continue;
      const pid = String(unquoteSheetCell_(row[mCols.participantIdIdx]) || '').trim();
      const status = String(unquoteSheetCell_(row[mCols.statusIdx]) || '')
        .trim()
        .toLowerCase();
      if (pid === participantId && status === 'active') {
        const mCode = normalizePrivateLeagueCode_(unquoteSheetCell_(row[mCols.leagueCodeIdx]));
        if (mCode && existingCodes.has(mCode)) {
          participantActiveLeagues += 1;
          if (participantCodes.indexOf(mCode) === -1) {
            participantCodes.push(mCode);
          }
        }
      }
    }

    if (participantActiveLeagues >= PRIVATE_LEAGUE_MAX_PER_PARTICIPANT) {
      return jsonResponse_({
        status: 'error',
        code: 'max_leagues_reached',
        message: 'You can belong to at most ' + PRIVATE_LEAGUE_MAX_PER_PARTICIPANT + ' leagues',
      });
    }

    for (let attempt = 0; attempt < PRIVATE_LEAGUE_CODE_MAX_RETRIES; attempt++) {
      const candidate = generatePrivateLeagueCode_();
      if (!existingCodes.has(candidate)) {
        leagueCode = candidate;
        break;
      }
    }
    if (!leagueCode) {
      return jsonResponse_({ status: 'error', message: 'Could not allocate league code, retry' });
    }

    const leagueRow = sanitizeRow(
      buildRowFromHeaderMap_(leagueHeaders, lCols.headerMap, {
        'league code': leagueCode,
        'league name': leagueName,
        'created by': participantId,
        'created at': nowIso,
        'last active at': nowIso,
      })
    );
    const memberRow = sanitizeRow(
      buildRowFromHeaderMap_(memberHeaders, mCols.headerMap, {
        'league code': leagueCode,
        'participant id': participantId,
        'player name': nickname,
        'joined at': nowIso,
        status: 'active',
      })
    );

    const activeSpreadsheetId = persistedSpreadsheetId || getPersistedSpreadsheetId_();
    let wroteLeagueV4 = false;
    let wroteMemberV4 = false;
    if (
      !doc &&
      activeSpreadsheetId &&
      hasSheetsValuesMethod_('append') &&
      safeCacheGetJson_(SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES) &&
      safeCacheGetJson_(SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS)
    ) {
      wroteLeagueV4 = appendPrivateLeagueRowViaV4_(
        activeSpreadsheetId,
        PRIVATE_LEAGUES_SHEET_NAME,
        leagueRow,
        'create_private_league',
        [SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES, SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUES]
      );
      if (wroteLeagueV4) {
        wroteMemberV4 = appendPrivateLeagueRowViaV4_(
          activeSpreadsheetId,
          PRIVATE_LEAGUE_MEMBERS_SHEET_NAME,
          memberRow,
          'create_private_league',
          [
            SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
            SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
          ]
        );
      }
    }

    if (!wroteLeagueV4 || !wroteMemberV4) {
      doc = doc || getActiveSpreadsheetAndPersistId_();
      if (!wroteLeagueV4) {
        leaguesSheet = leaguesSheet || ensurePrivateLeaguesSheet_(doc);
        const nextLeagueRow = Math.max(2, leaguesSheet.getLastRow() + 1);
        leaguesSheet.getRange(nextLeagueRow, 1, 1, leagueHeaders.length).setValues([leagueRow]);
      }
      if (!wroteMemberV4) {
        membersSheet = membersSheet || ensurePrivateLeagueMembersSheet_(doc);
        const nextMemberRow = Math.max(2, membersSheet.getLastRow() + 1);
        membersSheet.getRange(nextMemberRow, 1, 1, memberHeaders.length).setValues([memberRow]);
      }
    }

    postWriteLeagueRows = leagueRows.concat([leagueRow]);
    postWriteMemberRows = memberRows.concat([memberRow]);
    postWriteLeagueHeaders = leagueHeaders;
    postWriteMemberHeaders = memberHeaders;
    participantCodes.push(leagueCode);

    inLockResult = finalizePrivateLeagueMutationInLock_(prep, {
      doc,
      postWriteMemberRows,
      memberHeaders,
      membersSheet,
      participantCodes,
    });
    doc = inLockResult.doc;
  } finally {
    releaseSheetWriteLock_(lockHandle, 'Create Private League');
  }

  return finalizePrivateLeagueMutationPostLock_(
    prep,
    {
      doc,
      leagueCode,
      postWriteLeagueRows,
      postWriteLeagueHeaders,
      postWriteMemberRows,
      postWriteMemberHeaders,
    },
    inLockResult,
    {
      status: 'success',
      nickname,
      league: { code: leagueCode, name: leagueName, memberCount: 1, createdAt: nowIso },
    },
    'Private league create snapshot build failed:'
  );
}

function handleJoinPrivateLeague_(payload) {
  const prep = preparePrivateLeagueMutationRequest_(payload, 'join_private_league', false, (p) => {
    const leagueCode = normalizePrivateLeagueCode_(
      p.leagueCode !== undefined ? p.leagueCode : p.code
    );
    if (!leagueCode) {
      return {
        ok: false,
        response: jsonResponse_({
          status: 'error',
          code: 'invalid_league_code',
          message: 'Invalid league code (must be 6 alphanumeric characters)',
        }),
      };
    }
    return { ok: true, leagueCode };
  });
  if (!prep.ok) return prep.response;

  const { participantId, nickname, nowIso, persistedSpreadsheetId } = prep;
  const { leagueCode } = prep.target;
  let doc = prep.doc;

  const lockHandle = acquireSheetWriteLock_(OPEN_CHALLENGE_LOCK_TIMEOUT_MS);
  if (!lockHandle.acquired) return lockTimeoutResponse_();

  let leagueName = '';
  let alreadyMember = false;
  let memberCount;
  let inLockResult;
  let postWriteLeagueRows;
  let postWriteMemberRows;
  let postWriteLeagueHeaders;
  let postWriteMemberHeaders;

  try {
    let leaguesSheet = null;
    let membersSheet = null;
    let { leagueRows, memberRows, leagueHeaders, memberHeaders } = readPrivateLeagueTablesViaV4_(
      doc,
      persistedSpreadsheetId
    );

    if (leagueRows === null || memberRows === null) {
      doc = doc || getActiveSpreadsheetAndPersistId_();
      leaguesSheet = doc.getSheetByName(PRIVATE_LEAGUES_SHEET_NAME);
      if (!leaguesSheet || leaguesSheet.getLastRow() < 2) {
        return jsonResponse_({
          status: 'error',
          code: 'league_not_found',
          message: 'League not found',
        });
      }
      leagueHeaders = ensurePrivateLeaguesHeaders_(leaguesSheet);
      leagueRows = leaguesSheet
        .getRange(2, 1, leaguesSheet.getLastRow() - 1, leagueHeaders.length)
        .getValues();
    }

    const lCols = getPrivateLeaguesColIndices_(leagueHeaders);
    const lastActiveColLetter = colIndexToLetter_(lCols.lastActiveAtIdx);

    const existingCodes = new Set();
    let leagueRowIndex = -1;
    for (let i = 0; i < leagueRows.length; i++) {
      const c = normalizePrivateLeagueCode_(
        unquoteSheetCell_(leagueRows[i] && leagueRows[i][lCols.leagueCodeIdx])
      );
      if (!c) continue;
      existingCodes.add(c);
      if (leagueRowIndex === -1 && c === leagueCode) {
        leagueRowIndex = i;
        leagueName =
          sanitizePrivateLeagueName_(unquoteSheetCell_(leagueRows[i][lCols.leagueNameIdx])) ||
          leagueCode;
      }
    }
    if (leagueRowIndex === -1) {
      return jsonResponse_({
        status: 'error',
        code: 'league_not_found',
        message: 'League not found',
      });
    }

    if (memberRows === null) {
      membersSheet = ensurePrivateLeagueMembersSheet_(doc);
      memberHeaders = ensurePrivateLeagueMembersHeaders_(membersSheet);
      memberRows =
        membersSheet.getLastRow() >= 2
          ? membersSheet
              .getRange(2, 1, membersSheet.getLastRow() - 1, memberHeaders.length)
              .getValues()
          : [];
    }

    const mCols = getPrivateLeagueMembersColIndices_(memberHeaders);
    const memberEndCol = colIndexToLetter_(memberHeaders.length - 1);

    let activeInLeague = 0;
    let participantActiveLeagues = 0;
    let existingRowIndex = -1;
    let existingStatus = '';
    const participantCodes = [];

    for (let i = 0; i < memberRows.length; i++) {
      const row = memberRows[i];
      if (!Array.isArray(row) || row.length === 0) continue;
      const rCode = normalizePrivateLeagueCode_(unquoteSheetCell_(row[mCols.leagueCodeIdx]));
      const rPid = String(unquoteSheetCell_(row[mCols.participantIdIdx]) || '').trim();
      const rStatus = String(unquoteSheetCell_(row[mCols.statusIdx]) || '')
        .trim()
        .toLowerCase();
      if (rCode === leagueCode && rStatus === 'active') {
        activeInLeague += 1;
      }
      if (rPid === participantId && rStatus === 'active' && rCode && existingCodes.has(rCode)) {
        participantActiveLeagues += 1;
        if (participantCodes.indexOf(rCode) === -1) {
          participantCodes.push(rCode);
        }
      }
      if (rCode === leagueCode && rPid === participantId) {
        existingRowIndex = i;
        existingStatus = rStatus;
      }
    }

    const sanitizedNowIso = sanitizeCellValue(nowIso);
    const activeSpreadsheetId = persistedSpreadsheetId || getPersistedSpreadsheetId_();
    let wroteV4 = false;

    if (existingRowIndex !== -1 && existingStatus === 'active') {
      alreadyMember = true;
      memberCount = activeInLeague;
      const prevNick = String(
        unquoteSheetCell_(memberRows[existingRowIndex][mCols.playerNameIdx]) || ''
      ).trim();
      const nickChanged = prevNick !== nickname;
      const nickAndJoinedContiguous = mCols.joinedAtIdx === mCols.playerNameIdx + 1;

      if (
        !doc &&
        activeSpreadsheetId &&
        hasSheetsValuesMethod_('batchUpdate') &&
        safeCacheGetJson_(SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES) &&
        safeCacheGetJson_(SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS)
      ) {
        try {
          const batchData = [];
          if (nickChanged) {
            const mRowNum = existingRowIndex + 2;
            if (nickAndJoinedContiguous) {
              batchData.push({
                range:
                  "'" +
                  PRIVATE_LEAGUE_MEMBERS_SHEET_NAME +
                  "'!" +
                  colIndexToLetter_(mCols.playerNameIdx) +
                  mRowNum +
                  ':' +
                  colIndexToLetter_(mCols.joinedAtIdx) +
                  mRowNum,
                values: [[sanitizeCellValue(nickname), sanitizedNowIso]],
              });
            } else {
              batchData.push({
                range:
                  "'" +
                  PRIVATE_LEAGUE_MEMBERS_SHEET_NAME +
                  "'!" +
                  colIndexToLetter_(mCols.playerNameIdx) +
                  mRowNum,
                values: [[sanitizeCellValue(nickname)]],
              });
              batchData.push({
                range:
                  "'" +
                  PRIVATE_LEAGUE_MEMBERS_SHEET_NAME +
                  "'!" +
                  colIndexToLetter_(mCols.joinedAtIdx) +
                  mRowNum,
                values: [[sanitizedNowIso]],
              });
            }
          }
          batchData.push({
            range:
              "'" + PRIVATE_LEAGUES_SHEET_NAME + "'!" + lastActiveColLetter + (leagueRowIndex + 2),
            values: [[sanitizedNowIso]],
          });
          Sheets.Spreadsheets.Values.batchUpdate(
            {
              valueInputOption: 'RAW',
              data: batchData,
            },
            activeSpreadsheetId
          );
          wroteV4 = true;
        } catch (v4JoinErr) {
          console.warn(
            'Sheets v4 batchUpdate failed on join_private_league; falling back to SpreadsheetApp:',
            v4JoinErr
          );
          safeCacheRemoveKeys_([
            SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES,
            SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
            SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUES,
            SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
          ]);
        }
      }

      if (!wroteV4) {
        doc = doc || getActiveSpreadsheetAndPersistId_();
        leaguesSheet = leaguesSheet || ensurePrivateLeaguesSheet_(doc);
        membersSheet = membersSheet || ensurePrivateLeagueMembersSheet_(doc);
        if (nickChanged) {
          if (nickAndJoinedContiguous) {
            membersSheet
              .getRange(existingRowIndex + 2, mCols.playerNameIdx + 1, 1, 2)
              .setValues([[sanitizeCellValue(nickname), sanitizedNowIso]]);
          } else {
            membersSheet
              .getRange(existingRowIndex + 2, mCols.playerNameIdx + 1, 1, 1)
              .setValues([[sanitizeCellValue(nickname)]]);
            membersSheet
              .getRange(existingRowIndex + 2, mCols.joinedAtIdx + 1, 1, 1)
              .setValues([[sanitizedNowIso]]);
          }
        }
        leaguesSheet
          .getRange(leagueRowIndex + 2, lCols.lastActiveAtIdx + 1, 1, 1)
          .setValues([[sanitizedNowIso]]);
      }

      postWriteMemberRows = memberRows.slice();
      if (nickChanged) {
        const updatedMemberRow = Array.isArray(postWriteMemberRows[existingRowIndex])
          ? postWriteMemberRows[existingRowIndex].slice()
          : [];
        while (updatedMemberRow.length < memberHeaders.length) {
          updatedMemberRow.push('');
        }
        updatedMemberRow[mCols.playerNameIdx] = sanitizeCellValue(nickname);
        updatedMemberRow[mCols.joinedAtIdx] = sanitizedNowIso;
        postWriteMemberRows[existingRowIndex] = updatedMemberRow;
      }
    } else {
      if (activeInLeague >= PRIVATE_LEAGUE_MAX_MEMBERS) {
        return jsonResponse_({
          status: 'error',
          code: 'league_full',
          message: 'This league has reached the ' + PRIVATE_LEAGUE_MAX_MEMBERS + '-member limit',
        });
      }
      if (participantActiveLeagues >= PRIVATE_LEAGUE_MAX_PER_PARTICIPANT) {
        return jsonResponse_({
          status: 'error',
          code: 'max_leagues_reached',
          message: 'You can belong to at most ' + PRIVATE_LEAGUE_MAX_PER_PARTICIPANT + ' leagues',
        });
      }

      const memberRow = sanitizeRow(
        buildRowFromHeaderMap_(
          memberHeaders,
          mCols.headerMap,
          {
            'league code': leagueCode,
            'participant id': participantId,
            'player name': nickname,
            'joined at': nowIso,
            status: 'active',
          },
          existingRowIndex !== -1 ? memberRows[existingRowIndex] : null
        )
      );
      let wroteMemberV4 = false;
      let wroteLeagueActivityV4 = false;
      if (
        !doc &&
        activeSpreadsheetId &&
        safeCacheGetJson_(SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES) &&
        safeCacheGetJson_(SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS)
      ) {
        if (existingRowIndex !== -1) {
          if (hasSheetsValuesMethod_('batchUpdate')) {
            try {
              const targetMemberRow = existingRowIndex + 2;
              Sheets.Spreadsheets.Values.batchUpdate(
                {
                  valueInputOption: 'RAW',
                  data: [
                    {
                      range:
                        "'" +
                        PRIVATE_LEAGUE_MEMBERS_SHEET_NAME +
                        "'!A" +
                        targetMemberRow +
                        ':' +
                        memberEndCol +
                        targetMemberRow,
                      values: [memberRow],
                    },
                    {
                      range:
                        "'" +
                        PRIVATE_LEAGUES_SHEET_NAME +
                        "'!" +
                        lastActiveColLetter +
                        (leagueRowIndex + 2),
                      values: [[sanitizedNowIso]],
                    },
                  ],
                },
                activeSpreadsheetId
              );
              wroteMemberV4 = true;
              wroteLeagueActivityV4 = true;
            } catch (v4JoinErr) {
              console.warn(
                'Sheets v4 batchUpdate failed on join_private_league; falling back to SpreadsheetApp:',
                v4JoinErr
              );
              safeCacheRemoveKeys_([
                SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES,
                SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
                SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUES,
                SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
              ]);
            }
          }
        } else if (hasSheetsValuesMethod_('append')) {
          wroteMemberV4 = appendPrivateLeagueRowViaV4_(
            activeSpreadsheetId,
            PRIVATE_LEAGUE_MEMBERS_SHEET_NAME,
            memberRow,
            'join_private_league',
            [
              SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
              SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
            ]
          );

          if (wroteMemberV4 && hasSheetsValuesMethod_('batchUpdate')) {
            try {
              Sheets.Spreadsheets.Values.batchUpdate(
                {
                  valueInputOption: 'RAW',
                  data: [
                    {
                      range:
                        "'" +
                        PRIVATE_LEAGUES_SHEET_NAME +
                        "'!" +
                        lastActiveColLetter +
                        (leagueRowIndex + 2),
                      values: [[sanitizedNowIso]],
                    },
                  ],
                },
                activeSpreadsheetId
              );
              wroteLeagueActivityV4 = true;
            } catch (v4LeagueUpdateErr) {
              console.warn(
                'Sheets v4 batchUpdate failed for ' +
                  PRIVATE_LEAGUES_SHEET_NAME +
                  ' on join_private_league; falling back to SpreadsheetApp:',
                v4LeagueUpdateErr
              );
              safeCacheRemoveKeys_([
                SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES,
                SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUES,
              ]);
            }
          }
        }
      }

      if (!wroteMemberV4 || !wroteLeagueActivityV4) {
        doc = doc || getActiveSpreadsheetAndPersistId_();
        if (!wroteMemberV4) {
          membersSheet = membersSheet || ensurePrivateLeagueMembersSheet_(doc);
          if (existingRowIndex !== -1) {
            membersSheet
              .getRange(existingRowIndex + 2, 1, 1, memberHeaders.length)
              .setValues([memberRow]);
          } else {
            const nextRow = Math.max(2, membersSheet.getLastRow() + 1);
            membersSheet.getRange(nextRow, 1, 1, memberHeaders.length).setValues([memberRow]);
          }
        }
        if (!wroteLeagueActivityV4) {
          leaguesSheet = leaguesSheet || ensurePrivateLeaguesSheet_(doc);
          leaguesSheet
            .getRange(leagueRowIndex + 2, lCols.lastActiveAtIdx + 1, 1, 1)
            .setValues([[sanitizedNowIso]]);
        }
      }
      if (existingRowIndex !== -1) {
        postWriteMemberRows = memberRows.slice();
        postWriteMemberRows[existingRowIndex] = memberRow;
      } else {
        postWriteMemberRows = memberRows.concat([memberRow]);
      }
      memberCount = activeInLeague + 1;
      if (participantCodes.indexOf(leagueCode) === -1) {
        participantCodes.push(leagueCode);
      }
    }

    postWriteLeagueRows = leagueRows.slice();
    const updatedLeagueRow = Array.isArray(postWriteLeagueRows[leagueRowIndex])
      ? postWriteLeagueRows[leagueRowIndex].slice()
      : [];
    while (updatedLeagueRow.length < leagueHeaders.length) {
      updatedLeagueRow.push('');
    }
    updatedLeagueRow[lCols.lastActiveAtIdx] = sanitizedNowIso;
    postWriteLeagueRows[leagueRowIndex] = updatedLeagueRow;
    postWriteLeagueHeaders = leagueHeaders;
    postWriteMemberHeaders = memberHeaders;

    inLockResult = finalizePrivateLeagueMutationInLock_(prep, {
      doc,
      postWriteMemberRows,
      memberHeaders,
      membersSheet,
      participantCodes,
    });
    doc = inLockResult.doc;
  } finally {
    releaseSheetWriteLock_(lockHandle, 'Join Private League');
  }

  return finalizePrivateLeagueMutationPostLock_(
    prep,
    {
      doc,
      leagueCode,
      postWriteLeagueRows,
      postWriteLeagueHeaders,
      postWriteMemberRows,
      postWriteMemberHeaders,
    },
    inLockResult,
    {
      status: 'success',
      alreadyMember,
      nickname,
      league: { code: leagueCode, name: leagueName, memberCount },
    },
    'Private league join snapshot build failed:'
  );
}

function handleLeavePrivateLeague_(payload) {
  const rawParticipantId = payload.participantId;
  if (!isValidDailyLeaderboardParticipantId_(rawParticipantId)) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_participant',
      message: 'Invalid participant ID',
    });
  }
  const participantId = String(rawParticipantId).trim();

  const leagueCode = normalizePrivateLeagueCode_(
    payload.leagueCode !== undefined ? payload.leagueCode : payload.code
  );
  if (!leagueCode) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_league_code',
      message: 'Invalid league code',
    });
  }

  const rl = checkOpenChallengeRateLimit_('leave_private_league', participantId);
  if (!rl.allowed) {
    return buildOpenChallengeRateLimitResponse_(rl);
  }

  const persistedSpreadsheetId = getPersistedSpreadsheetId_();
  const canUseV4Leave = Boolean(
    persistedSpreadsheetId &&
    hasSheetsValuesMethod_('batchGet') &&
    hasSheetsValuesMethod_('batchUpdate') &&
    safeCacheGetJson_(SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS)
  );
  let doc = canUseV4Leave ? null : getActiveSpreadsheetAndPersistId_();

  const lockHandle = acquireSheetWriteLock_(OPEN_CHALLENGE_LOCK_TIMEOUT_MS);
  if (!lockHandle.acquired) {
    return jsonResponse_({
      status: 'error',
      code: 'lock_timeout',
      retryable: true,
      message: 'Server busy, please retry',
    });
  }

  let changed = false;
  let updatedParticipantCodes;
  let allActiveMembers;
  try {
    let membersSheet = null;
    let memberRows = null;
    let memberHeaders = null;

    if (!doc && persistedSpreadsheetId) {
      const cachedMemberHeaders = getCachedSheetHeadersForV4_(
        PRIVATE_LEAGUE_MEMBERS_SHEET_HEADER_CONFIG_,
        SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS
      );
      if (cachedMemberHeaders) {
        const memberEndCol = colIndexToLetter_(cachedMemberHeaders.length - 1);
        const v4Read = readPrivateLeagueRangesViaSheetsV4_(
          persistedSpreadsheetId,
          ["'" + PRIVATE_LEAGUE_MEMBERS_SHEET_NAME + "'!A2:" + memberEndCol],
          [SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS],
          [SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS]
        );
        if (v4Read.ok) {
          memberRows = v4Read.valueRanges[0];
          memberHeaders = cachedMemberHeaders;
        }
      }
    }

    if (memberRows === null) {
      doc = doc || getActiveSpreadsheetAndPersistId_();
      membersSheet = doc.getSheetByName(PRIVATE_LEAGUE_MEMBERS_SHEET_NAME);
      if (membersSheet && membersSheet.getLastRow() >= 2) {
        memberHeaders = ensurePrivateLeagueMembersHeaders_(membersSheet);
        memberRows = membersSheet
          .getRange(2, 1, membersSheet.getLastRow() - 1, memberHeaders.length)
          .getValues();
      } else {
        memberHeaders = PRIVATE_LEAGUE_MEMBERS_HEADERS;
        memberRows = [];
      }
    }

    const mCols = getPrivateLeagueMembersColIndices_(memberHeaders);
    const statusColLetter = colIndexToLetter_(mCols.statusIdx);

    let leaveRowIndex = -1;
    const remainingCodes = [];
    for (let i = 0; i < memberRows.length; i++) {
      const row = memberRows[i];
      if (!Array.isArray(row) || row.length === 0) continue;
      const rCode = normalizePrivateLeagueCode_(unquoteSheetCell_(row[mCols.leagueCodeIdx]));
      const rPid = String(unquoteSheetCell_(row[mCols.participantIdIdx]) || '').trim();
      const rStatus = String(unquoteSheetCell_(row[mCols.statusIdx]) || '')
        .trim()
        .toLowerCase();
      if (rCode === leagueCode && rPid === participantId && rStatus === 'active') {
        if (leaveRowIndex === -1) {
          leaveRowIndex = i;
          changed = true;
        }
      } else if (rPid === participantId && rStatus === 'active' && rCode) {
        if (remainingCodes.indexOf(rCode) === -1) {
          remainingCodes.push(rCode);
        }
      }
    }

    if (leaveRowIndex !== -1) {
      const activeSpreadsheetId = persistedSpreadsheetId || getPersistedSpreadsheetId_();
      let wroteV4 = false;
      if (
        !doc &&
        activeSpreadsheetId &&
        hasSheetsValuesMethod_('batchUpdate') &&
        safeCacheGetJson_(SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS)
      ) {
        try {
          Sheets.Spreadsheets.Values.batchUpdate(
            {
              valueInputOption: 'RAW',
              data: [
                {
                  range:
                    "'" +
                    PRIVATE_LEAGUE_MEMBERS_SHEET_NAME +
                    "'!" +
                    statusColLetter +
                    (leaveRowIndex + 2),
                  values: [['left']],
                },
              ],
            },
            activeSpreadsheetId
          );
          wroteV4 = true;
        } catch (v4LeaveErr) {
          console.warn(
            'Sheets v4 batchUpdate failed on leave_private_league; falling back to SpreadsheetApp:',
            v4LeaveErr
          );
          safeCacheRemoveKeys_([
            SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
            SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
          ]);
        }
      }

      if (!wroteV4) {
        doc = doc || getActiveSpreadsheetAndPersistId_();
        membersSheet = membersSheet || doc.getSheetByName(PRIVATE_LEAGUE_MEMBERS_SHEET_NAME);
        if (membersSheet) {
          membersSheet.getRange(leaveRowIndex + 2, mCols.statusIdx + 1, 1, 1).setValues([['left']]);
        }
      }
    }

    allActiveMembers = buildActivePrivateLeaguesByParticipant_(memberRows, memberHeaders);
    updatedParticipantCodes = remainingCodes;
    bumpPrivateLeagueActiveMembersGen_();
    updatePrivateLeagueParticipantMembershipCache_(
      participantId,
      updatedParticipantCodes,
      allActiveMembers
    );
  } finally {
    releaseSheetWriteLock_(lockHandle, 'Leave Private League');
  }

  invalidatePrivateLeagueCache_(leagueCode);

  return jsonResponse_({
    status: 'success',
    leagueCode: leagueCode,
    left: true,
    wasMember: changed,
  });
}

function buildPrivateLeagueLeaderboardSnapshot_(
  leagueCode,
  period,
  todayUtc,
  membershipOut,
  preloaded
) {
  let sheetTz = preloaded && preloaded.sheetTz ? preloaded.sheetTz : null;
  let leagueRows = null;
  let memberRows = null;
  let lbRows = null;
  let leagueHeaders = null;
  let memberHeaders = null;
  let lbHeaders = null;
  let leagueMeta = null;

  const isAllTime = period === 'all_time';
  const hasPreloadedLeagueAndMembers = Boolean(
    preloaded && Array.isArray(preloaded.leagueRows) && Array.isArray(preloaded.memberRows)
  );
  const hasPreloadedLb = Boolean(preloaded && Array.isArray(preloaded.lbRows));
  const hasPreloadedAllTime = Boolean(preloaded && Array.isArray(preloaded.allTimeRows));
  let allTimePreloaded = preloaded;
  let fallbackDoc = (preloaded && preloaded.doc) || null;

  if (hasPreloadedLeagueAndMembers) {
    leagueRows = preloaded.leagueRows;
    memberRows = preloaded.memberRows;
    leagueHeaders = Array.isArray(preloaded.leagueHeaders)
      ? preloaded.leagueHeaders
      : PRIVATE_LEAGUE_HEADERS;
    memberHeaders = Array.isArray(preloaded.memberHeaders)
      ? preloaded.memberHeaders
      : PRIVATE_LEAGUE_MEMBERS_HEADERS;

    if (hasPreloadedLb) {
      lbRows = preloaded.lbRows;
      lbHeaders = Array.isArray(preloaded.lbHeaders)
        ? preloaded.lbHeaders
        : DAILY_LEADERBOARD_HEADERS;
    } else {
      const persistedSpreadsheetId = getPersistedSpreadsheetId_();
      if (persistedSpreadsheetId) {
        if (isAllTime && !hasPreloadedAllTime) {
          const v4BatchLbRead =
            readDailyAndAllTimeLeaderboardRowsViaSheetsV4_(persistedSpreadsheetId);
          if (v4BatchLbRead.ok) {
            lbRows = v4BatchLbRead.rows;
            lbHeaders = v4BatchLbRead.headers;
            allTimePreloaded = {
              allTimeRows: v4BatchLbRead.allTimeRows,
              allTimeHeaders: v4BatchLbRead.allTimeHeaders,
            };
          }
        }
        if (lbRows === null) {
          const v4LbRead = readDailyLeaderboardRowsViaSheetsV4_(persistedSpreadsheetId);
          if (v4LbRead.ok) {
            lbRows = v4LbRead.rows;
            lbHeaders = v4LbRead.headers;
          }
        }
      }
      if (lbRows === null) {
        const doc = fallbackDoc || getActiveSpreadsheetAndPersistId_();
        fallbackDoc = doc;
        if (!sheetTz) {
          sheetTz = getSpreadsheetTimeZoneSafe_(doc);
        }
        const lbSheet = doc.getSheetByName(DAILY_LEADERBOARD_SHEET_NAME);
        if (lbSheet && lbSheet.getLastRow() >= 2) {
          lbHeaders = ensureDailyLeaderboardHeaders_(lbSheet);
          lbRows = lbSheet.getDataRange().getValues().slice(1);
        } else {
          lbHeaders = DAILY_LEADERBOARD_HEADERS;
          lbRows = [];
        }
      }
    }
  } else {
    const persistedSpreadsheetId = getPersistedSpreadsheetId_();
    if (persistedSpreadsheetId) {
      const wantBatchedAllTime = isAllTime && !hasPreloadedAllTime;
      const headerSpecs = [
        {
          config: PRIVATE_LEAGUES_SHEET_HEADER_CONFIG_,
          initCacheKey: SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES,
        },
        {
          config: PRIVATE_LEAGUE_MEMBERS_SHEET_HEADER_CONFIG_,
          initCacheKey: SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
        },
        {
          config: DAILY_LEADERBOARD_SHEET_HEADER_CONFIG_,
          initCacheKey: SHEET_INIT_CACHE_KEY_DAILY_LEADERBOARD,
        },
      ];
      if (wantBatchedAllTime) {
        headerSpecs.push({
          config: ALLTIME_LEADERBOARD_SHEET_HEADER_CONFIG_,
          initCacheKey: SHEET_INIT_CACHE_KEY_ALLTIME_LEADERBOARD,
        });
      }
      const cachedHeadersBatch = getCachedSheetHeadersBatchForV4_(headerSpecs);
      const cachedLeagueHeaders = cachedHeadersBatch[0];
      const cachedMemberHeaders = cachedHeadersBatch[1];
      const cachedLbHeaders = cachedHeadersBatch[2];
      const cachedAllTimeHeaders = wantBatchedAllTime ? cachedHeadersBatch[3] : null;
      if (cachedLeagueHeaders && cachedMemberHeaders && cachedLbHeaders) {
        const leagueEndCol = colIndexToLetter_(cachedLeagueHeaders.length - 1);
        const memberEndCol = colIndexToLetter_(cachedMemberHeaders.length - 1);
        const lbEndCol = colIndexToLetter_(cachedLbHeaders.length - 1);
        const ranges = [
          "'" + PRIVATE_LEAGUES_SHEET_NAME + "'!A2:" + leagueEndCol,
          "'" + PRIVATE_LEAGUE_MEMBERS_SHEET_NAME + "'!A2:" + memberEndCol,
          "'" + DAILY_LEADERBOARD_SHEET_NAME + "'!A2:" + lbEndCol,
        ];
        const initKeys = [
          SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES,
          SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
          SHEET_INIT_CACHE_KEY_DAILY_LEADERBOARD,
        ];
        const headerKeys = [
          SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUES,
          SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
          SHEET_HEADERS_CACHE_KEY_DAILY_LEADERBOARD,
        ];
        if (cachedAllTimeHeaders) {
          const allTimeEndCol = colIndexToLetter_(cachedAllTimeHeaders.length - 1);
          ranges.push("'" + ALLTIME_LEADERBOARD_SHEET_NAME + "'!A2:" + allTimeEndCol);
          initKeys.push(SHEET_INIT_CACHE_KEY_ALLTIME_LEADERBOARD);
          headerKeys.push(SHEET_HEADERS_CACHE_KEY_ALLTIME_LEADERBOARD);
        }
        const v4Read = readPrivateLeagueRangesViaSheetsV4_(
          persistedSpreadsheetId,
          ranges,
          initKeys,
          headerKeys,
          true
        );
        if (v4Read.ok) {
          leagueRows = v4Read.valueRanges[0];
          memberRows = v4Read.valueRanges[1];
          lbRows = v4Read.valueRanges[2];
          leagueHeaders = cachedLeagueHeaders;
          memberHeaders = cachedMemberHeaders;
          lbHeaders = cachedLbHeaders;
          if (cachedAllTimeHeaders) {
            allTimePreloaded = {
              allTimeRows: v4Read.valueRanges[3],
              allTimeHeaders: cachedAllTimeHeaders,
            };
          }
        }
      }
    }

    if (leagueRows === null) {
      const doc = getActiveSpreadsheetAndPersistId_();
      fallbackDoc = doc;
      sheetTz = getSpreadsheetTimeZoneSafe_(doc);
      const leaguesSheet = doc.getSheetByName(PRIVATE_LEAGUES_SHEET_NAME);
      if (!leaguesSheet || leaguesSheet.getLastRow() < 2) {
        return null;
      }
      leagueHeaders = ensurePrivateLeaguesHeaders_(leaguesSheet);
      leagueRows = leaguesSheet
        .getRange(2, 1, leaguesSheet.getLastRow() - 1, leagueHeaders.length)
        .getValues();

      const fallbackLCols = getPrivateLeaguesColIndices_(leagueHeaders);
      for (let i = 0; i < leagueRows.length; i++) {
        if (
          normalizePrivateLeagueCode_(
            unquoteSheetCell_(leagueRows[i] && leagueRows[i][fallbackLCols.leagueCodeIdx])
          ) === leagueCode
        ) {
          leagueMeta = {
            code: leagueCode,
            name:
              sanitizePrivateLeagueName_(
                unquoteSheetCell_(leagueRows[i][fallbackLCols.leagueNameIdx])
              ) || leagueCode,
          };
          break;
        }
      }
      if (!leagueMeta) {
        return null;
      }

      const membersSheet = doc.getSheetByName(PRIVATE_LEAGUE_MEMBERS_SHEET_NAME);
      if (membersSheet && membersSheet.getLastRow() >= 2) {
        memberHeaders = ensurePrivateLeagueMembersHeaders_(membersSheet);
        memberRows = membersSheet
          .getRange(2, 1, membersSheet.getLastRow() - 1, memberHeaders.length)
          .getValues();
      } else {
        memberHeaders = PRIVATE_LEAGUE_MEMBERS_HEADERS;
        memberRows = [];
      }

      const lbSheet = doc.getSheetByName(DAILY_LEADERBOARD_SHEET_NAME);
      if (lbSheet && lbSheet.getLastRow() >= 2) {
        lbHeaders = ensureDailyLeaderboardHeaders_(lbSheet);
        lbRows = lbSheet.getDataRange().getValues().slice(1);
      } else {
        lbHeaders = DAILY_LEADERBOARD_HEADERS;
        lbRows = [];
      }
    }
  }

  const lCols = getPrivateLeaguesColIndices_(leagueHeaders);
  const mCols = getPrivateLeagueMembersColIndices_(memberHeaders);
  const lbCols = getDailyLeaderboardColIndices_(lbHeaders);

  if (!leagueMeta) {
    for (let i = 0; i < leagueRows.length; i++) {
      if (
        normalizePrivateLeagueCode_(
          unquoteSheetCell_(leagueRows[i] && leagueRows[i][lCols.leagueCodeIdx])
        ) === leagueCode
      ) {
        leagueMeta = {
          code: leagueCode,
          name:
            sanitizePrivateLeagueName_(unquoteSheetCell_(leagueRows[i][lCols.leagueNameIdx])) ||
            leagueCode,
        };
        break;
      }
    }
  }
  if (!leagueMeta) {
    return null;
  }

  const membersByPid = new Map();
  const allActiveMembers = {};
  for (let i = 0; i < memberRows.length; i++) {
    const row = memberRows[i];
    if (!Array.isArray(row) || row.length === 0) continue;
    const rCode = normalizePrivateLeagueCode_(unquoteSheetCell_(row[mCols.leagueCodeIdx]));
    const rStatus = String(unquoteSheetCell_(row[mCols.statusIdx]) || '')
      .trim()
      .toLowerCase();
    if (rStatus !== 'active') continue;
    const pid = String(unquoteSheetCell_(row[mCols.participantIdIdx]) || '').trim();
    if (!pid) continue;
    if (rCode) {
      if (!allActiveMembers[pid]) {
        allActiveMembers[pid] = [rCode];
      } else if (allActiveMembers[pid].indexOf(rCode) === -1) {
        allActiveMembers[pid].push(rCode);
      }
    }
    if (rCode !== leagueCode) continue;
    const memberNick =
      sanitizeOpenChallengeName_(unquoteSheetCell_(row[mCols.playerNameIdx])) || 'Player';
    const joinedMs = parseSheetTimestampMs_(row[mCols.joinedAtIdx]);
    membersByPid.set(pid, {
      participantId: pid,
      nickname: memberNick,
      latestTs: Number.isFinite(joinedMs) ? joinedMs : 0,
      fromMember: Number.isFinite(joinedMs),
      games: new Map(),
    });
  }

  if (membershipOut && typeof membershipOut === 'object') {
    membershipOut.allActiveMembers = allActiveMembers;
  }

  const watermarkDate = isAllTime ? readAllTimeLeaderboardRollupWatermark_() : '';
  const windowDates = getLeaderboardWindowDatesForPeriod_(period, todayUtc);

  if (isAllTime && membersByPid.size > 0) {
    const allTimeData = loadAllTimeLeaderboardRows_(allTimePreloaded, fallbackDoc);
    const atCols = getAllTimeLeaderboardColIndices_(allTimeData.headers);
    for (let i = 0; i < allTimeData.rows.length; i++) {
      const row = allTimeData.rows[i];
      if (!Array.isArray(row)) continue;
      const pid = String(unquoteSheetCell_(row[atCols.participantIdIdx]) || '').trim();
      if (!pid || !membersByPid.has(pid)) continue;
      const rec = membersByPid.get(pid);
      const basePoints = Math.max(0, Math.round(Number(row[atCols.totalPointsIdx]) || 0));
      const baseGames = Math.max(0, Math.round(Number(row[atCols.gamesCompletedIdx]) || 0));
      const tsMs = parseSheetTimestampMs_(row[atCols.updatedAtIdx]);
      const safeTs = Number.isFinite(tsMs) ? tsMs : 0;
      rec.basePoints = (rec.basePoints || 0) + basePoints;
      rec.baseGames = (rec.baseGames || 0) + baseGames;
      if (safeTs > (rec.baseLastUpdatedMs || 0)) {
        rec.baseLastUpdatedMs = safeTs;
      }
      const nickname = sanitizeOpenChallengeName_(unquoteSheetCell_(row[atCols.playerNameIdx]));
      const isNewer = rec.fromMember ? safeTs > rec.latestTs : safeTs >= rec.latestTs;
      if (nickname && isNewer) {
        rec.latestTs = safeTs;
        rec.nickname = nickname;
        rec.fromMember = false;
      }
    }
  }

  if (lbRows.length > 0 && membersByPid.size > 0) {
    for (let i = 0; i < lbRows.length; i++) {
      const row = lbRows[i];
      if (!Array.isArray(row)) continue;
      const pid = String(unquoteSheetCell_(row[lbCols.participantIdIdx]) || '').trim();
      if (!pid || !membersByPid.has(pid)) continue;
      const rec = membersByPid.get(pid);
      const nickname = sanitizeOpenChallengeName_(unquoteSheetCell_(row[lbCols.playerNameIdx]));
      const tsMs = parseSheetTimestampMs_(row[lbCols.updatedAtIdx]);
      const safeTs = Number.isFinite(tsMs) ? tsMs : 0;
      const isNewer = rec.fromMember ? safeTs > rec.latestTs : safeTs >= rec.latestTs;
      if (nickname && isNewer) {
        rec.latestTs = safeTs;
        rec.nickname = nickname;
        rec.fromMember = false;
      }

      const rowDate = normalizeSheetDateString_(row[lbCols.utcDateIdx], sheetTz);
      if (!rowDate) continue;
      if (isAllTime) {
        if (watermarkDate && rowDate <= watermarkDate) continue;
      } else if (!windowDates.has(rowDate)) {
        continue;
      }
      const gameId = String(unquoteSheetCell_(row[lbCols.gameIdIdx]) || '')
        .trim()
        .toLowerCase();
      if (!getOpenChallengeGameRules_(gameId)) continue;
      recordBestLeaderboardGameScore_(
        rec.games,
        rowDate,
        gameId,
        row[lbCols.normalizedPointsIdx],
        safeTs
      );
    }
  }

  const snapshot = buildRankedLeaderboardSnapshot_(membersByPid, period, todayUtc, leagueMeta);
  const memberGames = {};
  if (!isAllTime) {
    membersByPid.forEach((rec, pid) => {
      const gamesObj = {};
      rec.games.forEach((val, key) => {
        gamesObj[key] = val.pts;
      });
      memberGames[pid] = {
        nickname: rec.nickname,
        games: gamesObj,
      };
    });
  }
  snapshot.memberGames = memberGames;
  return snapshot;
}

function computePrivateLeagueHeadToHead_(snapshot, participantId) {
  const safePid = String(participantId || '').trim();
  const memberGames =
    snapshot && snapshot.memberGames && typeof snapshot.memberGames === 'object'
      ? snapshot.memberGames
      : null;
  if (!safePid || !memberGames || !memberGames[safePid]) {
    return [];
  }
  const myGames = memberGames[safePid].games || {};
  const myKeys = Object.keys(myGames);
  if (myKeys.length === 0) {
    return [];
  }

  const rivals = [];
  const pids = Object.keys(memberGames);
  for (let i = 0; i < pids.length; i++) {
    const rivalPid = pids[i];
    if (rivalPid === safePid) continue;
    const rivalRec = memberGames[rivalPid];
    if (!rivalRec || !rivalRec.games) continue;
    const rivalGames = rivalRec.games;

    let wins = 0;
    let draws = 0;
    let losses = 0;
    let netPoints = 0;
    const sharedList = [];

    for (let j = 0; j < myKeys.length; j++) {
      const key = myKeys[j];
      if (!Object.prototype.hasOwnProperty.call(rivalGames, key)) continue;
      const myPts = Number(myGames[key]) || 0;
      const rivalPts = Number(rivalGames[key]) || 0;
      let outcome = 'draw';
      if (myPts > rivalPts) {
        wins++;
        outcome = 'win';
      } else if (myPts < rivalPts) {
        losses++;
        outcome = 'loss';
      } else {
        draws++;
      }
      netPoints += myPts - rivalPts;
      const sepIdx = key.indexOf('|');
      const utcDate = sepIdx > 0 ? key.slice(0, sepIdx) : '';
      const gameId = sepIdx > 0 ? key.slice(sepIdx + 1) : key;
      sharedList.push({
        utcDate: utcDate,
        gameId: gameId,
        myPoints: myPts,
        rivalPoints: rivalPts,
        outcome: outcome,
      });
    }

    if (sharedList.length === 0) continue;
    sharedList.sort((a, b) => {
      if (a.utcDate !== b.utcDate) return b.utcDate.localeCompare(a.utcDate);
      return a.gameId.localeCompare(b.gameId);
    });

    rivals.push({
      nickname: rivalRec.nickname || 'Player',
      wins: wins,
      draws: draws,
      losses: losses,
      sharedGames: sharedList.length,
      netPoints: netPoints,
      games: sharedList,
    });
  }

  rivals.sort((a, b) => {
    if (b.sharedGames !== a.sharedGames) return b.sharedGames - a.sharedGames;
    if (b.netPoints !== a.netPoints) return b.netPoints - a.netPoints;
    if (b.wins !== a.wins) return b.wins - a.wins;
    return String(a.nickname).localeCompare(String(b.nickname));
  });
  return rivals;
}

function formatPrivateLeagueLeaderboardResponse_(snapshot, participantId, fromCache) {
  const projected = projectLeaderboardEntries_(snapshot.ranked, participantId);
  const headToHead = computePrivateLeagueHeadToHead_(snapshot, participantId);

  return {
    status: 'success',
    period: snapshot.period,
    utcDate: snapshot.utcDate,
    maxPoints: snapshot.maxPoints,
    maxGames: snapshot.maxGames,
    totalPlayers: snapshot.totalPlayers,
    updatedAt: snapshot.updatedAt,
    cached: fromCache,
    league: {
      code: snapshot.league.code,
      name: snapshot.league.name,
      memberCount: snapshot.league.memberCount,
    },
    entries: projected.entries,
    me: projected.me,
    headToHead: headToHead,
  };
}

function buildAndCachePrivateLeagueSnapshot_(
  leagueCode,
  period,
  participantId,
  todayUtc,
  preloaded
) {
  const hasPreloadedMembers = Boolean(preloaded && Array.isArray(preloaded.memberRows));
  const activeMembersGenBefore = hasPreloadedMembers ? null : getPrivateLeagueActiveMembersGen_();
  const membershipOut = hasPreloadedMembers ? null : {};
  const snapshot = buildPrivateLeagueLeaderboardSnapshot_(
    leagueCode,
    period,
    todayUtc,
    membershipOut,
    preloaded
  );
  if (!snapshot) return null;
  const cacheKey = getPrivateLeagueCacheKey_(leagueCode, period, todayUtc);
  safeCachePutJson_(cacheKey, snapshot, PRIVATE_LEAGUE_CACHE_TTL_SECONDS);
  if (!hasPreloadedMembers && getPrivateLeagueActiveMembersGen_() === activeMembersGenBefore) {
    const memberIds = snapshot.ranked.map((r) => r.participantId);
    cachePrivateLeagueParticipantMemberships_(memberIds, membershipOut.allActiveMembers);
  }
  return formatPrivateLeagueLeaderboardResponse_(snapshot, participantId, false);
}

function handleGetPrivateLeagueLeaderboard_(leagueCode, period, participantId, todayUtc) {
  const cacheKey = getPrivateLeagueCacheKey_(leagueCode, period, todayUtc);
  let snapshot = safeCacheGetJson_(cacheKey);
  let fromCache = true;
  if (!snapshot || !Array.isArray(snapshot.ranked) || !snapshot.league) {
    const negativeCacheKey = PRIVATE_LEAGUE_NEGATIVE_CACHE_PREFIX + leagueCode;
    const negativeCached = safeCacheGetJson_(negativeCacheKey);
    if (negativeCached && negativeCached.notFound === true) {
      return jsonResponse_({
        status: 'error',
        code: 'league_not_found',
        message: 'League not found',
      });
    }
    const rl = checkOpenChallengeRateLimit_('get_daily_leaderboard', participantId);
    if (!rl.allowed) {
      return buildOpenChallengeRateLimitResponse_(rl);
    }
    fromCache = false;
    const activeMembersGenBefore = getPrivateLeagueActiveMembersGen_();
    const membershipOut = {};
    snapshot = buildPrivateLeagueLeaderboardSnapshot_(leagueCode, period, todayUtc, membershipOut);
    if (!snapshot) {
      safeCachePutJson_(
        negativeCacheKey,
        { notFound: true },
        PRIVATE_LEAGUE_NEGATIVE_CACHE_TTL_SECONDS
      );
      return jsonResponse_({
        status: 'error',
        code: 'league_not_found',
        message: 'League not found',
      });
    }
    safeCachePutJson_(cacheKey, snapshot, PRIVATE_LEAGUE_CACHE_TTL_SECONDS);
    if (getPrivateLeagueActiveMembersGen_() === activeMembersGenBefore) {
      const memberIds = snapshot.ranked.map((r) => r.participantId);
      cachePrivateLeagueParticipantMemberships_(memberIds, membershipOut.allActiveMembers);
    }
  }

  return jsonResponse_(formatPrivateLeagueLeaderboardResponse_(snapshot, participantId, fromCache));
}

function pruneInactivePrivateLeaguesInDoc_(doc, nowMs, timer) {
  const effectiveNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const cutoffMs = effectiveNowMs - PRIVATE_LEAGUE_INACTIVE_TTL_DAYS * 86400 * 1000;
  const leaguesSheet = doc.getSheetByName(PRIVATE_LEAGUES_SHEET_NAME);
  const membersSheet = doc.getSheetByName(PRIVATE_LEAGUE_MEMBERS_SHEET_NAME);
  const prunedCodes = new Set();
  const existingLiveLeagueCodes = new Set();
  let prunedLeagues = 0;
  let prunedLeagueMembers = 0;
  let partial = false;

  let lCols = null;
  let leagueNumCols = 0;
  const keptLeagueRows = [];
  const rescuedRowUpdates = [];
  let pendingPrunedLeagues = 0;

  let memberHeaders = null;
  let mCols = null;
  let mData = null;
  const loadMembersData = () => {
    if (mData !== null) return true;
    if (!membersSheet || membersSheet.getLastRow() < 2) {
      return false;
    }
    memberHeaders = ensurePrivateLeagueMembersHeaders_(membersSheet);
    mCols = getPrivateLeagueMembersColIndices_(memberHeaders);
    mData = membersSheet.getDataRange().getValues();
    return Array.isArray(mData) && mData.length >= 2;
  };

  if (leaguesSheet && leaguesSheet.getLastRow() >= 2) {
    if (timer && timer.isExpired()) {
      return { prunedLeagues: 0, prunedLeagueMembers: 0, partial: true };
    }
    const leagueHeaders = ensurePrivateLeaguesHeaders_(leaguesSheet);
    lCols = getPrivateLeaguesColIndices_(leagueHeaders);
    const data = leaguesSheet.getDataRange().getValues();
    leagueNumCols = data[0].length || leagueHeaders.length;
    const staleCandidateCodes = new Set();
    for (let i = 1; i < data.length; i++) {
      if (timer && timer.isExpired()) {
        return { prunedLeagues: 0, prunedLeagueMembers: 0, partial: true };
      }
      const row = data[i];
      const code = normalizePrivateLeagueCode_(unquoteSheetCell_(row[lCols.leagueCodeIdx]));
      const lastActiveMs = parseSheetTimestampMs_(row[lCols.lastActiveAtIdx]);
      const createdMs = parseSheetTimestampMs_(row[lCols.createdAtIdx]);
      const effectiveMs = Number.isFinite(lastActiveMs) ? lastActiveMs : createdMs;
      if (code && Number.isFinite(effectiveMs) && effectiveMs < cutoffMs) {
        staleCandidateCodes.add(code);
      }
    }

    const latestMemberScoreMsByLeague = new Map();
    if (staleCandidateCodes.size > 0) {
      const pidToStaleLeagues = new Map();
      if (loadMembersData()) {
        for (let i = 1; i < mData.length; i++) {
          if (timer && timer.isExpired()) {
            return { prunedLeagues: 0, prunedLeagueMembers: 0, partial: true };
          }
          const rCode = normalizePrivateLeagueCode_(
            unquoteSheetCell_(mData[i][mCols.leagueCodeIdx])
          );
          if (!rCode || !staleCandidateCodes.has(rCode)) continue;
          const rStatus = String(unquoteSheetCell_(mData[i][mCols.statusIdx]) || '')
            .trim()
            .toLowerCase();
          if (rStatus !== 'active') continue;
          const rPid = String(unquoteSheetCell_(mData[i][mCols.participantIdIdx]) || '').trim();
          if (!rPid) continue;
          if (!pidToStaleLeagues.has(rPid)) {
            pidToStaleLeagues.set(rPid, new Set());
          }
          pidToStaleLeagues.get(rPid).add(rCode);
        }
      }

      if (pidToStaleLeagues.size > 0) {
        const lbSheet = doc.getSheetByName(DAILY_LEADERBOARD_SHEET_NAME);
        if (lbSheet && lbSheet.getLastRow() >= 2) {
          const sheetTz = getSpreadsheetTimeZoneSafe_(doc);
          const lbHeaders = ensureDailyLeaderboardHeaders_(lbSheet);
          const lbCols = getDailyLeaderboardColIndices_(lbHeaders);
          const lbData = lbSheet.getDataRange().getValues();
          for (let i = 1; i < lbData.length; i++) {
            if (timer && timer.isExpired()) {
              return { prunedLeagues: 0, prunedLeagueMembers: 0, partial: true };
            }
            const lbRow = lbData[i];
            const pid = String(unquoteSheetCell_(lbRow[lbCols.participantIdIdx]) || '').trim();
            if (!pid || !pidToStaleLeagues.has(pid)) continue;
            let scoreMs = parseSheetTimestampMs_(lbRow[lbCols.updatedAtIdx]);
            if (!Number.isFinite(scoreMs)) {
              const rowDate = normalizeSheetDateString_(lbRow[lbCols.utcDateIdx], sheetTz);
              if (rowDate) {
                scoreMs = Date.parse(rowDate + 'T00:00:00.000Z');
              }
            }
            if (!Number.isFinite(scoreMs) || scoreMs < cutoffMs) continue;
            pidToStaleLeagues.get(pid).forEach((code) => {
              const prev = latestMemberScoreMsByLeague.get(code);
              if (!Number.isFinite(prev) || scoreMs > prev) {
                latestMemberScoreMsByLeague.set(code, scoreMs);
              }
            });
          }
        }
      }
    }

    for (let i = 1; i < data.length; i++) {
      if (timer && timer.isExpired()) {
        return { prunedLeagues: 0, prunedLeagueMembers: 0, partial: true };
      }
      const row = data[i];
      const code = normalizePrivateLeagueCode_(unquoteSheetCell_(row[lCols.leagueCodeIdx]));
      const lastActiveMs = parseSheetTimestampMs_(row[lCols.lastActiveAtIdx]);
      const createdMs = parseSheetTimestampMs_(row[lCols.createdAtIdx]);
      const effectiveMs = Number.isFinite(lastActiveMs) ? lastActiveMs : createdMs;
      if (Number.isFinite(effectiveMs) && effectiveMs < cutoffMs) {
        const memberScoreMs = code ? latestMemberScoreMsByLeague.get(code) : NaN;
        if (Number.isFinite(memberScoreMs) && memberScoreMs >= cutoffMs) {
          const updatedRow = row.slice();
          const refreshedIso = sanitizeCellValue(new Date(memberScoreMs).toISOString());
          updatedRow[lCols.lastActiveAtIdx] = refreshedIso;
          keptLeagueRows.push(updatedRow);
          rescuedRowUpdates.push({ rowNum: i + 1, value: refreshedIso });
          if (code) existingLiveLeagueCodes.add(code);
        } else {
          pendingPrunedLeagues += 1;
          if (code) prunedCodes.add(code);
        }
      } else {
        keptLeagueRows.push(row);
        if (code) existingLiveLeagueCodes.add(code);
      }
    }
  }

  const affectedLeagueCodes = new Set(prunedCodes);
  const affectedParticipantIds = new Set();

  if (timer && timer.isExpired()) {
    return { prunedLeagues: 0, prunedLeagueMembers: 0, partial: true };
  }

  if (loadMembersData()) {
    const mColsCount = mData[0].length || memberHeaders.length;
    const keptMemberRows = [];
    let pendingPrunedMembers = 0;
    for (let i = 1; i < mData.length; i++) {
      if (timer && timer.isExpired()) {
        return { prunedLeagues: 0, prunedLeagueMembers: 0, partial: true };
      }
      const row = mData[i];
      const code = normalizePrivateLeagueCode_(unquoteSheetCell_(row[mCols.leagueCodeIdx]));
      if (code && (prunedCodes.has(code) || !existingLiveLeagueCodes.has(code))) {
        pendingPrunedMembers += 1;
        affectedLeagueCodes.add(code);
        const pid = String(unquoteSheetCell_(row[mCols.participantIdIdx]) || '').trim();
        if (pid) affectedParticipantIds.add(pid);
      } else {
        keptMemberRows.push(row);
      }
    }
    if (pendingPrunedMembers > 0) {
      if (timer && timer.isExpired()) {
        return { prunedLeagues: 0, prunedLeagueMembers: 0, partial: true };
      }
      if (keptMemberRows.length > 0) {
        membersSheet
          .getRange(2, 1, keptMemberRows.length, mColsCount)
          .setValues(keptMemberRows.map(sanitizeRow));
      }
      membersSheet.deleteRows(2 + keptMemberRows.length, pendingPrunedMembers);
      prunedLeagueMembers = pendingPrunedMembers;
    }
  }

  if (leaguesSheet && (pendingPrunedLeagues > 0 || rescuedRowUpdates.length > 0)) {
    if (timer && timer.isExpired()) {
      partial = true;
    } else if (pendingPrunedLeagues > 0) {
      if (keptLeagueRows.length > 0) {
        leaguesSheet
          .getRange(2, 1, keptLeagueRows.length, leagueNumCols)
          .setValues(keptLeagueRows.map(sanitizeRow));
      }
      leaguesSheet.deleteRows(2 + keptLeagueRows.length, pendingPrunedLeagues);
      prunedLeagues = pendingPrunedLeagues;
    } else if (rescuedRowUpdates.length > 0) {
      const lastActiveValues = keptLeagueRows.map((row) => [
        sanitizeCellValue(
          row[lCols.lastActiveAtIdx] !== undefined ? row[lCols.lastActiveAtIdx] : ''
        ),
      ]);
      leaguesSheet
        .getRange(2, lCols.lastActiveAtIdx + 1, keptLeagueRows.length, 1)
        .setValues(lastActiveValues);
    }
  }

  if (prunedLeagues > 0 || prunedLeagueMembers > 0) {
    bumpPrivateLeagueActiveMembersGen_();
    const todayUtc = formatDailyLeaderboardUtcDate_(new Date(effectiveNowMs));
    const cacheKeysToRemove = [PRIVATE_LEAGUE_ACTIVE_MEMBERS_CACHE_KEY];
    affectedLeagueCodes.forEach((code) => {
      cacheKeysToRemove.push(
        getPrivateLeagueCacheKey_(code, 'daily', todayUtc),
        getPrivateLeagueCacheKey_(code, 'weekly', todayUtc),
        getPrivateLeagueCacheKey_(code, 'all_time', todayUtc),
        PRIVATE_LEAGUE_NEGATIVE_CACHE_PREFIX + code
      );
    });
    affectedParticipantIds.forEach((pid) => {
      cacheKeysToRemove.push(getPrivateLeagueMemberCacheKey_(pid));
    });
    safeCacheRemoveKeys_(cacheKeysToRemove);
  }

  return {
    prunedLeagues: prunedLeagues,
    prunedLeagueMembers: prunedLeagueMembers,
    partial: partial,
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
// LIVE 1V1 ROOMS (Invite-Code Alternating-Turn Multiplayer over CacheService)
// ═══════════════════════════════════════════════════════════════════════════════

function normalizeLiveRoomCode_(raw) {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .trim();
  if (cleaned.length !== LIVE_ROOM_CODE_LENGTH) return '';
  for (let i = 0; i < cleaned.length; i++) {
    if (LIVE_ROOM_CODE_ALPHABET.indexOf(cleaned[i]) === -1) return '';
  }
  return cleaned;
}

function getLiveRoomCacheKey_(code) {
  return LIVE_ROOM_CACHE_PREFIX + code;
}

function generateLiveRoomCode_(cache) {
  const len = LIVE_ROOM_CODE_ALPHABET.length;
  for (let attempt = 0; attempt < LIVE_ROOM_CODE_MAX_RETRIES; attempt++) {
    let code = '';
    for (let i = 0; i < LIVE_ROOM_CODE_LENGTH; i++) {
      code += LIVE_ROOM_CODE_ALPHABET[Math.floor(Math.random() * len)];
    }
    const existing = cache ? cache.get(getLiveRoomCacheKey_(code)) : null;
    if (!existing) return code;
  }
  return '';
}

function sanitizeLiveRoomText_(raw, maxLen) {
  return String(raw == null ? '' : raw)
    .replace(/<[^>]*>/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen || 80);
}

function sanitizeLiveRoomPackSlug_(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 40);
}

function resolveLiveRoomSeatIndex_(room, participantId) {
  if (!room || !Array.isArray(room.players) || !participantId) return -1;
  for (let i = 0; i < room.players.length; i++) {
    if (room.players[i] && room.players[i].participantId === participantId) {
      return i;
    }
  }
  return -1;
}

function computeLiveRoomWinner_(players) {
  const p1 = players[0];
  const p2 = players[1];
  if (!p1 || !p2) {
    return { winnerIndex: -1, isDraw: true, tiebreaker: 'none' };
  }
  if (p1.score !== p2.score) {
    return { winnerIndex: p1.score > p2.score ? 0 : 1, isDraw: false, tiebreaker: 'none' };
  }
  if (p1.lives !== p2.lives) {
    return { winnerIndex: p1.lives > p2.lives ? 0 : 1, isDraw: false, tiebreaker: 'lives' };
  }
  const h1 = Number.isFinite(p1.hintsUsed) ? p1.hintsUsed : 0;
  const h2 = Number.isFinite(p2.hintsUsed) ? p2.hintsUsed : 0;
  if (h1 !== h2) {
    return { winnerIndex: h1 < h2 ? 0 : 1, isDraw: false, tiebreaker: 'hints' };
  }
  return { winnerIndex: -1, isDraw: true, tiebreaker: 'none' };
}

function sanitizeLiveRoomForResponse_(room, callerParticipantId) {
  if (!room || typeof room !== 'object') return null;
  const safeCaller = sanitizeOpenChallengeParticipantId_(callerParticipantId);
  const seatIndex = resolveLiveRoomSeatIndex_(room, safeCaller);
  const publicPlayers = (Array.isArray(room.players) ? room.players : []).map((p, idx) =>
    p
      ? {
          index: idx,
          name: String(p.name || ''),
          score: Number(p.score) || 0,
          lives: Number(p.lives) || 0,
          maxLives: Number(p.maxLives) || room.livesPerPlayer || 5,
          hintsUsed: Number(p.hintsUsed) || 0,
          maxHints: Number(p.maxHints) || LIVE_ROOM_HINTS_PER_ROUND,
          connected: Boolean(p.participantId),
        }
      : null
  );
  return {
    code: room.code,
    status: room.status,
    gameId: room.gameId,
    packSlug: room.packSlug || '',
    packIndex: Number(room.packIndex) || 0,
    packCount: Number(room.packCount) || 0,
    puzzleNum: Number(room.puzzleNum) || 1,
    puzzleId: room.puzzleId != null ? String(room.puzzleId) : String(room.puzzleNum || 1),
    puzzleLabel: String(room.puzzleLabel || ''),
    livesPerPlayer: Number(room.livesPerPlayer) || 5,
    shotClockSeconds: Number(room.shotClockSeconds) || 0,
    roundNumber: Number(room.roundNumber) || 1,
    startingIndex: Number(room.startingIndex) || 0,
    activeIndex: Number(room.activeIndex) || 0,
    turnVersion: Number(room.turnVersion) || 0,
    series: room.series
      ? {
          p1Wins: Number(room.series.p1Wins) || 0,
          p2Wins: Number(room.series.p2Wins) || 0,
          draws: Number(room.series.draws) || 0,
        }
      : { p1Wins: 0, p2Wins: 0, draws: 0 },
    players: publicPlayers,
    slotOwners: room.slotOwners && typeof room.slotOwners === 'object' ? room.slotOwners : {},
    moves: Array.isArray(room.moves) ? room.moves : [],
    winnerInfo: room.winnerInfo || null,
    endReason: room.endReason || '',
    createdAt: room.createdAt || '',
    updatedAt: room.updatedAt || '',
    seatIndex: seatIndex,
  };
}

function readLiveRoomFromCache_(cache, code) {
  if (!cache || !code) return null;
  try {
    const raw = cache.get(getLiveRoomCacheKey_(code));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.code !== code) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function writeLiveRoomToCache_(cache, room) {
  if (!cache || !room || !room.code) return false;
  try {
    const serialized = JSON.stringify(room);
    if (serialized.length > CACHE_MAX_BYTES) return false;
    cache.put(getLiveRoomCacheKey_(room.code), serialized, LIVE_ROOM_TTL_SECONDS);
    return true;
  } catch (_) {
    return false;
  }
}

function withLiveRoomLock_(fn) {
  if (
    typeof CacheService === 'undefined' ||
    !CacheService ||
    typeof CacheService.getScriptCache !== 'function'
  ) {
    return jsonResponse_({
      status: 'error',
      code: 'cache_unavailable',
      message: 'Live room storage unavailable',
    });
  }
  if (
    typeof LockService === 'undefined' ||
    !LockService ||
    typeof LockService.getScriptLock !== 'function'
  ) {
    return jsonResponse_({
      status: 'error',
      code: 'lock_unavailable',
      message: 'Lock service unavailable',
    });
  }
  const cache = CacheService.getScriptCache();
  const lock = LockService.getScriptLock();
  if (!lock || !lock.tryLock(LIVE_ROOM_LOCK_TIMEOUT_MS)) {
    return jsonResponse_({
      status: 'error',
      code: 'lock_timeout',
      retryable: true,
      message: 'Server busy, please retry',
    });
  }
  try {
    return fn(cache);
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {
      // Ignore release errors
    }
  }
}

function handleCreateLiveRoom_(payload) {
  const hostParticipantId = sanitizeOpenChallengeParticipantId_(payload && payload.participantId);
  if (!hostParticipantId) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_participant',
      message: 'Invalid participantId',
    });
  }
  const hostName = sanitizeOpenChallengeName_(
    (payload && (payload.playerName || payload.hostName || payload.name)) || ''
  );
  if (!hostName) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_name',
      message: 'Player name is required',
    });
  }
  const gameId = String((payload && payload.gameId) || '')
    .trim()
    .toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(LIVE_ROOM_SUPPORTED_GAMES, gameId)) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_game',
      message: 'Unsupported gameId for Live 1v1 Room',
    });
  }

  const rl = checkOpenChallengeRateLimit_('create_live_room', hostParticipantId);
  if (!rl.allowed) {
    return buildOpenChallengeRateLimitResponse_(rl);
  }

  const rawLives = Number(payload && payload.livesPerPlayer);
  const livesPerPlayer =
    Number.isInteger(rawLives) && rawLives >= 1 && rawLives <= 10 ? rawLives : 5;
  const rawClock = Number(payload && payload.shotClockSeconds);
  const shotClockSeconds = LIVE_ROOM_SHOT_CLOCK_OPTIONS.indexOf(rawClock) !== -1 ? rawClock : 0;
  const packSlug = sanitizeLiveRoomPackSlug_(payload && payload.packSlug);
  const rawPackIndex = Number(payload && payload.packIndex);
  const packIndex = Number.isInteger(rawPackIndex) && rawPackIndex >= 0 ? rawPackIndex : 0;
  const rawPackCount = Number(payload && payload.packCount);
  const packCount = Number.isInteger(rawPackCount) && rawPackCount >= 0 ? rawPackCount : 0;
  const rawPuzzleNum = Number(payload && payload.puzzleNum);
  const puzzleNum =
    Number.isInteger(rawPuzzleNum) && rawPuzzleNum >= 0 && rawPuzzleNum <= 100000
      ? rawPuzzleNum
      : 1;
  const puzzleId = sanitizeLiveRoomText_(
    payload && payload.puzzleId != null ? payload.puzzleId : String(puzzleNum),
    64
  );
  const puzzleLabel = sanitizeLiveRoomText_(payload && payload.puzzleLabel, 100);

  return withLiveRoomLock_((cache) => {
    const code = generateLiveRoomCode_(cache);
    if (!code) {
      return jsonResponse_({
        status: 'error',
        code: 'code_generation_failed',
        retryable: true,
        message: 'Could not allocate room code, please retry',
      });
    }
    const nowIso = new Date().toISOString();
    const room = {
      code: code,
      status: 'waiting',
      gameId: gameId,
      packSlug: packSlug,
      packIndex: packIndex,
      packCount: packCount,
      puzzleNum: puzzleNum,
      puzzleId: puzzleId || String(puzzleNum),
      puzzleLabel: puzzleLabel,
      livesPerPlayer: livesPerPlayer,
      shotClockSeconds: shotClockSeconds,
      roundNumber: 1,
      startingIndex: 0,
      activeIndex: 0,
      turnVersion: 0,
      series: { p1Wins: 0, p2Wins: 0, draws: 0 },
      players: [
        {
          index: 0,
          participantId: hostParticipantId,
          name: hostName,
          score: 0,
          lives: livesPerPlayer,
          maxLives: livesPerPlayer,
          hintsUsed: 0,
          maxHints: LIVE_ROOM_HINTS_PER_ROUND,
        },
        null,
      ],
      slotOwners: {},
      moves: [],
      winnerInfo: null,
      endReason: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (!writeLiveRoomToCache_(cache, room)) {
      return jsonResponse_({
        status: 'error',
        code: 'cache_write_failed',
        retryable: true,
        message: 'Could not persist room state',
      });
    }
    return jsonResponse_({
      status: 'success',
      code: code,
      seatIndex: 0,
      room: sanitizeLiveRoomForResponse_(room, hostParticipantId),
    });
  });
}

function handleJoinLiveRoom_(payload) {
  const code = normalizeLiveRoomCode_(payload && payload.code);
  if (!code) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_code',
      message: 'Invalid room code',
    });
  }
  const participantId = sanitizeOpenChallengeParticipantId_(payload && payload.participantId);
  if (!participantId) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_participant',
      message: 'Invalid participantId',
    });
  }
  const guestName = sanitizeOpenChallengeName_(
    (payload && (payload.playerName || payload.guestName || payload.name)) || ''
  );

  const rl = checkOpenChallengeRateLimit_('join_live_room', participantId);
  if (!rl.allowed) {
    return buildOpenChallengeRateLimitResponse_(rl);
  }

  return withLiveRoomLock_((cache) => {
    const room = readLiveRoomFromCache_(cache, code);
    if (!room) {
      return jsonResponse_({
        status: 'not_found',
        code: 'room_not_found',
        message: 'Room not found or expired',
      });
    }

    const existingSeat = resolveLiveRoomSeatIndex_(room, participantId);
    if (existingSeat !== -1) {
      if (guestName && room.players[existingSeat]) {
        room.players[existingSeat].name = guestName;
      }
      room.updatedAt = new Date().toISOString();
      writeLiveRoomToCache_(cache, room);
      return jsonResponse_({
        status: 'success',
        code: code,
        seatIndex: existingSeat,
        room: sanitizeLiveRoomForResponse_(room, participantId),
      });
    }

    if (room.players[1] && room.players[1].participantId) {
      return jsonResponse_({
        status: 'error',
        code: 'room_full',
        message: 'Room is already full',
        room: sanitizeLiveRoomForResponse_(room, participantId),
      });
    }

    if (!guestName) {
      return jsonResponse_({
        status: 'error',
        code: 'invalid_name',
        message: 'Player name is required to join',
      });
    }

    room.players[1] = {
      index: 1,
      participantId: participantId,
      name: guestName,
      score: 0,
      lives: room.livesPerPlayer,
      maxLives: room.livesPerPlayer,
      hintsUsed: 0,
      maxHints: LIVE_ROOM_HINTS_PER_ROUND,
    };
    room.status = 'active';
    room.turnVersion = (Number(room.turnVersion) || 0) + 1;
    room.updatedAt = new Date().toISOString();

    if (!writeLiveRoomToCache_(cache, room)) {
      return jsonResponse_({
        status: 'error',
        code: 'cache_write_failed',
        retryable: true,
        message: 'Could not update room state',
      });
    }
    return jsonResponse_({
      status: 'success',
      code: code,
      seatIndex: 1,
      room: sanitizeLiveRoomForResponse_(room, participantId),
    });
  });
}

function handleSubmitLiveTurn_(payload) {
  const code = normalizeLiveRoomCode_(payload && payload.code);
  if (!code) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_code',
      message: 'Invalid room code',
    });
  }
  const participantId = sanitizeOpenChallengeParticipantId_(payload && payload.participantId);
  if (!participantId) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_participant',
      message: 'Invalid participantId',
    });
  }
  const expectedTurnVersion = Number(payload && payload.expectedTurnVersion);
  if (!Number.isInteger(expectedTurnVersion) || expectedTurnVersion < 0) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_turn_version',
      message: 'Valid expectedTurnVersion is required',
    });
  }
  const kind = String((payload && payload.kind) || 'guess')
    .trim()
    .toLowerCase();
  if (
    kind !== 'guess' &&
    kind !== 'reveal' &&
    kind !== 'timeout' &&
    kind !== 'hint' &&
    kind !== 'end_match'
  ) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_turn_kind',
      message: 'Unsupported turn kind',
    });
  }

  const rl = checkOpenChallengeRateLimit_('submit_live_turn', participantId);
  if (!rl.allowed) {
    return buildOpenChallengeRateLimitResponse_(rl);
  }

  return withLiveRoomLock_((cache) => {
    const room = readLiveRoomFromCache_(cache, code);
    if (!room) {
      return jsonResponse_({
        status: 'not_found',
        code: 'room_not_found',
        message: 'Room not found or expired',
      });
    }

    const seatIndex = resolveLiveRoomSeatIndex_(room, participantId);
    if (seatIndex === -1) {
      return jsonResponse_({
        status: 'error',
        code: 'not_in_room',
        message: 'Participant is not seated in this room',
      });
    }

    const isTurnOwner = seatIndex === room.activeIndex;
    const versionMatches = expectedTurnVersion === Number(room.turnVersion);
    const roomActive = room.status === 'active';

    if (!roomActive || !versionMatches || (kind !== 'end_match' && !isTurnOwner)) {
      return jsonResponse_({
        status: 'conflict',
        code: 'turn_conflict',
        message: !roomActive
          ? 'Room is not active'
          : !versionMatches
            ? 'Stale turnVersion'
            : 'Not your turn',
        room: sanitizeLiveRoomForResponse_(room, participantId),
      });
    }

    const activePlayer = room.players[room.activeIndex];
    if (!activePlayer) {
      return jsonResponse_({
        status: 'conflict',
        code: 'turn_conflict',
        message: 'Active player not seated',
        room: sanitizeLiveRoomForResponse_(room, participantId),
      });
    }

    const nowIso = new Date().toISOString();

    if (kind === 'hint') {
      const maxHints = Number(activePlayer.maxHints) || LIVE_ROOM_HINTS_PER_ROUND;
      const usedHints = Number(activePlayer.hintsUsed) || 0;
      if (usedHints >= maxHints) {
        return jsonResponse_({
          status: 'conflict',
          code: 'hint_limit_reached',
          message: 'Hint limit reached for this round',
          room: sanitizeLiveRoomForResponse_(room, participantId),
        });
      }
      activePlayer.hintsUsed = usedHints + 1;
      room.turnVersion = (Number(room.turnVersion) || 0) + 1;
      room.updatedAt = nowIso;
      writeLiveRoomToCache_(cache, room);
      return jsonResponse_({
        status: 'success',
        room: sanitizeLiveRoomForResponse_(room, participantId),
      });
    }

    let boardExhausted = Boolean(payload && payload.boardExhausted);
    let endReason = '';
    const slotIdsRaw = Array.isArray(payload && payload.slotIds)
      ? payload.slotIds
      : payload && payload.slotId !== undefined && payload.slotId !== null
        ? [payload.slotId]
        : [];
    const slotIds = slotIdsRaw
      .slice(0, 12)
      .map((s) => sanitizeLiveRoomText_(s, 64))
      .filter(Boolean);
    const guessText = sanitizeLiveRoomText_(
      payload && (payload.guessText || payload.guess || payload.guessName),
      80
    );

    if (kind === 'end_match') {
      boardExhausted = true;
      endReason = 'manual_end';
    } else if (kind === 'timeout') {
      activePlayer.lives = Math.max(0, (Number(activePlayer.lives) || 0) - 1);
      endReason = 'timeout';
    } else if (kind === 'reveal') {
      if (payload && payload.deductLife) {
        activePlayer.lives = Math.max(0, (Number(activePlayer.lives) || 0) - 1);
      }
    } else if (kind === 'guess') {
      const isCorrect = Boolean(payload && payload.isCorrect);
      if (isCorrect) {
        const rawPts = Number(payload && payload.points);
        const pts = Number.isInteger(rawPts) && rawPts >= 0 && rawPts <= 25 ? rawPts : 1;
        activePlayer.score = (Number(activePlayer.score) || 0) + pts;
        const owner = {
          index: activePlayer.index,
          name: activePlayer.name,
          accent: LIVE_ROOM_PLAYER_ACCENTS[activePlayer.index] || LIVE_ROOM_PLAYER_ACCENTS[0],
        };
        if (!room.slotOwners || typeof room.slotOwners !== 'object') {
          room.slotOwners = {};
        }
        for (let i = 0; i < slotIds.length; i++) {
          if (!Object.prototype.hasOwnProperty.call(room.slotOwners, slotIds[i])) {
            room.slotOwners[slotIds[i]] = owner;
          }
        }
      } else {
        activePlayer.lives = Math.max(0, (Number(activePlayer.lives) || 0) - 1);
      }
    }

    if (!Array.isArray(room.moves)) {
      room.moves = [];
    }
    const nextVersion = (Number(room.turnVersion) || 0) + 1;
    room.moves.push({
      version: nextVersion,
      kind: kind,
      playerIndex: seatIndex,
      playerName: room.players[seatIndex] ? room.players[seatIndex].name : '',
      isCorrect: kind === 'guess' ? Boolean(payload && payload.isCorrect) : false,
      points:
        kind === 'guess' && payload && payload.isCorrect
          ? Number.isInteger(Number(payload.points))
            ? Number(payload.points)
            : 1
          : 0,
      deductLife: kind === 'reveal' ? Boolean(payload && payload.deductLife) : kind === 'timeout',
      slotIds: slotIds,
      guessText: guessText,
      boardExhausted: boardExhausted,
      at: nowIso,
    });
    if (room.moves.length > LIVE_ROOM_MAX_MOVES) {
      room.moves = room.moves.slice(room.moves.length - LIVE_ROOM_MAX_MOVES);
    }

    const bothOut =
      room.players[0] &&
      room.players[1] &&
      Number(room.players[0].lives) <= 0 &&
      Number(room.players[1].lives) <= 0;

    if (boardExhausted || bothOut) {
      room.status = 'ended';
      room.endReason = endReason || (bothOut ? 'out_of_lives' : 'board_complete');
      room.winnerInfo = computeLiveRoomWinner_(room.players);
      if (!room.series) room.series = { p1Wins: 0, p2Wins: 0, draws: 0 };
      if (room.winnerInfo.isDraw) room.series.draws += 1;
      else if (room.winnerInfo.winnerIndex === 0) room.series.p1Wins += 1;
      else if (room.winnerInfo.winnerIndex === 1) room.series.p2Wins += 1;
    } else {
      const otherIdx = room.activeIndex === 0 ? 1 : 0;
      if (room.players[otherIdx] && Number(room.players[otherIdx].lives) > 0) {
        room.activeIndex = otherIdx;
      } else if (Number(activePlayer.lives) <= 0) {
        room.status = 'ended';
        room.endReason = endReason || 'out_of_lives';
        room.winnerInfo = computeLiveRoomWinner_(room.players);
        if (!room.series) room.series = { p1Wins: 0, p2Wins: 0, draws: 0 };
        if (room.winnerInfo.isDraw) room.series.draws += 1;
        else if (room.winnerInfo.winnerIndex === 0) room.series.p1Wins += 1;
        else if (room.winnerInfo.winnerIndex === 1) room.series.p2Wins += 1;
      }
    }

    room.turnVersion = nextVersion;
    room.updatedAt = nowIso;

    if (!writeLiveRoomToCache_(cache, room)) {
      return jsonResponse_({
        status: 'error',
        code: 'cache_write_failed',
        retryable: true,
        message: 'Could not save turn',
      });
    }
    return jsonResponse_({
      status: 'success',
      room: sanitizeLiveRoomForResponse_(room, participantId),
    });
  });
}

function handleRematchLiveRoom_(payload) {
  const code = normalizeLiveRoomCode_(payload && payload.code);
  if (!code) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_code',
      message: 'Invalid room code',
    });
  }
  const participantId = sanitizeOpenChallengeParticipantId_(payload && payload.participantId);
  if (!participantId) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_participant',
      message: 'Invalid participantId',
    });
  }
  const expectedTurnVersion = Number(payload && payload.expectedTurnVersion);
  if (!Number.isInteger(expectedTurnVersion) || expectedTurnVersion < 0) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_turn_version',
      message: 'Valid expectedTurnVersion is required',
    });
  }

  const rl = checkOpenChallengeRateLimit_('rematch_live_room', participantId);
  if (!rl.allowed) {
    return buildOpenChallengeRateLimitResponse_(rl);
  }

  return withLiveRoomLock_((cache) => {
    const room = readLiveRoomFromCache_(cache, code);
    if (!room) {
      return jsonResponse_({
        status: 'not_found',
        code: 'room_not_found',
        message: 'Room not found or expired',
      });
    }

    const seatIndex = resolveLiveRoomSeatIndex_(room, participantId);
    if (seatIndex === -1) {
      return jsonResponse_({
        status: 'error',
        code: 'not_in_room',
        message: 'Participant is not seated in this room',
      });
    }
    if (!room.players[0] || !room.players[1]) {
      return jsonResponse_({
        status: 'conflict',
        code: 'room_waiting',
        message: 'Cannot rematch before both players join',
        room: sanitizeLiveRoomForResponse_(room, participantId),
      });
    }
    if (expectedTurnVersion !== Number(room.turnVersion)) {
      return jsonResponse_({
        status: 'conflict',
        code: 'turn_conflict',
        message: 'Room state changed before rematch',
        room: sanitizeLiveRoomForResponse_(room, participantId),
      });
    }
    if (room.status !== 'ended') {
      return jsonResponse_({
        status: 'conflict',
        code: 'match_not_ended',
        message: 'Cannot rematch while match is still in progress',
        room: sanitizeLiveRoomForResponse_(room, participantId),
      });
    }

    const nextPackSlug =
      payload && typeof payload.packSlug === 'string'
        ? sanitizeLiveRoomPackSlug_(payload.packSlug)
        : room.packSlug;
    const rawPackIndex = Number(payload && payload.packIndex);
    const nextPackIndex =
      Number.isInteger(rawPackIndex) && rawPackIndex >= 0 ? rawPackIndex : room.packIndex;
    const rawPackCount = Number(payload && payload.packCount);
    const nextPackCount =
      Number.isInteger(rawPackCount) && rawPackCount >= 0 ? rawPackCount : room.packCount;
    const rawPuzzleNum = Number(payload && payload.puzzleNum);
    const nextPuzzleNum =
      Number.isInteger(rawPuzzleNum) && rawPuzzleNum >= 0 && rawPuzzleNum <= 100000
        ? rawPuzzleNum
        : room.puzzleNum;
    const nextPuzzleId = sanitizeLiveRoomText_(
      payload && payload.puzzleId != null ? payload.puzzleId : String(nextPuzzleNum),
      64
    );
    const nextPuzzleLabel = sanitizeLiveRoomText_(payload && payload.puzzleLabel, 100);

    room.roundNumber = (Number(room.roundNumber) || 1) + 1;
    room.startingIndex = (Number(room.startingIndex) || 0) ^ 1;
    room.activeIndex = room.startingIndex;
    room.status = 'active';
    room.packSlug = nextPackSlug;
    room.packIndex = nextPackIndex;
    room.packCount = nextPackCount;
    room.puzzleNum = nextPuzzleNum;
    room.puzzleId = nextPuzzleId || String(nextPuzzleNum);
    room.puzzleLabel = nextPuzzleLabel || room.puzzleLabel;
    room.slotOwners = {};
    room.moves = [];
    room.winnerInfo = null;
    room.endReason = '';
    for (let i = 0; i < 2; i++) {
      if (room.players[i]) {
        room.players[i].score = 0;
        room.players[i].lives = room.livesPerPlayer;
        room.players[i].maxLives = room.livesPerPlayer;
        room.players[i].hintsUsed = 0;
        room.players[i].maxHints = LIVE_ROOM_HINTS_PER_ROUND;
      }
    }
    room.turnVersion = (Number(room.turnVersion) || 0) + 1;
    room.updatedAt = new Date().toISOString();

    if (!writeLiveRoomToCache_(cache, room)) {
      return jsonResponse_({
        status: 'error',
        code: 'cache_write_failed',
        retryable: true,
        message: 'Could not save rematch state',
      });
    }
    return jsonResponse_({
      status: 'success',
      room: sanitizeLiveRoomForResponse_(room, participantId),
    });
  });
}

function handleGetLiveRoom_(params) {
  const code = normalizeLiveRoomCode_(params && params.code);
  if (!code) {
    return jsonResponse_({
      status: 'error',
      code: 'invalid_code',
      message: 'Invalid room code',
    });
  }
  const callerParticipantId = sanitizeOpenChallengeParticipantId_(params && params.participantId);

  const rl = checkOpenChallengeRateLimit_('get_live_room', callerParticipantId);
  if (!rl.allowed) {
    return buildOpenChallengeRateLimitResponse_(rl);
  }

  if (
    typeof CacheService === 'undefined' ||
    !CacheService ||
    typeof CacheService.getScriptCache !== 'function'
  ) {
    return jsonResponse_({
      status: 'error',
      code: 'cache_unavailable',
      message: 'Live room storage unavailable',
    });
  }
  const cache = CacheService.getScriptCache();
  const room = readLiveRoomFromCache_(cache, code);
  if (!room) {
    return jsonResponse_({
      status: 'not_found',
      code: 'room_not_found',
      message: 'Room not found or expired',
    });
  }
  return jsonResponse_({
    status: 'success',
    room: sanitizeLiveRoomForResponse_(room, callerParticipantId),
  });
}
