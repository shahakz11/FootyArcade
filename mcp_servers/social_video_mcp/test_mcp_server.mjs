import assert from 'node:assert/strict';
import test from 'node:test';
import { buildVideoAnalysisPrompt, runVideoInteractionWithFallback } from './src/gemini_video.mjs';
import {
  fetchMediaInsights,
  getInstagramMediaById,
  getInstagramMediaComments,
  graphFetch,
  inspectCompetitorInstagram,
  listTrackedInstagramCompetitors,
} from './src/instagram_client.mjs';
import { createAppServer } from './src/server.mjs';
import { extractYouTubeVideoId, parseIsoDurationSeconds } from './src/youtube_client.mjs';

async function startTestServer() {
  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

async function rpcPost(url, body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Non-JSON response
  }
  return { status: res.status, json, text };
}

test('YouTube URL extraction and ISO duration parsing', () => {
  assert.equal(extractYouTubeVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(
    extractYouTubeVideoId('https://www.youtube.com/shorts/9hE5-98ZeCg?feature=share'),
    '9hE5-98ZeCg'
  );
  assert.equal(extractYouTubeVideoId('https://youtu.be/9hE5-98ZeCg'), '9hE5-98ZeCg');
  assert.equal(
    extractYouTubeVideoId('https://www.youtube.com/watch?v=9hE5-98ZeCg&t=5s'),
    '9hE5-98ZeCg'
  );
  assert.equal(parseIsoDurationSeconds('PT45S'), 45);
  assert.equal(parseIsoDurationSeconds('PT1M2S'), 62);
  assert.equal(parseIsoDurationSeconds('PT1H2M3S'), 3723);
});

test('Gemini video analysis prompt includes Playmaker context and focus', () => {
  const prompt = buildVideoAnalysisPrompt({
    platform: 'YouTube',
    focus: '0-3s hook',
    extraPrompt: 'Check caption safe zones',
  });
  assert.match(prompt, /Playmaker/);
  assert.match(prompt, /0-3s hook/);
  assert.match(prompt, /Check caption safe zones/);
});

test('Gemini video interaction falls back across models on quota errors', async () => {
  const attempted = [];
  const fakeClient = {
    interactions: {
      async create({ model }) {
        attempted.push(model);
        if (model === 'model-a') {
          const err = new Error('HTTP 429 RESOURCE_EXHAUSTED');
          err.status = 429;
          throw err;
        }
        return { output_text: 'ok-analysis' };
      },
    },
  };
  const res = await runVideoInteractionWithFallback(fakeClient, [], ['model-a', 'model-b']);
  assert.deepEqual(attempted, ['model-a', 'model-b']);
  assert.equal(res.model, 'model-b');
  assert.equal(res.interaction.output_text, 'ok-analysis');
});

test('HTTP server health, Bearer auth, and MCP tools/list for YouTube and Instagram', async () => {
  const prevToken = process.env.MCP_AUTH_TOKEN;
  process.env.MCP_AUTH_TOKEN = 'test-secret-token';
  const { server, baseUrl } = await startTestServer();

  try {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.configured.auth_enabled, true);

    const unauth = await rpcPost(`${baseUrl}/youtube/mcp`, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    });
    assert.equal(unauth.status, 401);

    const ytToolsRes = await rpcPost(
      `${baseUrl}/youtube/mcp`,
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { Authorization: 'Bearer test-secret-token' }
    );
    assert.equal(ytToolsRes.status, 200);
    const ytToolNames = (ytToolsRes.json?.result?.tools || []).map((t) => t.name);
    for (const expected of [
      'list_my_youtube_videos',
      'search_youtube_videos',
      'get_youtube_channel_videos',
      'get_youtube_video_details',
      'get_youtube_transcript',
      'watch_youtube_video',
    ]) {
      assert.ok(ytToolNames.includes(expected), `Missing YouTube MCP tool: ${expected}`);
    }

    const igToolsRes = await rpcPost(
      `${baseUrl}/instagram/mcp`,
      { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} },
      { 'X-API-Key': 'test-secret-token' }
    );
    assert.equal(igToolsRes.status, 200);
    const igToolNames = (igToolsRes.json?.result?.tools || []).map((t) => t.name);
    for (const expected of [
      'list_my_instagram_reels',
      'get_instagram_media_comments',
      'inspect_competitor_instagram',
      'list_tracked_instagram_competitors',
      'watch_instagram_reel',
    ]) {
      assert.ok(igToolNames.includes(expected), `Missing Instagram MCP tool: ${expected}`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (prevToken === undefined) delete process.env.MCP_AUTH_TOKEN;
    else process.env.MCP_AUTH_TOKEN = prevToken;
  }
});

