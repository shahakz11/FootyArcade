import crypto from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createInstagramMcpServer, createYouTubeMcpServer } from './mcp_servers.mjs';

export const DEFAULT_MAX_BODY_BYTES = 1024 * 1024; // 1 MiB
const MIN_MAX_BODY_BYTES = 1024; // 1 KiB
const MAX_ALLOWED_BODY_BYTES = 5 * 1024 * 1024; // 5 MiB upper bound

function getAuthToken(env = process.env) {
  return (env.MCP_AUTH_TOKEN || '').trim();
}

export function isLoopbackHost(host) {
  const normalized = String(host || '').trim();
  return normalized === '127.0.0.1' || normalized === '::1';
}

export function resolveStartupConfig(env = process.env) {
  const port = Number(env.PORT || 8080);
  const host = String(env.HOST || '0.0.0.0').trim() || '0.0.0.0';
  const authToken = getAuthToken(env);
  const allowInsecureFlag =
    String(env.ALLOW_INSECURE_LOCAL_DEV || '')
      .trim()
      .toLowerCase() === 'true';

  if (!authToken) {
    if (allowInsecureFlag && isLoopbackHost(host)) {
      return { port, host, allowInsecureLocalDev: true };
    }
    throw new Error(
      'MCP_AUTH_TOKEN is required to start playmaker-social-video-mcp. ' +
        'Set MCP_AUTH_TOKEN, or for local-only development set ALLOW_INSECURE_LOCAL_DEV=true with HOST=127.0.0.1 or ::1.'
    );
  }

  return { port, host, allowInsecureLocalDev: false };
}

export function getMaxBodyBytes(env = process.env) {
  const raw = String(env.MCP_MAX_BODY_BYTES || '').trim();
  if (!raw) return DEFAULT_MAX_BODY_BYTES;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_BODY_BYTES;
  return Math.min(Math.max(parsed, MIN_MAX_BODY_BYTES), MAX_ALLOWED_BODY_BYTES);
}

class PayloadTooLargeError extends Error {
  constructor(maxBytes) {
    super(`Payload too large: request body exceeds maximum size of ${maxBytes} bytes.`);
    this.name = 'PayloadTooLargeError';
    this.statusCode = 413;
  }
}

function constantTimeEqual(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isAuthorizedRequest(req) {
  const expected = getAuthToken();
  if (!expected) return false;

  const authHeader = String(req.headers.authorization || '').trim();
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const apiKeyHeader = String(req.headers['x-api-key'] || '').trim();
  const candidate = bearer || apiKeyHeader;
  if (!candidate) return false;
  return constantTimeEqual(candidate, expected);
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = getMaxBodyBytes()) {
  const rawContentLength = req.headers['content-length'];
  if (rawContentLength !== undefined) {
    const headerValue = Array.isArray(rawContentLength) ? rawContentLength[0] : rawContentLength;
    const declaredLength = Number(headerValue);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      req.pause();
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  const rawBuffer = await new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
    };

    const onData = (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        settled = true;
        chunks.length = 0;
        cleanup();
        req.pause();
        reject(new PayloadTooLargeError(maxBytes));
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks, totalBytes));
    };

    const onError = (err) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      cleanup();
      reject(err);
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });

  const raw = rawBuffer.toString('utf8').trim();
  if (!raw) return undefined;
  return JSON.parse(raw);
}

async function handleMcpEndpoint(req, res, serverFactory, options = {}) {
  const authTokenConfigured = Boolean(getAuthToken());
  if (!authTokenConfigured) {
    if (!options.allowInsecureLocalDev) {
      sendJson(res, 503, {
        jsonrpc: '2.0',
        error: {
          code: -32001,
          message: 'Service misconfigured: MCP_AUTH_TOKEN is required.',
        },
        id: null,
      });
      return;
    }
  } else if (!isAuthorizedRequest(req)) {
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
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      sendJson(
        res,
        413,
        {
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: err.message,
          },
          id: null,
        },
        { Connection: 'close' }
      );
      res.once('finish', () => {
        if (!req.destroyed) req.destroy();
      });
      return;
    }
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

export function createAppServer(options = {}) {
  const endpointOptions = {
    allowInsecureLocalDev: Boolean(options.allowInsecureLocalDev),
  };

  return http.createServer(async (req, res) => {
    const pathname =
      new URL(req.url || '/', 'http://localhost').pathname.replace(/\/+$/, '') || '/';

    if (req.method === 'GET' && (pathname === '/' || pathname === '/health')) {
      sendJson(res, 200, {
        ok: true,
        service: 'playmaker-social-video-mcp',
        endpoints: {
          youtube: '/youtube/mcp',
          instagram: '/instagram/mcp',
        },
      });
      return;
    }

    if (pathname === '/youtube/mcp') {
      await handleMcpEndpoint(req, res, createYouTubeMcpServer, endpointOptions);
      return;
    }

    if (pathname === '/instagram/mcp') {
      await handleMcpEndpoint(req, res, createInstagramMcpServer, endpointOptions);
      return;
    }

    sendJson(res, 404, {
      error: 'Not found',
      endpoints: ['/health', '/youtube/mcp', '/instagram/mcp'],
    });
  });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  let config;
  try {
    config = resolveStartupConfig();
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }

  if (config.allowInsecureLocalDev) {
    console.warn(
      `WARNING: Starting playmaker-social-video-mcp without MCP_AUTH_TOKEN in local dev mode on ${config.host}.`
    );
  }

  const server = createAppServer({ allowInsecureLocalDev: config.allowInsecureLocalDev });
  server.listen(config.port, config.host, () => {
    console.log(`playmaker-social-video-mcp listening on http://${config.host}:${config.port}`);
  });
}
