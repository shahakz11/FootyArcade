const GRAPH_API_VERSION = process.env.INSTAGRAM_GRAPH_VERSION || 'v21.0';
const GRAPH_ORIGIN = 'https://graph.facebook.com';
const GRAPH_BASE = `${GRAPH_ORIGIN}/${GRAPH_API_VERSION}`;

export const INSTAGRAM_NUMERIC_ID_RE = /^\d{1,32}$/;
export const INSTAGRAM_HANDLE_RE = /^[A-Za-z0-9._]{1,30}$/;
export const INSTAGRAM_HANDLE_INPUT_RE = /^[ \t]*@?[A-Za-z0-9._]{1,30}[ \t]*$/;
export const GRAPH_PATH_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;

export function validateInstagramNumericId(value, label = 'media_id') {
  const raw = typeof value === 'string' ? value : '';
  if (!INSTAGRAM_NUMERIC_ID_RE.test(raw)) {
    throw new Error(`Invalid Instagram ${label}: expected 1-32 digits.`);
  }
  return raw;
}

export function normalizeInstagramHandle(username) {
  const cleanHandle = String(username || '')
    .trim()
    .replace(/^@/, '');
  if (!cleanHandle) {
    throw new Error('Provide a public Instagram Business/Creator username (without @).');
  }
  if (!INSTAGRAM_HANDLE_RE.test(cleanHandle)) {
    throw new Error(
      'Invalid Instagram username: expected 1-30 characters matching letters, digits, ".", or "_".'
    );
  }
  return cleanHandle;
}

export function validateGraphPath(path) {
  if (typeof path !== 'string' || !path || path.includes('\\') || /\s/.test(path)) {
    throw new Error(`Invalid Instagram Graph API path: "${String(path)}"`);
  }
  const segments = path.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new Error(`Invalid Instagram Graph API path: "${path}"`);
  }
  for (const segment of segments) {
    if (!GRAPH_PATH_SEGMENT_RE.test(segment)) {
      throw new Error(`Invalid Instagram Graph API path segment: "${segment}"`);
    }
  }
  return segments.join('/');
}

export function getInstagramCredentials() {
  return {
    accessToken: (process.env.INSTAGRAM_ACCESS_TOKEN || '').trim(),
    igUserId: (process.env.INSTAGRAM_USER_ID || process.env.IG_USER_ID || '').trim(),
  };
}

