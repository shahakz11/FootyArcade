import { safeFetch } from './safe_fetch.mjs';

const YT_API_BASE = 'https://www.googleapis.com/youtube/v3';
const YOUTUBE_TIMEDTEXT_ALLOWED_HOSTS = ['www.youtube.com', '*.youtube.com'];
const YOUTUBE_TIMEDTEXT_ALLOWED_PATHS = ['/api/timedtext'];
const YOUTUBE_FETCH_TIMEOUT_MS = 15_000;

let cachedOAuthToken = { accessToken: '', expiresAtMs: 0 };

export function getYouTubeApiKey() {
  return (process.env.YOUTUBE_API_KEY || '').trim();
}

export function getYouTubeTokenConfig() {
  const raw = (process.env.YOUTUBE_TOKEN_JSON || '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && (parsed.refresh_token || parsed.token)) return parsed;
  } catch {
    return null;
  }
  return null;
}

export function hasYouTubeAuth() {
  return Boolean(getYouTubeApiKey() || getYouTubeTokenConfig());
}

export function getOwnYouTubeChannelId() {
  return (process.env.YOUTUBE_CHANNEL_ID || '').trim();
}

async function getYouTubeOAuthAccessToken(fetchImpl = fetch) {
  const cfg = getYouTubeTokenConfig();
  if (!cfg) return '';

  const now = Date.now();
  if (cachedOAuthToken.accessToken && cachedOAuthToken.expiresAtMs > now + 60_000) {
    return cachedOAuthToken.accessToken;
  }

  if (cfg.refresh_token && cfg.client_id && cfg.client_secret) {
    const tokenUri = cfg.token_uri || 'https://oauth2.googleapis.com/token';
    const body = new URLSearchParams({
      client_id: cfg.client_id,
      client_secret: cfg.client_secret,
      refresh_token: cfg.refresh_token,
      grant_type: 'refresh_token',
    });
    const res = await fetchImpl(tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error(
        `Failed to refresh YouTube OAuth token: ${data.error_description || data.error || `HTTP ${res.status}`}`
      );
    }
    const expiresInSec = Number(data.expires_in || 3500);
    cachedOAuthToken = {
      accessToken: data.access_token,
      expiresAtMs: now + expiresInSec * 1000,
    };
    return cachedOAuthToken.accessToken;
  }

  return cfg.token || cfg.access_token || '';
}

export function extractYouTubeVideoId(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;

  try {
    const url = new URL(raw);
    if (url.hostname === 'youtu.be') {
      return url.pathname.replace(/^\/+/, '').split('/')[0] || '';
    }
    const vParam = url.searchParams.get('v');
    if (vParam) return vParam;
    const pathMatch = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
    if (pathMatch) return pathMatch[1];
  } catch {
    const fallbackMatch = raw.match(/(?:v=|\/shorts\/|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    if (fallbackMatch) return fallbackMatch[1];
  }
  return '';
}

export function parseIsoDurationSeconds(iso) {
  if (!iso || typeof iso !== 'string') return 0;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return 0;
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2] || 0);
  const seconds = Number(match[3] || 0);
  return hours * 3600 + minutes * 60 + seconds;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)));
}

async function ytApiFetch(endpoint, params, fetchImpl = fetch) {
  const apiKey = getYouTubeApiKey();
  const oauthToken = await getYouTubeOAuthAccessToken(fetchImpl);
  if (!apiKey && !oauthToken) {
    throw new Error(
      'YouTube credentials are not configured on the MCP server. Set YOUTUBE_TOKEN_JSON (from private/youtube_token.json) or YOUTUBE_API_KEY.'
    );
  }
  const url = new URL(`${YT_API_BASE}/${endpoint}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }
  const headers = {};
  if (oauthToken) {
    headers.Authorization = `Bearer ${oauthToken}`;
  } else {
    url.searchParams.set('key', apiKey);
  }

  const res = await fetchImpl(url.toString(), { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`YouTube Data API error (${endpoint}): ${reason}`);
  }
  return data;
}

function formatVideoRecord(item) {
  const snippet = item.snippet || {};
  const stats = item.statistics || {};
  const contentDetails = item.contentDetails || {};
  const videoId = typeof item.id === 'string' ? item.id : item.id?.videoId || '';
  const views = Number(stats.viewCount || 0);
  const likes = Number(stats.likeCount || 0);
  const comments = Number(stats.commentCount || 0);
  const durationSec = parseIsoDurationSeconds(contentDetails.duration);
  const isShort = durationSec > 0 && durationSec <= 61;
  const engagementRate = views > 0 ? Number((((likes + comments) / views) * 100).toFixed(2)) : 0;

  return {
    video_id: videoId,
    url: isShort
      ? `https://www.youtube.com/shorts/${videoId}`
      : `https://www.youtube.com/watch?v=${videoId}`,
    watch_url: `https://www.youtube.com/watch?v=${videoId}`,
    title: snippet.title || '',
    channel_id: snippet.channelId || '',
    channel_title: snippet.channelTitle || '',
    published_at: snippet.publishedAt || '',
    duration_seconds: durationSec,
    is_short: isShort,
    views,
    likes,
    comments,
    engagement_rate_pct: engagementRate,
    tags: Array.isArray(snippet.tags) ? snippet.tags.slice(0, 15) : [],
    description_preview: (snippet.description || '').slice(0, 400),
    thumbnail:
      snippet.thumbnails?.high?.url ||
      snippet.thumbnails?.medium?.url ||
      snippet.thumbnails?.default?.url ||
      '',
  };
}

