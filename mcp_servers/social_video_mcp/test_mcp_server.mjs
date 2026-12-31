import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  MAX_INLINE_VIDEO_BYTES,
  analyzeDirectVideoUrl,
  buildVideoAnalysisPrompt,
  runVideoInteractionWithFallback,
} from './src/gemini_video.mjs';
import { isBlockedIpAddress, safeFetch } from './src/safe_fetch.mjs';
import {
  fetchMediaInsights,
  getInstagramMediaById,
  getInstagramMediaComments,
  graphFetch,
  inspectCompetitorInstagram,
  listTrackedInstagramCompetitors,
} from './src/instagram_client.mjs';
import {
  createAppServer,
  DEFAULT_MAX_BODY_BYTES,
  getMaxBodyBytes,
  isAuthorizedRequest,
  resolveStartupConfig,
} from './src/server.mjs';
import {
  extractYouTubeVideoId,
  getYouTubeTranscript,
  parseIsoDurationSeconds,
} from './src/youtube_client.mjs';

const SERVER_ENTRY_PATH = fileURLToPath(new URL('./src/server.mjs', import.meta.url));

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
    assert.equal(health.configured, undefined);

    const unauth = await rpcPost(`${baseUrl}/youtube/mcp`, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    });
    assert.equal(unauth.status, 401);

    const wrongToken = await rpcPost(
      `${baseUrl}/youtube/mcp`,
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      { Authorization: 'Bearer wrong-secret-token' }
    );
    assert.equal(wrongToken.status, 401);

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

test('isBlockedIpAddress blocks private, loopback, link-local, CGNAT, metadata, and IPv4-mapped IPv6 ranges', () => {
  const blocked = [
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '100.127.255.254',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '169.254.0.1',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'fe80::1%eth0',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    'not-an-ip',
  ];
  for (const ip of blocked) {
    assert.equal(isBlockedIpAddress(ip), true, `Expected ${ip} to be blocked`);
  }

  const allowed = [
    '8.8.8.8',
    '157.240.22.174',
    '100.63.255.255',
    '100.128.0.1',
    '172.15.255.255',
    '172.32.0.1',
    '2606:2800:220:1:248:1893:25c8:1946',
    '::ffff:157.240.22.174',
  ];
  for (const ip of allowed) {
    assert.equal(isBlockedIpAddress(ip), false, `Expected ${ip} to be allowed`);
  }
});

test('watch_instagram_reel via POST /instagram/mcp blocks loopback probe before connecting', async () => {
  const prevToken = process.env.MCP_AUTH_TOKEN;
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  process.env.MCP_AUTH_TOKEN = 'inert-local-mcp-token';
  process.env.GEMINI_API_KEY = 'dummy-gemini-key';

  const probeHits = [];
  const probeServer = http.createServer((req, res) => {
    probeHits.push(req.url);
    res.writeHead(418, { 'Content-Type': 'text/plain' });
    res.end('probe-hit');
  });
  await new Promise((resolve) => probeServer.listen(0, '127.0.0.1', resolve));
  const { port: probePort } = probeServer.address();

  const { server, baseUrl } = await startTestServer();
  try {
    const rpcRes = await rpcPost(
      `${baseUrl}/instagram/mcp`,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'watch_instagram_reel',
          arguments: { media_url: `http://127.0.0.1:${probePort}/redirect-hop` },
        },
      },
      { Authorization: 'Bearer inert-local-mcp-token' }
    );

    assert.equal(rpcRes.status, 200);
    assert.equal(probeHits.length, 0, 'Loopback probe server must never receive a request');
    assert.equal(rpcRes.json?.result?.isError, true);
    const errText = rpcRes.json?.result?.content?.[0]?.text || '';
    assert.match(errText, /Blocked media_url/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => probeServer.close(resolve));
    if (prevToken === undefined) delete process.env.MCP_AUTH_TOKEN;
    else process.env.MCP_AUTH_TOKEN = prevToken;
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
  }
});