test('Instagram client rejects unsafe media IDs, handles, and Graph API paths before fetch', async () => {
  const prevAccessToken = process.env.INSTAGRAM_ACCESS_TOKEN;
  const prevUserId = process.env.INSTAGRAM_USER_ID;
  process.env.INSTAGRAM_ACCESS_TOKEN = 'test-ig-token';
  process.env.INSTAGRAM_USER_ID = '17841400000000001';

  let fetchCalls = 0;
  const failOnFetch = async (url) => {
    fetchCalls += 1;
    throw new Error(`Unexpected outbound fetch: ${url}`);
  };

  try {
    const traversalId = '../v21.0/inert_target?probe=canary#';
    await assert.rejects(
      () => getInstagramMediaById(traversalId, failOnFetch),
      /Invalid Instagram media_id/
    );
    await assert.rejects(
      () => getInstagramMediaComments({ mediaId: traversalId, limit: 5 }, failOnFetch),
      /Invalid Instagram media_id/
    );
    await assert.rejects(
      () => fetchMediaInsights(traversalId, failOnFetch),
      /Invalid Instagram media_id/
    );

    await assert.rejects(
      () =>
        inspectCompetitorInstagram(
          { username: 'a){id},inert_field,ignored(', limit: 5 },
          failOnFetch
        ),
      /Invalid Instagram username/
    );
    await assert.rejects(
      () => inspectCompetitorInstagram({ username: '@@playmaker.app', limit: 5 }, failOnFetch),
      /Invalid Instagram username/
    );

    for (const unsafePath of [
      '',
      '///',
      '../v21.0/inert_target',
      '17895695668004550/./comments',
      '17895695668004550/comments?probe=canary',
      '17895695668004550#fragment',
      '17895695668004550/%2e%2e/comments',
      '17895695668004550\\comments',
      '17895695668004550 comments',
    ]) {
      await assert.rejects(
        () => graphFetch(unsafePath, {}, failOnFetch),
        /Invalid Instagram Graph API path/
      );
    }

    process.env.INSTAGRAM_USER_ID = '../12345';
    await assert.rejects(
      () => inspectCompetitorInstagram({ username: '@playmaker.app', limit: 5 }, failOnFetch),
      /Invalid Instagram INSTAGRAM_USER_ID/
    );

    assert.equal(fetchCalls, 0);
  } finally {
    if (prevAccessToken === undefined) delete process.env.INSTAGRAM_ACCESS_TOKEN;
    else process.env.INSTAGRAM_ACCESS_TOKEN = prevAccessToken;
    if (prevUserId === undefined) delete process.env.INSTAGRAM_USER_ID;
    else process.env.INSTAGRAM_USER_ID = prevUserId;
  }
});

test('Instagram client allows valid IDs and handles and isolates invalid handles in batch mode', async () => {
  const prevAccessToken = process.env.INSTAGRAM_ACCESS_TOKEN;
  const prevUserId = process.env.INSTAGRAM_USER_ID;
  process.env.INSTAGRAM_ACCESS_TOKEN = 'test-ig-token';
  process.env.INSTAGRAM_USER_ID = '17841400000000001';

  const requestedUrls = [];
  const mockFetch = async (rawUrl) => {
    requestedUrls.push(rawUrl);
    const parsed = new URL(rawUrl);
    if (parsed.pathname.endsWith('/17895695668004550/comments')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [{ id: '1', username: 'fan_1', text: 'Great quiz!', like_count: 3 }],
        }),
      };
    }
    const fields = parsed.searchParams.get('fields') || '';
    const match = fields.match(/^business_discovery\.username\(([^)]+)\)/);
    const username = match ? match[1] : 'unknown';
    return {
      ok: true,
      status: 200,
      json: async () => ({
        business_discovery: {
          username,
          name: username,
          biography: 'Football trivia',
          followers_count: 10000,
          media_count: 50,
          media: {
            data: [
              {
                id: '17895695668004550',
                media_type: 'VIDEO',
                media_product_type: 'REELS',
                like_count: 250,
                comments_count: 20,
                caption: 'Guess the footballer',
              },
            ],
          },
        },
      }),
    };
  };

  try {
    const comments = await getInstagramMediaComments(
      { mediaId: '17895695668004550', limit: 5 },
      mockFetch
    );
    assert.equal(comments.media_id, '17895695668004550');
    assert.equal(comments.count, 1);

    const batch = await listTrackedInstagramCompetitors(
      {
        usernames: ['  @playmaker.app  ', 'a){id},inert_field,ignored(', 'footy_quiz_1'],
        limitPerAccount: 3,
      },
      mockFetch
    );
    assert.equal(batch.accounts_inspected, 2);
    assert.deepEqual(
      batch.accounts.map((a) => a.username),
      ['playmaker.app', 'footy_quiz_1']
    );
    assert.equal(batch.errors.length, 1);
    assert.equal(batch.errors[0].username, 'a){id},inert_field,ignored(');
    assert.match(batch.errors[0].error, /Invalid Instagram username/);

    assert.equal(requestedUrls.length, 3);
    for (const rawUrl of requestedUrls) {
      const parsed = new URL(rawUrl);
      assert.equal(parsed.origin, 'https://graph.facebook.com');
      assert.ok(parsed.pathname.startsWith('/v21.0/'));
    }
  } finally {
    if (prevAccessToken === undefined) delete process.env.INSTAGRAM_ACCESS_TOKEN;
    else process.env.INSTAGRAM_ACCESS_TOKEN = prevAccessToken;
    if (prevUserId === undefined) delete process.env.INSTAGRAM_USER_ID;
    else process.env.INSTAGRAM_USER_ID = prevUserId;
  }
});