export function getDefaultCompetitorHandles() {
  const raw = (process.env.INSTAGRAM_COMPETITOR_HANDLES || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((h) => h.trim().replace(/^@/, ''))
    .filter(Boolean);
}

export async function graphFetch(path, params = {}, fetchImpl = fetch) {
  const safePath = validateGraphPath(path);
  const { accessToken } = getInstagramCredentials();
  if (!accessToken) {
    throw new Error(
      'INSTAGRAM_ACCESS_TOKEN is not configured on the MCP server. Set INSTAGRAM_ACCESS_TOKEN and INSTAGRAM_USER_ID on Cloud Run.'
    );
  }

  const url = new URL(`${GRAPH_BASE}/${safePath}`);
  if (url.origin !== GRAPH_ORIGIN || !url.pathname.startsWith(`/${GRAPH_API_VERSION}/`)) {
    throw new Error(`Unsafe Instagram Graph API URL rejected: "${safePath}"`);
  }
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }
  url.searchParams.set('access_token', accessToken);

  const res = await fetchImpl(url.toString());
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Instagram Graph API error (${safePath}): ${msg}`);
  }
  return data;
}

export async function fetchMediaInsights(mediaId, fetchImpl = fetch) {
  const validMediaId = validateInstagramNumericId(mediaId, 'media_id');
  const metricCandidates = [
    'views,reach,saved,shares,total_interactions,ig_reels_avg_watch_time,ig_reels_video_view_total_time',
    'plays,reach,saved,shares,total_interactions',
    'reach,saved,shares',
  ];

  for (const metrics of metricCandidates) {
    try {
      const data = await graphFetch(`${validMediaId}/insights`, { metric: metrics }, fetchImpl);
      const out = {};
      for (const entry of data.data || []) {
        const val = entry.values?.[0]?.value;
        if (entry.name && val !== undefined) {
          out[entry.name] = val;
        }
      }
      return out;
    } catch {
      // Try next metric set if Meta deprecated a metric name on this API version
    }
  }
  return {};
}

export async function listMyInstagramReels(
  { limit = 15, reelsOnly = true, includeInsights = true },
  fetchImpl = fetch
) {
  const { igUserId } = getInstagramCredentials();
  if (!igUserId) {
    throw new Error(
      'INSTAGRAM_USER_ID is not configured on the MCP server. Set INSTAGRAM_USER_ID (your Instagram Business Account ID) on Cloud Run.'
    );
  }
  const validIgUserId = validateInstagramNumericId(igUserId, 'INSTAGRAM_USER_ID');

  const capped = Math.min(Math.max(Number(limit) || 15, 1), 30);
  const fields = [
    'id',
    'caption',
    'media_type',
    'media_product_type',
    'permalink',
    'media_url',
    'thumbnail_url',
    'timestamp',
    'like_count',
    'comments_count',
  ].join(',');

  const res = await graphFetch(
    `${validIgUserId}/media`,
    { fields, limit: Math.min(reelsOnly ? capped * 2 : capped, 50) },
    fetchImpl
  );

  let items = res.data || [];
  if (reelsOnly) {
    items = items.filter((m) => m.media_product_type === 'REELS' || m.media_type === 'VIDEO');
  }
  items = items.slice(0, capped);

  const enriched = [];
  for (const m of items) {
    const insights = includeInsights ? await fetchMediaInsights(m.id, fetchImpl) : {};
    enriched.push({
      media_id: m.id,
      media_type: m.media_type || '',
      product_type: m.media_product_type || '',
      permalink: m.permalink || '',
      media_url: m.media_url || '',
      thumbnail_url: m.thumbnail_url || '',
      timestamp: m.timestamp || '',
      likes: Number(m.like_count || 0),
      comments: Number(m.comments_count || 0),
      caption: (m.caption || '').slice(0, 500),
      insights,
    });
  }

  return {
    ig_user_id: igUserId,
    count: enriched.length,
    reels: enriched,
  };
}

export async function getInstagramMediaById(mediaId, fetchImpl = fetch) {
  const validMediaId = validateInstagramNumericId(mediaId, 'media_id');
  const fields = [
    'id',
    'caption',
    'media_type',
    'media_product_type',
    'permalink',
    'media_url',
    'thumbnail_url',
    'timestamp',
    'like_count',
    'comments_count',
  ].join(',');
  return graphFetch(validMediaId, { fields }, fetchImpl);
}

export async function getInstagramMediaComments({ mediaId, limit = 25 }, fetchImpl = fetch) {
  const validMediaId = validateInstagramNumericId(mediaId, 'media_id');
  const capped = Math.min(Math.max(Number(limit) || 25, 1), 50);
  const data = await graphFetch(
    `${validMediaId}/comments`,
    {
      fields: 'id,text,username,timestamp,like_count,replies{id,text,username,timestamp}',
      limit: capped,
    },
    fetchImpl
  );
  const comments = (data.data || []).map((c) => ({
    id: c.id,
    username: c.username || '',
    text: c.text || '',
    likes: Number(c.like_count || 0),
    timestamp: c.timestamp || '',
    replies: (c.replies?.data || []).map((r) => ({
      username: r.username || '',
      text: r.text || '',
      timestamp: r.timestamp || '',
    })),
  }));
  return { media_id: validMediaId, count: comments.length, comments };
}

export async function inspectCompetitorInstagram(
  { username, limit = 12, reelsOnly = true },
  fetchImpl = fetch
) {
  const cleanHandle = normalizeInstagramHandle(username);

  const { igUserId } = getInstagramCredentials();
  if (!igUserId) {
    throw new Error(
      'INSTAGRAM_USER_ID is not configured on the MCP server. Meta Business Discovery requires your own Business/Creator IG User ID.'
    );
  }
  const validIgUserId = validateInstagramNumericId(igUserId, 'INSTAGRAM_USER_ID');

  const capped = Math.min(Math.max(Number(limit) || 12, 1), 25);
  const fetchLimit = Math.min(reelsOnly ? capped * 2 : capped, 40);
  const discoveryFields =
    `business_discovery.username(${cleanHandle}){` +
    `id,username,name,biography,followers_count,media_count,` +
    `media.limit(${fetchLimit}){id,caption,media_type,media_product_type,permalink,media_url,timestamp,like_count,comments_count}` +
    `}`;

  const data = await graphFetch(validIgUserId, { fields: discoveryFields }, fetchImpl);
  const bd = data.business_discovery || {};
  let media = bd.media?.data || [];
  if (reelsOnly) {
    media = media.filter((m) => m.media_product_type === 'REELS' || m.media_type === 'VIDEO');
  }

  const posts = media.slice(0, capped).map((m) => {
    const likes = Number(m.like_count || 0);
    const comments = Number(m.comments_count || 0);
    const followers = Number(bd.followers_count || 0);
    const engagementPer1k =
      followers > 0 ? Number((((likes + comments) / followers) * 1000).toFixed(2)) : 0;
    return {
      media_id: m.id,
      media_type: m.media_type || '',
      product_type: m.media_product_type || '',
      permalink: m.permalink || '',
      media_url: m.media_url || '',
      timestamp: m.timestamp || '',
      likes,
      comments,
      engagement_per_1k_followers: engagementPer1k,
      caption: (m.caption || '').slice(0, 500),
    };
  });

  posts.sort((a, b) => b.likes + b.comments * 3 - (a.likes + a.comments * 3));

  return {
    profile: {
      username: bd.username || cleanHandle,
      name: bd.name || '',
      biography: (bd.biography || '').slice(0, 300),
      followers_count: Number(bd.followers_count || 0),
      media_count: Number(bd.media_count || 0),
    },
    count: posts.length,
    reels: posts,
  };
}

export async function listTrackedInstagramCompetitors(
  { usernames = [], limitPerAccount = 6, reelsOnly = true },
  fetchImpl = fetch
) {
  const handles = (
    Array.isArray(usernames) && usernames.length > 0 ? usernames : getDefaultCompetitorHandles()
  )
    .map((h) => String(h || '').trim())
    .filter(Boolean)
    .slice(0, 10);

  if (handles.length === 0) {
    throw new Error(
      'No competitor handles provided. Pass `usernames` (e.g. ["handle1", "handle2"]) or set INSTAGRAM_COMPETITOR_HANDLES.'
    );
  }

  const accounts = [];
  const allReels = [];
  const errors = [];

  for (const handle of handles) {
    try {
      const result = await inspectCompetitorInstagram(
        { username: handle, limit: limitPerAccount, reelsOnly },
        fetchImpl
      );
      accounts.push(result.profile);
      for (const reel of result.reels) {
        allReels.push({ username: result.profile.username, ...reel });
      }
    } catch (err) {
      errors.push({ username: handle, error: err.message });
    }
  }

  allReels.sort(
    (a, b) => b.engagement_per_1k_followers - a.engagement_per_1k_followers || b.likes - a.likes
  );

  return {
    accounts_inspected: accounts.length,
    accounts,
    top_reels: allReels.slice(0, 20),
    errors,
  };
}