export async function enrichVideosById(videoIds, fetchImpl = fetch) {
  const uniqueIds = [...new Set(videoIds.filter(Boolean))].slice(0, 50);
  if (uniqueIds.length === 0) return [];

  const data = await ytApiFetch(
    'videos',
    {
      part: 'snippet,statistics,contentDetails',
      id: uniqueIds.join(','),
      maxResults: uniqueIds.length,
    },
    fetchImpl
  );
  return (data.items || []).map(formatVideoRecord);
}

export async function resolveChannel(channelRef, fetchImpl = fetch) {
  const raw = String(channelRef || '').trim();
  const params = { part: 'snippet,statistics,contentDetails' };

  if (!raw || raw.toLowerCase() === 'mine') {
    if (!getYouTubeTokenConfig()) {
      throw new Error(
        'Provide a YouTube channel_id (UC...), @handle, or configure YOUTUBE_TOKEN_JSON to auto-discover your own channel.'
      );
    }
    params.mine = 'true';
  } else {
    let handle = '';
    let channelId = '';

    if (/^UC[A-Za-z0-9_-]{20,}$/.test(raw)) {
      channelId = raw;
    } else if (raw.startsWith('@')) {
      handle = raw;
    } else if (raw.includes('youtube.com/')) {
      const handleMatch = raw.match(/youtube\.com\/(@[A-Za-z0-9._-]+)/);
      const idMatch = raw.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]+)/);
      if (handleMatch) handle = handleMatch[1];
      else if (idMatch) channelId = idMatch[1];
    } else {
      handle = `@${raw}`;
    }

    if (channelId) params.id = channelId;
    else params.forHandle = handle;
  }

  const data = await ytApiFetch('channels', params, fetchImpl);
  const channel = (data.items || [])[0];
  if (!channel) {
    throw new Error(`YouTube channel not found for "${channelRef || 'mine'}".`);
  }

  return {
    channel_id: channel.id,
    title: channel.snippet?.title || '',
    handle: channel.snippet?.customUrl || '',
    description: (channel.snippet?.description || '').slice(0, 300),
    subscribers: Number(channel.statistics?.subscriberCount || 0),
    total_views: Number(channel.statistics?.viewCount || 0),
    video_count: Number(channel.statistics?.videoCount || 0),
    uploads_playlist_id: channel.contentDetails?.relatedPlaylists?.uploads || '',
  };
}

export async function getChannelVideos(
  { channelRef, limit = 15, order = 'date', shortsOnly = false },
  fetchImpl = fetch
) {
  const channel = await resolveChannel(channelRef, fetchImpl);
  const cappedLimit = Math.min(Math.max(Number(limit) || 15, 1), 30);

  let videoIds;
  if (order === 'date' && channel.uploads_playlist_id) {
    const pl = await ytApiFetch(
      'playlistItems',
      {
        part: 'contentDetails',
        playlistId: channel.uploads_playlist_id,
        maxResults: Math.min(shortsOnly ? cappedLimit * 2 : cappedLimit, 50),
      },
      fetchImpl
    );
    videoIds = (pl.items || []).map((it) => it.contentDetails?.videoId).filter(Boolean);
  } else {
    const search = await ytApiFetch(
      'search',
      {
        part: 'id',
        channelId: channel.channel_id,
        type: 'video',
        order: order === 'viewCount' ? 'viewCount' : 'date',
        maxResults: Math.min(shortsOnly ? cappedLimit * 2 : cappedLimit, 50),
      },
      fetchImpl
    );
    videoIds = (search.items || []).map((it) => it.id?.videoId).filter(Boolean);
  }

  let videos = await enrichVideosById(videoIds, fetchImpl);
  if (shortsOnly) {
    videos = videos.filter((v) => v.is_short);
  }
  if (order === 'viewCount') {
    videos.sort((a, b) => b.views - a.views);
  }

  return {
    channel,
    count: videos.slice(0, cappedLimit).length,
    videos: videos.slice(0, cappedLimit),
  };
}

