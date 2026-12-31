/**
 * Zero-dependency unit tests for TikTok Display API v2 & YouTube Analytics retention MCP helpers.
 */
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

async function runTests() {
  console.log('Running Social Video MCP TikTok & YouTube retention telemetry tests...');

  const tiktokMod = await import(
    pathToFileURL(path.join(ROOT, 'mcp_servers/social_video_mcp/src/tiktok_client.mjs')).href
  );
  const ytMod = await import(
    pathToFileURL(path.join(ROOT, 'mcp_servers/social_video_mcp/src/youtube_client.mjs')).href
  );

  // 1. TikTok unconfigured returns clear diagnostic
  {
    const res = await tiktokMod.getTikTokProfileStats({ env: {} });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.configured, false);
    assert(res.error.includes('user.info.stats'));
  }

  // 2. TikTok profile stats & video list with mocked API
  {
    const env = {
      TIKTOK_CONFIG: JSON.stringify({ access_token: 'tt-tok-123', open_id: 'open-1' }),
    };
    const profileRes = await tiktokMod.getTikTokProfileStats({
      env,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: {
              user: {
                open_id: 'open-1',
                username: 'playmaker.best',
                display_name: 'Playmaker',
                follower_count: 420,
                likes_count: 9800,
                video_count: 53,
              },
            },
            error: { code: 'ok' },
          }),
          { status: 200 }
        ),
    });
    assert.strictEqual(profileRes.ok, true);
    assert.strictEqual(profileRes.profile.username, 'playmaker.best');
    assert.strictEqual(profileRes.profile.video_count, 53);

    const listRes = await tiktokMod.listTikTokVideos({
      env,
      maxCount: 5,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: {
              has_more: false,
              cursor: 0,
              videos: [
                {
                  id: 'vid-1',
                  title: 'Guess the footballer',
                  view_count: 1000,
                  like_count: 80,
                  comment_count: 10,
                  share_count: 10,
                  duration: 28,
                },
              ],
            },
            error: { code: 'ok' },
          }),
          { status: 200 }
        ),
    });
    assert.strictEqual(listRes.ok, true);
    assert.strictEqual(listRes.count, 1);
    assert.strictEqual(listRes.videos[0].engagement_rate_pct, 10);

    // Scope missing error surfaces cleanly
    const scopeErr = await tiktokMod.getTikTokProfileStats({
      env,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            error: { code: 'scope_not_authorized', message: 'Missing user.info.stats scope' },
          }),
          { status: 403 }
        ),
    });
    assert.strictEqual(scopeErr.ok, false);
    assert.strictEqual(scopeErr.scope_missing, true);
    console.log('  ✓ TikTok Display API v2 profile, videos, and scope diagnostics verified');
  }

  // 3. YouTube Analytics retention helper with mocked OAuth token & API
  {
    const prevToken = process.env.YOUTUBE_TOKEN_JSON;
    process.env.YOUTUBE_TOKEN_JSON = JSON.stringify({ token: 'ya29.mock-token' });
    try {
      const okRes = await ytMod.getYouTubeVideoRetention({
        videoId: 'dQw4w9WgXcQ',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              columnHeaders: [
                { name: 'views' },
                { name: 'averageViewDuration' },
                { name: 'averageViewPercentage' },
              ],
              rows: [[1500, 24.5, 81.2]],
            }),
            { status: 200 }
          ),
      });
      assert.strictEqual(okRes.ok, true);
      assert.strictEqual(okRes.video_id, 'dQw4w9WgXcQ');
      assert.strictEqual(okRes.rows[0].averageViewPercentage, 81.2);

      const forbiddenRes = await ytMod.getYouTubeVideoRetention({
        videoId: 'dQw4w9WgXcQ',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: { message: 'Request had insufficient authentication scopes.' },
            }),
            { status: 403 }
          ),
      });
      assert.strictEqual(forbiddenRes.ok, false);
      assert.strictEqual(forbiddenRes.scope_missing, true);
      assert.strictEqual(
        forbiddenRes.required_scope,
        'https://www.googleapis.com/auth/yt-analytics.readonly'
      );
      console.log('  ✓ YouTube Analytics v2 retention metrics & scope diagnostics verified');
    } finally {
      if (prevToken === undefined) {
        delete process.env.YOUTUBE_TOKEN_JSON;
      } else {
        process.env.YOUTUBE_TOKEN_JSON = prevToken;
      }
    }
  }

  console.log('\n✅ All Social Video MCP telemetry tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Social Video MCP telemetry tests failed:', err);
  process.exit(1);
});
