import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { analyzeDirectVideoUrl, analyzeYouTubeVideo } from './gemini_video.mjs';
import {
  getInstagramMediaById,
  getInstagramMediaComments,
  inspectCompetitorInstagram,
  INSTAGRAM_HANDLE_INPUT_RE,
  INSTAGRAM_NUMERIC_ID_RE,
  listMyInstagramReels,
  listTrackedInstagramCompetitors,
} from './instagram_client.mjs';
import { getTikTokProfileStats, listTikTokVideos } from './tiktok_client.mjs';
import {
  extractYouTubeVideoId,
  getChannelVideos,
  getOwnYouTubeChannelId,
  getVideoDetailsAndComments,
  getYouTubeTranscript,
  getYouTubeVideoRetention,
  searchYouTubeVideos,
} from './youtube_client.mjs';

function okJson(payload) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  };
}

function errResult(error) {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify({ error: error?.message || String(error) }, null, 2),
      },
    ],
  };
}

export function createYouTubeMcpServer() {
  const server = new McpServer({
    name: 'playmaker-youtube-mcp',
    version: '1.0.0',
  });

  server.tool(
    'list_my_youtube_videos',
    "List Playmaker's own recent or top-performing YouTube Shorts and videos with views, likes, comments, engagement rate, and URLs.",
    {
      channel_id: z
        .string()
        .optional()
        .describe(
          'Optional override channel ID or @handle. Defaults to YOUTUBE_CHANNEL_ID env var.'
        ),
      limit: z.number().int().min(1).max(30).default(15).describe('Max videos to return (1-30).'),
      order: z
        .enum(['date', 'viewCount'])
        .default('date')
        .describe('Sort order: most recent (date) or highest views (viewCount).'),
      shorts_only: z
        .boolean()
        .default(true)
        .describe('When true, only return Shorts (<= 61 seconds).'),
    },
    async ({ channel_id, limit, order, shorts_only }) => {
      try {
        const ref = (channel_id || getOwnYouTubeChannelId() || 'mine').trim();
        const data = await getChannelVideos({
          channelRef: ref,
          limit,
          order,
          shortsOnly: shorts_only,
        });
        return okJson(data);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    'search_youtube_videos',
    'Search YouTube for competitor or niche football trivia/quiz Shorts and videos, enriched with full view, like, comment, and engagement statistics.',
    {
      query: z
        .string()
        .min(1)
        .describe(
          'Search query, e.g. "guess the footballer shorts" or "football career path quiz".'
        ),
      max_results: z
        .number()
        .int()
        .min(1)
        .max(25)
        .default(12)
        .describe('Max videos to return (1-25).'),
      order: z
        .enum(['viewCount', 'relevance', 'date'])
        .default('viewCount')
        .describe('Sort order for search results.'),
      video_duration: z
        .enum(['short', 'medium', 'any'])
        .default('short')
        .describe('Filter by duration ("short" targets Shorts/under-4m videos).'),
      published_after: z
        .string()
        .optional()
        .describe('Optional RFC 3339 timestamp filter, e.g. "2026-11-01T00:00:00Z".'),
      relevance_language: z
        .string()
        .optional()
        .describe('Optional ISO 639-1 language code, e.g. "en" or "es".'),
      region_code: z
        .string()
        .optional()
        .describe('Optional ISO 3166-1 alpha-2 country code, e.g. "GB", "US", "ES".'),
    },
    async ({
      query,
      max_results,
      order,
      video_duration,
      published_after,
      relevance_language,
      region_code,
    }) => {
      try {
        const data = await searchYouTubeVideos({
          query,
          maxResults: max_results,
          order,
          videoDuration: video_duration,
          publishedAfter: published_after || '',
          relevanceLanguage: relevance_language || '',
          regionCode: region_code || '',
        });
        return okJson(data);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    'get_youtube_channel_videos',
    'Inspect any competitor YouTube channel by @handle, channel URL, or UC... channel ID, returning channel stats and recent or top-performing Shorts/videos.',
    {
      channel: z
        .string()
        .min(1)
        .describe('Competitor YouTube @handle, channel URL, or UC... channel ID.'),
      limit: z.number().int().min(1).max(30).default(12).describe('Max videos to return.'),
      order: z
        .enum(['date', 'viewCount'])
        .default('viewCount')
        .describe('Sort order: viewCount (top hits) or date (latest).'),
      shorts_only: z
        .boolean()
        .default(true)
        .describe('When true, filter to Shorts (<= 61 seconds).'),
    },
    async ({ channel, limit, order, shorts_only }) => {
      try {
        const data = await getChannelVideos({
          channelRef: channel,
          limit,
          order,
          shortsOnly: shorts_only,
        });
        return okJson(data);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    'get_youtube_video_details',
    'Fetch full metadata, tags, engagement metrics, and top viewer comments for any YouTube video or Short (own or competitor).',
    {
      video: z.string().min(1).describe('YouTube video ID, /shorts/ URL, or watch URL.'),
      include_comments: z
        .boolean()
        .default(true)
        .describe('Whether to fetch top relevant viewer comments.'),
      max_comments: z.number().int().min(1).max(50).default(20).describe('Max comments to return.'),
    },
    async ({ video, include_comments, max_comments }) => {
      try {
        const data = await getVideoDetailsAndComments({
          videoRef: video,
          includeComments: include_comments,
          maxComments: max_comments,
        });
        return okJson(data);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    'get_youtube_transcript',
    'Extract timestamped captions/transcript for a YouTube video or Short (when captions are enabled).',
    {
      video: z.string().min(1).describe('YouTube video ID or URL.'),
      lang: z.string().default('en').describe('Preferred caption language code (e.g. "en", "es").'),
    },
    async ({ video, lang }) => {
      try {
        const data = await getYouTubeTranscript({ videoRef: video, lang });
        return okJson(data);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    'watch_youtube_video',
    'Visually and audibly watch any public YouTube video or Short using Gemini multimodal video understanding to break down the 0-3s hook, visual layout, typography, pacing, audio/SFX, CTA, and Playmaker implementation ideas.',
    {
      video: z.string().min(1).describe('YouTube video ID, /shorts/ URL, or watch URL.'),
      focus: z
        .string()
        .optional()
        .describe(
          'Optional focus area, e.g. "0-3s hook and visual typography" or "answer reveal pacing and comment bait".'
        ),
      extra_prompt: z
        .string()
        .optional()
        .describe('Optional specific questions to answer while watching the video.'),
    },
    async ({ video, focus, extra_prompt }) => {
      try {
        const videoId = extractYouTubeVideoId(video);
        if (!videoId) {
          throw new Error(`Could not extract a YouTube video ID from "${video}".`);
        }
        const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
        const result = await analyzeYouTubeVideo({
          videoUrl: watchUrl,
          focus: focus || '',
          extraPrompt: extra_prompt || '',
        });
        return okJson({ video_id: videoId, ...result });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  return server;
}

export function createInstagramMcpServer() {
  const server = new McpServer({
    name: 'playmaker-instagram-mcp',
    version: '1.0.0',
  });

  server.tool(
    'list_my_instagram_reels',
    "List Playmaker's own Instagram Reels with captions, likes, comments, permalinks, media_url, and Reels insights (views/plays, reach, saves, shares, avg watch time).",
    {
      limit: z.number().int().min(1).max(30).default(15).describe('Max Reels to return (1-30).'),
      reels_only: z
        .boolean()
        .default(true)
        .describe('When true, filter to Reels/Video media only.'),
      include_insights: z
        .boolean()
        .default(true)
        .describe('Fetch Meta Graph API Reels insights (views, reach, saved, shares, watch time).'),
    },
    async ({ limit, reels_only, include_insights }) => {
      try {
        const data = await listMyInstagramReels({
          limit,
          reelsOnly: reels_only,
          includeInsights: include_insights,
        });
        return okJson(data);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    'get_instagram_media_comments',
    "Fetch recent viewer comments and replies on one of Playmaker's own Instagram Reels.",
    {
      media_id: z
        .string()
        .regex(
          INSTAGRAM_NUMERIC_ID_RE,
          'media_id must be a numeric Instagram media ID (1-32 digits).'
        )
        .describe('Instagram media ID from list_my_instagram_reels.'),
      limit: z.number().int().min(1).max(50).default(25).describe('Max comments to return.'),
    },
    async ({ media_id, limit }) => {
      try {
        const data = await getInstagramMediaComments({ mediaId: media_id, limit });
        return okJson(data);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    'inspect_competitor_instagram',
    'Inspect any public competitor Instagram Business/Creator account via Meta Business Discovery: profile metrics plus recent Reels/videos sorted by engagement, including captions, likes, comments, and media_url when available.',
    {
      username: z
        .string()
        .regex(
          INSTAGRAM_HANDLE_INPUT_RE,
          'username must be a valid Instagram handle (1-30 characters: letters, digits, ".", "_", optional leading "@").'
        )
        .describe('Public competitor Instagram Business/Creator handle (with or without @).'),
      limit: z.number().int().min(1).max(25).default(12).describe('Max Reels to return.'),
      reels_only: z
        .boolean()
        .default(true)
        .describe('When true, filter to Reels/Video posts only.'),
    },
    async ({ username, limit, reels_only }) => {
      try {
        const data = await inspectCompetitorInstagram({
          username,
          limit,
          reelsOnly: reels_only,
        });
        return okJson(data);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    'list_tracked_instagram_competitors',
    'Batch-inspect multiple competitor Instagram Business/Creator accounts and return their top-performing Reels ranked by engagement per 1k followers.',
    {
      usernames: z
        .array(
          z
            .string()
            .regex(
              INSTAGRAM_HANDLE_INPUT_RE,
              'Each username must be a valid Instagram handle (1-30 characters: letters, digits, ".", "_", optional leading "@").'
            )
        )
        .optional()
        .describe(
          'Optional list of Instagram handles to inspect. Falls back to INSTAGRAM_COMPETITOR_HANDLES env var.'
        ),
      limit_per_account: z
        .number()
        .int()
        .min(1)
        .max(15)
        .default(6)
        .describe('Max Reels to fetch per competitor account.'),
      reels_only: z
        .boolean()
        .default(true)
        .describe('When true, filter to Reels/Video posts only.'),
    },
    async ({ usernames, limit_per_account, reels_only }) => {
      try {
        const data = await listTrackedInstagramCompetitors({
          usernames: usernames || [],
          limitPerAccount: limit_per_account,
          reelsOnly: reels_only,
        });
        return okJson(data);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    'watch_instagram_reel',
    'Visually and audibly watch an Instagram Reel (own or competitor) using Gemini multimodal video understanding. Pass either own_media_id (auto-fetches a fresh media_url) or a fresh direct media_url from inspect_competitor_instagram / list_my_instagram_reels.',
    {
      own_media_id: z
        .string()
        .regex(
          INSTAGRAM_NUMERIC_ID_RE,
          'own_media_id must be a numeric Instagram media ID (1-32 digits).'
        )
        .optional()
        .describe('Optional Instagram media ID of your own Reel to auto-fetch a fresh media_url.'),
      media_url: z
        .string()
        .url()
        .optional()
        .describe(
          'Direct MP4 media_url returned by list_my_instagram_reels or inspect_competitor_instagram.'
        ),
      focus: z
        .string()
        .optional()
        .describe('Optional focus area, e.g. "0-3s hook, captions, and visual pacing".'),
      extra_prompt: z
        .string()
        .optional()
        .describe('Optional specific questions to answer while watching the Reel.'),
    },
    async ({ own_media_id, media_url, focus, extra_prompt }) => {
      try {
        let resolvedUrl = (media_url || '').trim();
        let caption = '';
        if (!resolvedUrl && own_media_id) {
          const media = await getInstagramMediaById(own_media_id);
          resolvedUrl = media.media_url || '';
          caption = media.caption || '';
        }
        if (!resolvedUrl) {
          throw new Error(
            'Provide either `media_url` (from list_my_instagram_reels / inspect_competitor_instagram) or `own_media_id`.'
          );
        }
        const result = await analyzeDirectVideoUrl({
          videoUrl: resolvedUrl,
          platform: 'Instagram',
          focus: focus || '',
          extraPrompt: extra_prompt || '',
        });
        return okJson({
          ...(own_media_id ? { media_id: own_media_id } : {}),
          ...(caption ? { caption_preview: caption.slice(0, 300) } : {}),
          ...result,
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    'get_youtube_video_retention',
    'Fetch YouTube Analytics API v2 watch-time and retention metrics (averageViewDuration, averageViewPercentage, views, subscribersGained) for a Playmaker video or top recent videos.',
    {
      video_id: z
        .string()
        .optional()
        .describe('Optional YouTube video ID or URL. Omit for top 15 channel videos.'),
      start_date: z
        .string()
        .optional()
        .describe('Optional YYYY-MM-DD start date (default 28d ago).'),
      end_date: z.string().optional().describe('Optional YYYY-MM-DD end date (default today).'),
    },
    async ({ video_id, start_date, end_date }) => {
      try {
        const res = await getYouTubeVideoRetention({
          videoId: video_id || '',
          startDate: start_date || '',
          endDate: end_date || '',
        });
        return okJson(res);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    'get_tiktok_profile_stats',
    'Fetch Playmaker TikTok profile stats (followers, total likes, video count) via TikTok Display API v2.',
    {},
    async () => {
      try {
        return okJson(await getTikTokProfileStats());
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    'list_tiktok_videos',
    'List recent Playmaker TikTok videos with view, like, comment, share counts and engagement rates via TikTok Display API v2.',
    {
      max_count: z
        .number()
        .int()
        .min(1)
        .max(20)
        .default(15)
        .describe('Max videos to return (1-20).'),
      cursor: z.number().int().min(0).default(0).describe('Optional pagination cursor.'),
    },
    async ({ max_count, cursor }) => {
      try {
        return okJson(await listTikTokVideos({ maxCount: max_count, cursor }));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  return server;
}