export async function searchYouTubeVideos(
  {
    query,
    maxResults = 15,
    order = 'viewCount',
    videoDuration = 'short',
    publishedAfter = '',
    relevanceLanguage = '',
    regionCode = '',
  },
  fetchImpl = fetch
) {
  const capped = Math.min(Math.max(Number(maxResults) || 15, 1), 25);
  const search = await ytApiFetch(
    'search',
    {
      part: 'id',
      type: 'video',
      q: query,
      order,
      videoDuration,
      publishedAfter,
      relevanceLanguage,
      regionCode,
      maxResults: capped,
    },
    fetchImpl
  );
  const videoIds = (search.items || []).map((it) => it.id?.videoId).filter(Boolean);
  const videos = await enrichVideosById(videoIds, fetchImpl);
  if (order === 'viewCount') {
    videos.sort((a, b) => b.views - a.views);
  }
  return { query, count: videos.length, videos };
}

export async function getVideoDetailsAndComments(
  { videoRef, includeComments = true, maxComments = 20 },
  fetchImpl = fetch
) {
  const videoId = extractYouTubeVideoId(videoRef);
  if (!videoId) {
    throw new Error(`Could not extract a YouTube video ID from "${videoRef}".`);
  }

  const [video] = await enrichVideosById([videoId], fetchImpl);
  if (!video) {
    throw new Error(`YouTube video "${videoId}" not found.`);
  }

  let comments = [];
  let commentsError = '';
  if (includeComments) {
    try {
      const data = await ytApiFetch(
        'commentThreads',
        {
          part: 'snippet',
          videoId,
          order: 'relevance',
          maxResults: Math.min(Math.max(Number(maxComments) || 20, 1), 50),
          textFormat: 'plainText',
        },
        fetchImpl
      );
      comments = (data.items || []).map((item) => {
        const top = item.snippet?.topLevelComment?.snippet || {};
        return {
          author: top.authorDisplayName || '',
          text: top.textDisplay || '',
          likes: Number(top.likeCount || 0),
          reply_count: Number(item.snippet?.totalReplyCount || 0),
          published_at: top.publishedAt || '',
        };
      });
    } catch (err) {
      commentsError = err.message;
    }
  }

  return {
    video,
    comments_count_returned: comments.length,
    comments,
    ...(commentsError ? { comments_note: commentsError } : {}),
  };
}

