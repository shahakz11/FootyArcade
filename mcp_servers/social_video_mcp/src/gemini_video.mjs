import { GoogleGenAI } from '@google/genai';
import { readResponseBytesWithLimit, safeFetch, validateOutboundUrl } from './safe_fetch.mjs';

const DEFAULT_GEMINI_VIDEO_MODELS = [
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-3-flash-preview',
  'gemini-helium',
];
export const MAX_INLINE_VIDEO_BYTES = 18 * 1024 * 1024;
const INSTAGRAM_MEDIA_ALLOWED_HOSTS = ['*.cdninstagram.com', '*.fbcdn.net'];
const VIDEO_DOWNLOAD_TIMEOUT_MS = 30_000;

export function getGeminiVideoModels() {
  const listRaw = (process.env.GEMINI_VIDEO_MODELS || '').trim();
  if (listRaw) {
    const parsed = listRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parsed.length > 0) return [...new Set(parsed)];
  }
  const single = (process.env.GEMINI_VIDEO_MODEL || '').trim();
  if (single) {
    return [single, ...DEFAULT_GEMINI_VIDEO_MODELS.filter((m) => m !== single)];
  }
  return [...DEFAULT_GEMINI_VIDEO_MODELS];
}

export function isRetryableVideoModelError(err) {
  const status = err?.status ?? err?.statusCode ?? err?.code;
  if (status === 429 || status === 404 || status === 503) return true;
  const msg = String(err?.message || err || '');
  return /\b(?:429|404|503|RESOURCE_EXHAUSTED|NOT_FOUND|quota|plan\s+and\s+billing\s+details)\b/i.test(
    msg
  );
}

export async function runVideoInteractionWithFallback(
  client,
  input,
  models = getGeminiVideoModels()
) {
  let lastError = null;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    try {
      const interaction = await client.interactions.create({ model, input });
      return { model, interaction };
    } catch (err) {
      lastError = err;
      if (i < models.length - 1 && isRetryableVideoModelError(err)) {
        continue;
      }
      throw err;
    }
  }
  throw lastError || new Error('All Gemini video models failed.');
}

export function getGeminiApiKey() {
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
}

export function buildVideoAnalysisPrompt({ platform, focus, extraPrompt }) {
  const focusLine = focus
    ? `Primary analysis focus: ${focus}.`
    : 'Primary analysis focus: full creative teardown (hook, pacing, visual design, audio/SFX, retention mechanics, CTA, and Playmaker implementation ideas).';

  const baseInstructions = [
    `You are analyzing a ${platform} short-form football/sports video for Playmaker (https://playmaker.best), a daily football trivia & arcade web app with automated Python/FFmpeg and Remotion video renderers.`,
    focusLine,
    '',
    'Return a crisp, structured Markdown breakdown with timestamps (MM:SS):',
    '1. **0:00–0:03 Hook**: Exact opening visual frame, on-screen text, and spoken/audio hook. Why would a viewer stop scrolling?',
    '2. **Visual Layout & Typography**: Font weight/style, color contrast, card/badge layout, safe-zone placement (avoiding Shorts/Reels UI overlays), progress bars/timers, and animations.',
    '3. **Pacing & Structure**: Scene-by-scene timeline with timestamps, cut rhythm, clue reveal cadence, and payoff/answer reveal timing.',
    '4. **Audio & Engagement Mechanics**: Voiceover vs. text-only, music energy, SFX on reveals, comment-bait or debate trigger, loopability.',
    '5. **CTA & Conversion**: How (and when) the video drives comments, follows, or site visits.',
    '6. **Actionable Playmaker Takeaways**: 3–5 concrete, implementable changes we can make in our video pipeline (video_engine/ Remotion compositions, render_*_short.py scripts, scripts/video_copy_i18n.py, scripts/social_config.py, or game UI).',
  ];

  if (extraPrompt && extraPrompt.trim()) {
    baseInstructions.push('', 'Additional specific questions:', extraPrompt.trim());
  }

  return baseInstructions.join('\n');
}

export async function analyzeYouTubeVideo({ videoUrl, focus = '', extraPrompt = '' }) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the MCP server. Set GEMINI_API_KEY to enable multimodal video viewing.'
    );
  }

  const client = new GoogleGenAI({ apiKey });
  const prompt = buildVideoAnalysisPrompt({
    platform: 'YouTube',
    focus,
    extraPrompt,
  });

  const { model, interaction } = await runVideoInteractionWithFallback(client, [
    { type: 'text', text: prompt },
    { type: 'video', uri: videoUrl },
  ]);

  return {
    model,
    video_url: videoUrl,
    analysis: interaction.output_text || '',
  };
}

export async function analyzeDirectVideoUrl({
  videoUrl,
  platform = 'Instagram',
  focus = '',
  extraPrompt = '',
  fetchImpl = fetch,
  lookupImpl = undefined,
  timeoutMs = VIDEO_DOWNLOAD_TIMEOUT_MS,
}) {
  validateOutboundUrl(videoUrl, {
    allowedHosts: INSTAGRAM_MEDIA_ALLOWED_HOSTS,
    label: 'media_url',
  });

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the MCP server. Set GEMINI_API_KEY to enable multimodal video viewing.'
    );
  }

  const response = await safeFetch(videoUrl, {
    allowedHosts: INSTAGRAM_MEDIA_ALLOWED_HOSTS,
    label: 'media_url',
    maxRedirects: 3,
    timeoutMs,
    fetchImpl,
    ...(lookupImpl ? { lookupImpl } : {}),
    headers: { 'User-Agent': 'PlaymakerSocialMCP/1.0' },
  });
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {});
    throw new Error(
      'Failed to download video media from Instagram CDN. Instagram media_url links expire quickly; re-fetch the reel metadata to get a fresh media_url.'
    );
  }

  const videoBuffer = await readResponseBytesWithLimit(response, MAX_INLINE_VIDEO_BYTES);
  if (videoBuffer.byteLength === 0) {
    throw new Error('Downloaded video file was empty.');
  }

  const contentType = (response.headers.get('content-type') || 'video/mp4').split(';')[0].trim();
  const mimeType = contentType.startsWith('video/') ? contentType : 'video/mp4';
  const base64Video = videoBuffer.toString('base64');

  const client = new GoogleGenAI({ apiKey });
  const prompt = buildVideoAnalysisPrompt({
    platform,
    focus,
    extraPrompt,
  });

  const { model, interaction } = await runVideoInteractionWithFallback(client, [
    { type: 'text', text: prompt },
    { type: 'video', data: base64Video, mime_type: mimeType },
  ]);

  return {
    model,
    bytes_analyzed: videoBuffer.byteLength,
    mime_type: mimeType,
    analysis: interaction.output_text || '',
  };
}