test('POST /instagram/mcp rejects traversal IDs and field-injection handles before any Graph API fetch', async () => {
  const prevAuthToken = process.env.MCP_AUTH_TOKEN;
  const prevAccessToken = process.env.INSTAGRAM_ACCESS_TOKEN;
  const prevUserId = process.env.INSTAGRAM_USER_ID;
  const originalFetch = globalThis.fetch;

  process.env.MCP_AUTH_TOKEN = 'test-secret-token';
  process.env.INSTAGRAM_ACCESS_TOKEN = 'test-ig-token';
  process.env.INSTAGRAM_USER_ID = '17841400000000001';

  const graphFetchUrls = [];
  globalThis.fetch = async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input?.url || '';
    if (rawUrl.includes('graph.facebook.com')) {
      graphFetchUrls.push(rawUrl);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [],
          business_discovery: {
            username: 'playmaker.app',
            followers_count: 1000,
            media_count: 10,
            media: { data: [] },
          },
        }),
      };
    }
    return originalFetch(input, init);
  };

  const { server, baseUrl } = await startTestServer();
  const callInstagramTool = (id, name, args) =>
    rpcPost(
      `${baseUrl}/instagram/mcp`,
      {
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name, arguments: args },
      },
      { Authorization: 'Bearer test-secret-token' }
    );

  try {
    const traversalComments = await callInstagramTool(1, 'get_instagram_media_comments', {
      media_id: '../v21.0/inert_target?probe=canary#',
      limit: 5,
    });
    assert.equal(traversalComments.status, 200);
    assert.ok(
      traversalComments.json?.error || traversalComments.json?.result?.isError,
      'Expected get_instagram_media_comments traversal payload to be rejected'
    );

    const traversalWatch = await callInstagramTool(2, 'watch_instagram_reel', {
      own_media_id: '../v21.0/inert_target?probe=canary#',
    });
    assert.equal(traversalWatch.status, 200);
    assert.ok(
      traversalWatch.json?.error || traversalWatch.json?.result?.isError,
      'Expected watch_instagram_reel traversal payload to be rejected'
    );

    const injectedCompetitor = await callInstagramTool(3, 'inspect_competitor_instagram', {
      username: 'a){id},inert_field,ignored(',
      limit: 5,
    });
    assert.equal(injectedCompetitor.status, 200);
    assert.ok(
      injectedCompetitor.json?.error || injectedCompetitor.json?.result?.isError,
      'Expected inspect_competitor_instagram field-injection payload to be rejected'
    );

    const injectedBatch = await callInstagramTool(4, 'list_tracked_instagram_competitors', {
      usernames: ['@playmaker.app', 'a){id},inert_field,ignored('],
    });
    assert.equal(injectedBatch.status, 200);
    assert.ok(
      injectedBatch.json?.error || injectedBatch.json?.result?.isError,
      'Expected list_tracked_instagram_competitors invalid handle to be rejected'
    );

    assert.equal(
      graphFetchUrls.length,
      0,
      `Expected zero graph.facebook.com fetches for invalid inputs, got: ${graphFetchUrls.join(', ')}`
    );

    const validComments = await callInstagramTool(5, 'get_instagram_media_comments', {
      media_id: '17895695668004550',
      limit: 5,
    });
    assert.equal(validComments.status, 200);
    assert.equal(validComments.json?.error, undefined);
    assert.equal(validComments.json?.result?.isError, undefined);

    const validCompetitor = await callInstagramTool(6, 'inspect_competitor_instagram', {
      username: '  @playmaker.app  ',
      limit: 5,
    });
    assert.equal(validCompetitor.status, 200);
    assert.equal(validCompetitor.json?.error, undefined);
    assert.equal(validCompetitor.json?.result?.isError, undefined);

    assert.equal(graphFetchUrls.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise((resolve) => server.close(resolve));
    if (prevAuthToken === undefined) delete process.env.MCP_AUTH_TOKEN;
    else process.env.MCP_AUTH_TOKEN = prevAuthToken;
    if (prevAccessToken === undefined) delete process.env.INSTAGRAM_ACCESS_TOKEN;
    else process.env.INSTAGRAM_ACCESS_TOKEN = prevAccessToken;
    if (prevUserId === undefined) delete process.env.INSTAGRAM_USER_ID;
    else process.env.INSTAGRAM_USER_ID = prevUserId;
  }
});
