import dns from 'node:dns/promises';
import net from 'node:net';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_MAX_REDIRECTS = 3;
const DEFAULT_TIMEOUT_MS = 15_000;

function parseIpv4ToInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    value = (value << 8) | num;
  }
  return value >>> 0;
}

function isBlockedIpv4Int(addr) {
  const a = (addr >>> 24) & 0xff;
  const b = (addr >>> 16) & 0xff;
  const c = (addr >>> 8) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8 (this network / unspecified)
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918 private)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (RFC 6598 CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918 private)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918 private)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved/broadcast)
  return false;
}

function parseIpv6ToGroups(rawIp) {
  const withoutZone = rawIp.split('%')[0].toLowerCase();
  if (!withoutZone) return null;

  let normalized = withoutZone;
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes('.')) {
    const ipv4Int = parseIpv4ToInt(normalized.slice(lastColon + 1));
    if (ipv4Int === null) return null;
    const high = ((ipv4Int >>> 16) & 0xffff).toString(16);
    const low = (ipv4Int & 0xffff).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const doubleColonParts = normalized.split('::');
  if (doubleColonParts.length > 2) return null;

  if (doubleColonParts.length === 2) {
    const left = doubleColonParts[0] ? doubleColonParts[0].split(':') : [];
    const right = doubleColonParts[1] ? doubleColonParts[1].split(':') : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    const groups = [...left, ...Array(missing).fill('0'), ...right];
    return parseHexGroups(groups);
  }

  const groups = normalized.split(':');
  if (groups.length !== 8) return null;
  return parseHexGroups(groups);
}

function parseHexGroups(groups) {
  const nums = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    nums.push(parseInt(g, 16));
  }
  return nums;
}

function isBlockedIpv6Groups(groups) {
  const allZeroPrefix5 =
    groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0;

  // ::/96 (unspecified ::, loopback ::1, and deprecated IPv4-compatible addresses)
  if (allZeroPrefix5 && groups[5] === 0) return true;

  // ::ffff:0:0/96 (IPv4-mapped IPv6 addresses)
  if (allZeroPrefix5 && groups[5] === 0xffff) {
    const ipv4Int = ((groups[6] << 16) | groups[7]) >>> 0;
    return isBlockedIpv4Int(ipv4Int);
  }

  // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
  if (groups[0] === 0x0064 && groups[1] === 0xff9b) {
    if (groups[2] === 0x0001) return true;
    if (groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0) return true;
  }

  // 100::/64 (discard-only)
  if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) return true;

  // 2001:db8::/32 (documentation)
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;

  // 2002::/16 (6to4 — inspect embedded IPv4 address)
  if (groups[0] === 0x2002) {
    const ipv4Int = ((groups[1] << 16) | groups[2]) >>> 0;
    return isBlockedIpv4Int(ipv4Int);
  }

  // fc00::/7 (unique local / private)
  if ((groups[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (link-local) and fec0::/10 (deprecated site-local)
  if ((groups[0] & 0xffc0) === 0xfe80 || (groups[0] & 0xffc0) === 0xfec0) return true;

  // ff00::/8 (multicast)
  if ((groups[0] & 0xff00) === 0xff00) return true;

  return false;
}

export function isBlockedIpAddress(rawIp) {
  if (typeof rawIp !== 'string') return true;
  let ip = rawIp.trim();
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  const withoutZone = ip.split('%')[0];
  const family = net.isIP(withoutZone);
  if (family === 4) {
    const ipv4Int = parseIpv4ToInt(withoutZone);
    return ipv4Int === null ? true : isBlockedIpv4Int(ipv4Int);
  }
  if (family === 6) {
    const groups = parseIpv6ToGroups(ip);
    return groups === null ? true : isBlockedIpv6Groups(groups);
  }
  return true;
}

function matchesAllowedHost(hostname, allowedHosts) {
  for (const rawPattern of allowedHosts) {
    const pattern = String(rawPattern || '')
      .trim()
      .toLowerCase();
    if (!pattern) continue;
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1); // e.g. ".cdninstagram.com"
      if (hostname.endsWith(suffix) && hostname.length > suffix.length) {
        return true;
      }
    } else if (hostname === pattern) {
      return true;
    }
  }
  return false;
}

