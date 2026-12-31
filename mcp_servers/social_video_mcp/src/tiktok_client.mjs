/**
 * TikTok Display API v2 client for Playmaker Social Video MCP.
 *
 * Uses TIKTOK_CONFIG (JSON with `access_token` / `open_id`) or TIKTOK_ACCESS_TOKEN.
 * Gracefully reports missing Display API scopes (`user.info.stats`, `video.list`)
 * instead of failing opaquely.
 */

const TIKTOK_API_BASE = 'https://open.tiktokapis.com/v2';
const TIKTOK_FETCH_TIMEOUT_MS = 15_000;

export function getTikTokConfig(env = process.env) {
  const raw = (env.TIKTOK_CONFIG || env.TIKTOK_BUSINESS_CONFIG || '').trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const accessToken = String(parsed.access_token || parsed.token || '').trim();
        if (accessToken) {
          return { accessToken, openId: String(parsed.open_id || '').trim() };
        }
      }
    } catch {
      // fall through to direct token env var
    }
  }
  const direct = (env.TIKTOK_ACCESS_TOKEN || '').trim();
  if (direct) return { accessToken: direct, openId: '' };
  return null;
}

export function hasTikTokAuth(env = process.env) {
  return Boolean(getTikTokConfig(env));
}

async function tiktokApiRequest(path, options = {}, fetchImpl = fetch, env = process.env) {
  const cfg = getTikTokConfig(env);
  if (!cfg) {
    return {
      ok: false,
      configured: false,
      error:
        'TikTok Display API credentials not configured. Set TIKTOK_CONFIG or TIKTOK_ACCESS_TOKEN with user.info.stats and video.list scopes.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIKTOK_FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${TIKTOK_API_BASE}${path}`, {
      method: options.method || 'GET',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    const apiErr = data?.error || {};
    const hasApiError = Boolean(apiErr.code && apiErr.code !== 'ok');
    if (!res.ok || hasApiError) {
      const errCode = String(apiErr.code || `http_${res.status}`);
      const scopeMissing = /scope|permission|unauthorized|access_token_invalid/i.test(
        `${errCode} ${apiErr.message || ''}`
      );
      return {
        ok: false,
        configured: true,
        status: res.status,
        scope_missing: scopeMissing,
        required_scopes: ['user.info.basic', 'user.info.stats', 'video.list'],
        error_code: errCode,
        error: apiErr.message || `TikTok API HTTP ${res.status}`,
      };
    }
    return { ok: true, configured: true, status: res.status, data: data.data || {} };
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

export async function getTikTokProfileStats({ fetchImpl = fetch, env = process.env } = {}) {
  const fields = [
    'open_id',
    'display_name',
    'username',
    'follower_count',
    'following_count',
    'likes_count',
    'video_count',
  ].join(',');
  const res = await tiktokApiRequest(
    `/user/info/?fields=${encodeURIComponent(fields)}`,
    { method: 'GET' },
    fetchImpl,
    env
  );
  if (!res.ok) return res;
  const user = res.data?.user || {};
  return {
    ok: true,
    platform: 'tiktok',
    profile: {
      open_id: user.open_id || '',
      username: user.username || '',
      display_name: user.display_name || '',
      follower_count: Number(user.follower_count || 0),
      following_count: Number(user.following_count || 0),
      likes_count: Number(user.likes_count || 0),
      video_count: Number(user.video_count || 0),
    },
  };
}

export async function listTikTokVideos({
  maxCount = 15,
  cursor = 0,
  fetchImpl = fetch,
  env = process.env,
} = {}) {
  const capped = Math.min(Math.max(Number(maxCount) || 15, 1), 20);
  const fields = [
    'id',
    'title',
    'video_description',
    'create_time',
    'duration',
    'share_url',
    'view_count',
    'like_count',
    'comment_count',
    'share_count',
  ].join(',');
  const res = await tiktokApiRequest(
    `/video/list/?fields=${encodeURIComponent(fields)}`,
    {
      method: 'POST',
      body: {
        max_count: capped,
        ...(cursor ? { cursor: Number(cursor) } : {}),
      },
    },
    fetchImpl,
    env
  );
  if (!res.ok) return res;
  const videos = Array.isArray(res.data?.videos) ? res.data.videos : [];
  return {
    ok: true,
    platform: 'tiktok',
    has_more: Boolean(res.data?.has_more),
    cursor: res.data?.cursor || 0,
    count: videos.length,
    videos: videos.map((v) => {
      const views = Number(v.view_count || 0);
      const likes = Number(v.like_count || 0);
      const comments = Number(v.comment_count || 0);
      const shares = Number(v.share_count || 0);
      return {
        id: v.id || '',
        title: v.title || v.video_description || '',
        create_time: v.create_time || 0,
        duration_sec: Number(v.duration || 0),
        share_url: v.share_url || '',
        views,
        likes,
        comments,
        shares,
        engagement_rate_pct:
          views > 0 ? Number((((likes + comments + shares) / views) * 100).toFixed(2)) : 0,
      };
    }),
  };
}
