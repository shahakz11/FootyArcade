import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildVideoAnalysisPrompt, runVideoInteractionWithFallback } from './src/gemini_video.mjs';
import {
  createAppServer,
  DEFAULT_MAX_BODY_BYTES,
  getMaxBodyBytes,
  isAuthorizedRequest,
  resolveStartupConfig,
} from './src/server.mjs';
import { extractYouTubeVideoId, parseIsoDurationSeconds } from './src/youtube_client.mjs';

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