test('analyzeDirectVideoUrl rejects http://, loopback, metadata, credentials, and non-CDN hosts', async () => {
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'dummy-gemini-key';
  let fetchCalled = 0;
  const fakeFetch = async () => {
    fetchCalled++;
    return new Response('should-not-fetch');
  };
  const publicLookup = async () => [{ address: '157.240.22.174', family: 4 }];

  const blockedUrls = [
    'http://scontent.cdninstagram.com/v/reel.mp4',
    'http://127.0.0.1/reel.mp4',
    'https://127.0.0.1/reel.mp4',
    'http://169.254.169.254/latest/meta-data/',
    'https://169.254.169.254/latest/meta-data/',
    'https://user:pass@scontent.cdninstagram.com/v/reel.mp4',
    'https://scontent.cdninstagram.com:8443/v/reel.mp4',
    'https://example.com/reel.mp4',
    'https://evilcdninstagram.com/reel.mp4',
    'https://cdninstagram.com.evil.com/reel.mp4',
  ];

  try {
    for (const url of blockedUrls) {
      await assert.rejects(
        () =>
          analyzeDirectVideoUrl({
            videoUrl: url,
            fetchImpl: fakeFetch,
            lookupImpl: publicLookup,
          }),
        /Blocked media_url/i,
        `Expected ${url} to be blocked`
      );
    }
    assert.equal(fetchCalled, 0, 'fetchImpl should not be called for blocked URLs');

    // Reject CDN hostname resolving to private/metadata/IPv4-mapped IPv6
    for (const badIp of [
      '127.0.0.1',
      '169.254.169.254',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
    ]) {
      await assert.rejects(
        () =>
          analyzeDirectVideoUrl({
            videoUrl: 'https://scontent.cdninstagram.com/v/reel.mp4',
            fetchImpl: fakeFetch,
            lookupImpl: async () => [{ address: badIp, family: badIp.includes(':') ? 6 : 4 }],
          }),
        /restricted IP address/i
      );
    }
    assert.equal(fetchCalled, 0);
  } finally {
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
  }
});