export async function getYouTubeTranscript(
  { videoRef, lang = 'en' },
  fetchImpl = fetch,
  { lookupImpl, timeoutMs = YOUTUBE_FETCH_TIMEOUT_MS } = {}
) {
  const videoId = extractYouTubeVideoId(videoRef);
  if (!videoId) {
    throw new Error(`Could not extract a YouTube video ID from "${videoRef}".`);
  }

  const watchRes = await fetchImpl(`https://www.youtube.com/watch?v=${videoId}`, {
    headers: {
      'Accept-Language': `${lang},en;q=0.9`,
      'User-Agent': 'Mozilla/5.0 (compatible; PlaymakerSocialMCP/1.0)',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!watchRes.ok) {
    throw new Error(`Failed to fetch YouTube watch page (HTTP ${watchRes.status}).`);
  }
  const html = await watchRes.text();

  const match = html.match(/"captionTracks":(\[[\s\S]*?\])/);
  if (!match) {
    return {
      video_id: videoId,
      available: false,
      note: 'No public caption tracks found on this video. Use watch_youtube_video to visually and audibly analyze it via Gemini.',
      segments: [],
      full_text: '',
    };
  }

  let tracks;
  try {
    tracks = JSON.parse(match[1]);
  } catch {
    return {
      video_id: videoId,
      available: false,
      note: 'Could not parse caption tracks metadata. Use watch_youtube_video instead.',
      segments: [],
      full_text: '',
    };
  }

  const chosen =
    tracks.find((t) => t.languageCode === lang) ||
    tracks.find((t) => String(t.languageCode || '').startsWith(lang)) ||
    tracks.find((t) => t.languageCode === 'en') ||
    tracks[0];

  if (!chosen?.baseUrl) {
    return {
      video_id: videoId,
      available: false,
      note: 'No downloadable caption track URL found.',
      segments: [],
      full_text: '',
    };
  }

  const capRes = await safeFetch(chosen.baseUrl, {
    allowedHosts: YOUTUBE_TIMEDTEXT_ALLOWED_HOSTS,
    allowedPathnames: YOUTUBE_TIMEDTEXT_ALLOWED_PATHS,
    label: 'YouTube caption track URL',
    maxRedirects: 3,
    timeoutMs,
    fetchImpl,
    ...(lookupImpl ? { lookupImpl } : {}),
  });
  if (!capRes.ok) {
    await capRes.body?.cancel?.().catch(() => {});
    throw new Error(`Failed to fetch caption track (HTTP ${capRes.status}).`);
  }
  const xml = await capRes.text();

  const segments = [];
  const regex = /<text start="([^"]+)"(?: dur="([^"]+)")?[^>]*>([\s\S]*?)<\/text>/g;
  let m;
  while ((m = regex.exec(xml)) !== null) {
    const text = decodeHtmlEntities(m[3].replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (text) {
      segments.push({
        start_sec: Number(Number(m[1]).toFixed(2)),
        duration_sec: Number(Number(m[2] || 0).toFixed(2)),
        text,
      });
    }
  }

  return {
    video_id: videoId,
    available: segments.length > 0,
    language: chosen.languageCode || lang,
    is_auto_generated: chosen.kind === 'asr',
    segment_count: segments.length,
    full_text: segments.map((s) => s.text).join(' '),
    segments: segments.slice(0, 200),
  };
}

/**
 * Fetches YouTube Analytics API v2 retention & watch-time metrics for a video
 * (or channel aggregate when videoId is omitted). Returns a structured
 * `scope_missing: true` diagnostic if the OAuth token lacks `yt-analytics.readonly`.
 */
export async function getYouTubeVideoRetention({
  videoId = '',
  startDate = '',
  endDate = '',
  fetchImpl = fetch,
} = {}) {
  const oauthToken = await getYouTubeOAuthAccessToken(fetchImpl);
  if (!oauthToken) {
    return {
      ok: false,
      configured: false,
      required_scope: 'https://www.googleapis.com/auth/yt-analytics.readonly',
      error:
        'YouTube OAuth token (YOUTUBE_TOKEN_JSON) is required for YouTube Analytics retention metrics.',
    };
  }

  const now = new Date();
  const resolvedEnd = endDate || now.toISOString().slice(0, 10);
  const defaultStart = new Date(now.getTime() - 28 * 86400_000).toISOString().slice(0, 10);
  const resolvedStart = startDate || defaultStart;

  const cleanVideoId = videoId ? extractYouTubeVideoId(videoId) : '';
  const qs = new URLSearchParams({
    ids: 'channel==MINE',
    startDate: resolvedStart,
    endDate: resolvedEnd,
    metrics:
      'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,subscribersGained',
    ...(cleanVideoId
      ? { filters: `video==${cleanVideoId}` }
      : { dimensions: 'video', sort: '-views', maxResults: '15' }),
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), YOUTUBE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(
      `https://youtubeanalytics.googleapis.com/v2/reports?${qs.toString()}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${oauthToken}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || `HTTP ${res.status}`;
      const scopeMissing =
        res.status === 401 ||
        res.status === 403 ||
        /insufficient.*scope|permission|forbidden/i.test(msg);
      return {
        ok: false,
        configured: true,
        status: res.status,
        scope_missing: scopeMissing,
        required_scope: 'https://www.googleapis.com/auth/yt-analytics.readonly',
        error: msg,
      };
    }

    const headers = (data.columnHeaders || []).map((h) => h.name);
    const rows = (data.rows || []).map((row) => {
      const obj = {};
      for (let i = 0; i < headers.length; i++) {
        obj[headers[i]] = row[i];
      }
      return obj;
    });
    return {
      ok: true,
      start_date: resolvedStart,
      end_date: resolvedEnd,
      ...(cleanVideoId ? { video_id: cleanVideoId } : {}),
      row_count: rows.length,
      rows,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      status: 0,
      error: err?.name === 'AbortError' ? 'timeout' : String(err?.message || err),
    };
  } finally {
    clearTimeout(timer);
  }
}
