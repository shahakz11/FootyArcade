import crypto from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { getGeminiApiKey } from './gemini_video.mjs';
import { getInstagramCredentials } from './instagram_client.mjs';
import { createInstagramMcpServer, createYouTubeMcpServer } from './mcp_servers.mjs';
import {
  getOwnYouTubeChannelId,
  getYouTubeApiKey,
  getYouTubeTokenConfig,
} from './youtube_client.mjs';

function getAuthToken() {
  return (process.env.MCP_AUTH_TOKEN || '').trim();
}

function constantTimeEqual(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isAuthorizedRequest(req) {
  const expected = getAuthToken();
  if (!expected) return true;

  const authHeader = String(req.headers.authorization || '').trim();
  const bearer = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const apiKeyHeader = String(req.headers['x-api-key'] || '').trim();
  const candidate = bearer || apiKeyHeader;
  if (!candidate) return false;
  return constantTimeEqual(candidate, expected);
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return undefined;
  return JSON.parse(raw);
}

async function handleMcpEndpoint(req, res, serverFactory) {
  if (!isAuthorizedRequest(req)) {
    sendJson(res, 401, {
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized: valid Bearer token or X-API-Key required.' },
      id: null,
    });
    return;
  }

  if (req.method === 'GET' || req.method === 'DELETE') {
    sendJson(res, 405, {
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Stateless Streamable HTTP MCP endpoint expects POST requests.',
      },
      id: null,
    });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  let parsedBody;
  try {
    parsedBody = await readJsonBody(req);
  } catch {
    sendJson(res, 400, {
      jsonrpc: '2.0',
      error: { code: -32700, message: 'Parse error: invalid JSON body.' },
      id: null,
    });
    return;
  }

  const server = serverFactory();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, parsedBody);
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, 500, {
        jsonrpc: '2.0',
        error: { code: -32603, message: err?.message || 'Internal MCP server error' },
        id: null,
      });
    }
  }
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname.replace(/\/+$/, '') || '/';

    if (req.method === 'GET' && (pathname === '/' || pathname === '/health')) {
      const ig = getInstagramCredentials();
      sendJson(res, 200, {
        ok: true,
        service: 'playmaker-social-video-mcp',
        endpoints: {
          youtube: '/youtube/mcp',
          instagram: '/instagram/mcp',
        },
        configured: {
          auth_enabled: Boolean(getAuthToken()),
          youtube_api_key: Boolean(getYouTubeApiKey()),
          youtube_oauth_token: Boolean(getYouTubeTokenConfig()),
          youtube_channel_id: Boolean(getOwnYouTubeChannelId()),
          instagram_access_token: Boolean(ig.accessToken),
          instagram_user_id: Boolean(ig.igUserId),
          gemini_api_key: Boolean(getGeminiApiKey()),
        },
      });
      return;
    }

    if (pathname === '/youtube/mcp') {
      await handleMcpEndpoint(req, res, createYouTubeMcpServer);
      return;
    }

    if (pathname === '/instagram/mcp') {
      await handleMcpEndpoint(req, res, createInstagramMcpServer);
      return;
    }

    sendJson(res, 404, {
      error: 'Not found',
      endpoints: ['/health', '/youtube/mcp', '/instagram/mcp'],
    });
  });
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const port = Number(process.env.PORT || 8080);
  const server = createAppServer();
  server.listen(port, '0.0.0.0', () => {
    console.log(`playmaker-social-video-mcp listening on http://0.0.0.0:${port}`);
  });
}