test('safeFetch and analyzeDirectVideoUrl validate redirect targets and enforce redirect cap', async () => {
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'dummy-gemini-key';

  try {
    // Redirect to private IP is blocked before second hop
    const visited = [];
    await assert.rejects(
      () =>
        analyzeDirectVideoUrl({
          videoUrl: 'https://scontent.cdninstagram.com/v/start.mp4',
          lookupImpl: async () => [{ address: '157.240.22.174', family: 4 }],
          fetchImpl: async (url, init) => {
            visited.push({ url, redirect: init.redirect, hasSignal: Boolean(init.signal) });
            return new Response(null, {
              status: 302,
              headers: { Location: 'http://127.0.0.1/internal-probe' },
            });
          },
        }),
      /Blocked media_url/i
    );
    assert.equal(visited.length, 1);
    assert.equal(visited[0].redirect, 'manual');
    assert.equal(visited[0].hasSignal, true);

    // Redirect to allowlisted CDN hostname that resolves to private IP is blocked
    const dnsHosts = [];
    await assert.rejects(
      () =>
        analyzeDirectVideoUrl({
          videoUrl: 'https://scontent.cdninstagram.com/v/start.mp4',
          lookupImpl: async (host) => {
            dnsHosts.push(host);
            if (host === 'video.fbcdn.net') return [{ address: '10.0.0.5', family: 4 }];
            return [{ address: '157.240.22.174', family: 4 }];
          },
          fetchImpl: async () =>
            new Response(null, {
              status: 302,
              headers: { Location: 'https://video.fbcdn.net/v/next.mp4' },
            }),
        }),
      /restricted IP address/i
    );
    assert.deepEqual(dnsHosts, ['scontent.cdninstagram.com', 'video.fbcdn.net']);

    // Relative Location header on allowlisted CDN host is followed cleanly
    const relVisited = [];
    const relRes = await safeFetch('https://scontent.cdninstagram.com/v/first.mp4', {
      allowedHosts: ['*.cdninstagram.com', '*.fbcdn.net'],
      lookupImpl: async () => [{ address: '157.240.22.174', family: 4 }],
      fetchImpl: async (url) => {
        relVisited.push(url);
        if (relVisited.length === 1) {
          return new Response(null, {
            status: 302,
            headers: { Location: '/v/second.mp4?token=1' },
          });
        }
        return new Response('ok', { status: 200 });
      },
    });
    assert.equal(relRes.status, 200);
    assert.deepEqual(relVisited, [
      'https://scontent.cdninstagram.com/v/first.mp4',
      'https://scontent.cdninstagram.com/v/second.mp4?token=1',
    ]);

    // Exceeding maxRedirects cap is rejected
    let hopCount = 0;
    await assert.rejects(
      () =>
        safeFetch('https://scontent.cdninstagram.com/v/hop-0.mp4', {
          allowedHosts: ['*.cdninstagram.com', '*.fbcdn.net'],
          maxRedirects: 3,
          lookupImpl: async () => [{ address: '157.240.22.174', family: 4 }],
          fetchImpl: async () => {
            hopCount++;
            return new Response(null, {
              status: 302,
              headers: { Location: `/v/hop-${hopCount}.mp4` },
            });
          },
        }),
      /exceeded maximum of 3 redirects/i
    );
    assert.equal(hopCount, 4);

    // Generic error on non-200 CDN response does not reflect arbitrary upstream status code
    await assert.rejects(
      () =>
        analyzeDirectVideoUrl({
          videoUrl: 'https://scontent.cdninstagram.com/v/expired.mp4',
          lookupImpl: async () => [{ address: '157.240.22.174', family: 4 }],
          fetchImpl: async () => new Response('teapot', { status: 418 }),
        }),
      (err) => {
        assert.match(err.message, /Failed to download video media from Instagram CDN/i);
        assert.doesNotMatch(err.message, /418/);
        return true;
      }
    );
  } finally {
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
  }
});

test('analyzeDirectVideoUrl aborts and cancels chunked responses exceeding 18 MB', async () => {
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'dummy-gemini-key';

  const chunkSize = 1024 * 1024; // 1 MB
  const totalChunksAvailable = 25; // 25 MB > 18 MB cap
  let chunksPulled = 0;
  let streamCancelled = false;

  const stream = new ReadableStream({
    pull(controller) {
      if (chunksPulled >= totalChunksAvailable) {
        controller.close();
        return;
      }
      chunksPulled++;
      controller.enqueue(new Uint8Array(chunkSize));
    },
    cancel() {
      streamCancelled = true;
    },
  });

  try {
    await assert.rejects(
      () =>
        analyzeDirectVideoUrl({
          videoUrl: 'https://video.fbcdn.net/v/huge.mp4',
          lookupImpl: async () => [{ address: '157.240.22.174', family: 4 }],
          fetchImpl: async () =>
            new Response(stream, {
              status: 200,
              headers: { 'Content-Type': 'video/mp4' },
            }),
        }),
      /exceeds the 18 MB inline analysis cap/i
    );

    assert.equal(streamCancelled, true, 'Oversized stream must be cancelled promptly');
    assert.ok(
      chunksPulled <= MAX_INLINE_VIDEO_BYTES / chunkSize + 2,
      `Expected stream to stop near 18 MB cap, pulled ${chunksPulled} chunks`
    );
  } finally {
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
  }
});