export function validateOutboundUrl(
  rawUrl,
  { allowedHosts = [], allowedPathnames = null, label = 'outbound URL' } = {}
) {
  let url;
  try {
    url = rawUrl instanceof URL ? new URL(rawUrl.toString()) : new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error(`Blocked ${label}: invalid URL.`);
  }

  if (url.protocol !== 'https:') {
    throw new Error(`Blocked ${label}: only https: URLs are allowed.`);
  }

  if (url.username || url.password) {
    throw new Error(`Blocked ${label}: embedded URL credentials are not allowed.`);
  }

  if (url.port && url.port !== '443') {
    throw new Error(`Blocked ${label}: non-default ports are not allowed.`);
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname || hostname.endsWith('.')) {
    throw new Error(`Blocked ${label}: invalid hostname.`);
  }

  const ipCandidate =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (net.isIP(ipCandidate) !== 0) {
    throw new Error(`Blocked ${label}: direct IP addresses are not allowed.`);
  }

  if (!Array.isArray(allowedHosts) || allowedHosts.length === 0) {
    throw new Error(`Blocked ${label}: no allowed hosts configured.`);
  }

  if (!matchesAllowedHost(hostname, allowedHosts)) {
    throw new Error(`Blocked ${label}: host "${hostname}" is not in the allowlist.`);
  }

  if (Array.isArray(allowedPathnames) && allowedPathnames.length > 0) {
    if (!allowedPathnames.includes(url.pathname)) {
      throw new Error(`Blocked ${label}: path "${url.pathname}" is not allowed.`);
    }
  }

  return url;
}

export async function assertPublicHostname(
  hostname,
  { lookupImpl = dns.lookup, label = 'outbound URL' } = {}
) {
  const normalized = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  if (!normalized) {
    throw new Error(`Blocked ${label}: empty hostname.`);
  }

  let records;
  try {
    records = await lookupImpl(normalized, { all: true, verbatim: true });
  } catch {
    throw new Error(`Blocked ${label}: could not resolve host "${normalized}".`);
  }

  const addresses = Array.isArray(records)
    ? records.map((r) => (typeof r === 'string' ? r : r?.address)).filter(Boolean)
    : records?.address
      ? [records.address]
      : [];

  if (addresses.length === 0) {
    throw new Error(`Blocked ${label}: host "${normalized}" resolved to no IP addresses.`);
  }

  for (const addr of addresses) {
    if (isBlockedIpAddress(addr)) {
      throw new Error(
        `Blocked ${label}: host "${normalized}" resolved to a restricted IP address.`
      );
    }
  }
}

export async function safeFetch(
  rawUrl,
  {
    allowedHosts,
    allowedPathnames = null,
    label = 'outbound URL',
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = fetch,
    lookupImpl = dns.lookup,
    headers = undefined,
    method = 'GET',
    signal = undefined,
  } = {}
) {
  let currentUrl = validateOutboundUrl(rawUrl, { allowedHosts, allowedPathnames, label });

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertPublicHostname(currentUrl.hostname, { lookupImpl, label });

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

    const response = await fetchImpl(currentUrl.toString(), {
      method,
      headers,
      redirect: 'manual',
      signal: requestSignal,
    });

    if (!REDIRECT_STATUSES.has(response.status)) {
      return response;
    }

    await response.body?.cancel?.().catch(() => {});

    if (hop >= maxRedirects) {
      throw new Error(`Blocked ${label}: exceeded maximum of ${maxRedirects} redirects.`);
    }

    const location = response.headers?.get?.('location');
    if (!location) {
      throw new Error(`Blocked ${label}: redirect response missing Location header.`);
    }

    let nextUrl;
    try {
      nextUrl = new URL(location, currentUrl);
    } catch {
      throw new Error(`Blocked ${label}: invalid redirect target.`);
    }

    currentUrl = validateOutboundUrl(nextUrl, { allowedHosts, allowedPathnames, label });
  }

  throw new Error(`Blocked ${label}: exceeded maximum of ${maxRedirects} redirects.`);
}

export async function readResponseBytesWithLimit(response, maxBytes) {
  const contentLengthHeader = response.headers?.get?.('content-length');
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await response.body?.cancel?.().catch(() => {});
      throw new Error(
        `Video file is ${Math.round(contentLength / (1024 * 1024))} MB, which exceeds the ${maxBytes / (1024 * 1024)} MB inline analysis cap.`
      );
    }
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > maxBytes) {
      throw new Error(
        `Downloaded video exceeds the ${maxBytes / (1024 * 1024)} MB inline analysis cap.`
      );
    }
    return Buffer.from(arrayBuffer);
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(
          `Downloaded video exceeds the ${maxBytes / (1024 * 1024)} MB inline analysis cap.`
        );
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes);
}