test('getYouTubeTranscript rejects non-YouTube or non-timedtext baseUrl and allows valid timedtext', async () => {
  const makeWatchHtml = (baseUrl) =>
    `<html><script>var x = {"captionTracks":${JSON.stringify([{ languageCode: 'en', baseUrl }])}};</script></html>`;

  const invalidBaseUrls = [
    'https://evil.example/api/timedtext?v=dQw4w9WgXcQ',
    'http://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ',
    'http://127.0.0.1:8080/api/timedtext?v=dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://user:pass@www.youtube.com/api/timedtext?v=dQw4w9WgXcQ',
  ];

  for (const badUrl of invalidBaseUrls) {
    const fetched = [];
    await assert.rejects(
      () =>
        getYouTubeTranscript(
          { videoRef: 'dQw4w9WgXcQ', lang: 'en' },
          async (url) => {
            fetched.push(url);
            return new Response(makeWatchHtml(badUrl), { status: 200 });
          },
          { lookupImpl: async () => [{ address: '142.250.190.46', family: 4 }] }
        ),
      /Blocked YouTube caption track URL/i,
      `Expected ${badUrl} to be blocked`
    );
    assert.equal(fetched.length, 1, 'Should only fetch the watch page, never the blocked baseUrl');
  }

  // Valid timedtext URL succeeds and uses manual redirects + signal
  const calls = [];
  const transcript = await getYouTubeTranscript(
    { videoRef: 'dQw4w9WgXcQ', lang: 'en' },
    async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) {
        return new Response(
          makeWatchHtml('https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en'),
          { status: 200 }
        );
      }
      return new Response(
        '<transcript><text start="0.5" dur="2.0">Hello &amp; welcome</text></transcript>',
        { status: 200 }
      );
    },
    { lookupImpl: async () => [{ address: '142.250.190.46', family: 4 }] }
  );

  assert.equal(transcript.available, true);
  assert.equal(transcript.full_text, 'Hello & welcome');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].init.redirect, 'manual');
  assert.ok(calls[1].init.signal, 'Caption fetch must include an AbortSignal timeout');
});

test('MCP auth fails closed when MCP_AUTH_TOKEN is unset or whitespace-only', async () => {
  const prevToken = process.env.MCP_AUTH_TOKEN;
  const { server, baseUrl } = await startTestServer();

  try {
    for (const tokenValue of [undefined, '', '   \t\n  ']) {
      if (tokenValue === undefined) delete process.env.MCP_AUTH_TOKEN;
      else process.env.MCP_AUTH_TOKEN = tokenValue;

      assert.equal(isAuthorizedRequest({ headers: { authorization: 'Bearer anything' } }), false);
      assert.equal(isAuthorizedRequest({ headers: { 'x-api-key': 'anything' } }), false);

      const ytRes = await rpcPost(`${baseUrl}/youtube/mcp`, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      });
      assert.equal(ytRes.status, 503);
      assert.equal(ytRes.json?.jsonrpc, '2.0');
      assert.match(ytRes.json?.error?.message || '', /MCP_AUTH_TOKEN/);

      const igRes = await rpcPost(`${baseUrl}/instagram/mcp`, {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {},
      });
      assert.equal(igRes.status, 503);
      assert.equal(igRes.json?.jsonrpc, '2.0');
      assert.match(igRes.json?.error?.message || '', /MCP_AUTH_TOKEN/);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (prevToken === undefined) delete process.env.MCP_AUTH_TOKEN;
    else process.env.MCP_AUTH_TOKEN = prevToken;
  }
});

test('Server startup fails fast without MCP_AUTH_TOKEN unless local loopback dev opt-in is set', () => {
  assert.throws(() => resolveStartupConfig({}), /MCP_AUTH_TOKEN/);
  assert.throws(() => resolveStartupConfig({ MCP_AUTH_TOKEN: '   ' }), /MCP_AUTH_TOKEN/);
  assert.throws(
    () => resolveStartupConfig({ ALLOW_INSECURE_LOCAL_DEV: 'true', HOST: '0.0.0.0' }),
    /MCP_AUTH_TOKEN/
  );

  const loopbackV4 = resolveStartupConfig({
    ALLOW_INSECURE_LOCAL_DEV: 'true',
    HOST: '127.0.0.1',
    PORT: '8099',
  });
  assert.equal(loopbackV4.allowInsecureLocalDev, true);
  assert.equal(loopbackV4.host, '127.0.0.1');
  assert.equal(loopbackV4.port, 8099);

  const loopbackV6 = resolveStartupConfig({
    ALLOW_INSECURE_LOCAL_DEV: 'true',
    HOST: '::1',
  });
  assert.equal(loopbackV6.allowInsecureLocalDev, true);
  assert.equal(loopbackV6.host, '::1');

  const envWithoutToken = { ...process.env, PORT: '0' };
  delete envWithoutToken.MCP_AUTH_TOKEN;
  delete envWithoutToken.ALLOW_INSECURE_LOCAL_DEV;
  const proc = spawnSync(process.execPath, [SERVER_ENTRY_PATH], {
    env: envWithoutToken,
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.notEqual(proc.status, 0);
  assert.match(proc.stderr, /MCP_AUTH_TOKEN/);
});

test('Oversized POST bodies fail immediately with HTTP 413 on Content-Length and chunked streams', async () => {
  assert.equal(getMaxBodyBytes({}), DEFAULT_MAX_BODY_BYTES);
  assert.equal(getMaxBodyBytes({ MCP_MAX_BODY_BYTES: '4096' }), 4096);
  assert.equal(getMaxBodyBytes({ MCP_MAX_BODY_BYTES: '100' }), 1024);
  assert.equal(getMaxBodyBytes({ MCP_MAX_BODY_BYTES: '999999999' }), 5 * 1024 * 1024);
  assert.equal(getMaxBodyBytes({ MCP_MAX_BODY_BYTES: 'not-a-number' }), DEFAULT_MAX_BODY_BYTES);

  const prevToken = process.env.MCP_AUTH_TOKEN;
  const prevMax = process.env.MCP_MAX_BODY_BYTES;
  process.env.MCP_AUTH_TOKEN = 'test-secret-token';
  delete process.env.MCP_MAX_BODY_BYTES;
  const { server, baseUrl } = await startTestServer();
  const { port } = server.address();

  try {
    // 1. Oversized payload (~4 MiB) with Content-Length header
    const fourMiBPadding = 'a'.repeat(4 * 1024 * 1024);
    const largePayload = JSON.stringify({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/list',
      params: { padding: fourMiBPadding },
    });

    for (const endpoint of ['/youtube/mcp', '/instagram/mcp']) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: 'Bearer test-secret-token',
        },
        body: largePayload,
      });
      assert.equal(res.status, 413, `Expected 413 on ${endpoint}`);
      const json = await res.json();
      assert.equal(json.jsonrpc, '2.0');
      assert.match(json.error?.message || '', /Payload too large/i);
    }

    // 2. Oversized chunked transfer-encoding request without Content-Length header
    process.env.MCP_MAX_BODY_BYTES = '4096';
    const chunkedResult = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/youtube/mcp',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Transfer-Encoding': 'chunked',
            Authorization: 'Bearer test-secret-token',
          },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => {
            data += chunk.toString('utf8');
          });
          res.on('end', () => {
            resolve({ status: res.statusCode, json: JSON.parse(data) });
          });
        }
      );

      req.on('error', (err) => {
        // Ignore ECONNRESET/EPIPE if server closed after sending 413
        if (err.code !== 'ECONNRESET' && err.code !== 'EPIPE') reject(err);
      });

      req.write('{"jsonrpc":"2.0","id":11,"method":"tools/list","params":{"pad":"');
      for (let i = 0; i < 16; i += 1) {
        if (!req.destroyed) req.write('x'.repeat(1024));
      }
      if (!req.destroyed) req.end('"}}');
    });

    assert.equal(chunkedResult.status, 413);
    assert.equal(chunkedResult.json.jsonrpc, '2.0');
    assert.match(chunkedResult.json.error?.message || '', /4096/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (prevToken === undefined) delete process.env.MCP_AUTH_TOKEN;
    else process.env.MCP_AUTH_TOKEN = prevToken;
    if (prevMax === undefined) delete process.env.MCP_MAX_BODY_BYTES;
    else process.env.MCP_MAX_BODY_BYTES = prevMax;
  }
});
