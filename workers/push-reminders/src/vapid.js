// Zero-dependency Web Crypto VAPID (RFC 8292) + Web Push Encryption (RFC 8291 aes128gcm)

const textEncoder = new TextEncoder();
const WEBPUSH_INFO_PREFIX = textEncoder.encode('WebPush: info\0');
const CEK_INFO = textEncoder.encode('Content-Encoding: aes128gcm\0');
const NONCE_INFO = textEncoder.encode('Content-Encoding: nonce\0');
const PADDING_DELIMITER = new Uint8Array([0x02]);
const HKDF_COUNTER_ONE = new Uint8Array([1]);

export const DEFAULT_PUSH_TIMEOUT_MS = 5000;

export function base64UrlEncode(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

const JWT_HEADER_B64 = base64UrlEncode(
  textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
);

export function base64UrlDecode(str) {
  const clean = String(str || '').trim();
  const padding = '='.repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function concatBytes(...arrays) {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

async function hkdfExtract(salt, ikm) {
  const key = await crypto.subtle.importKey('raw', salt, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, ikm));
}

async function hkdfExpand(prk, info, length) {
  const key = await crypto.subtle.importKey('raw', prk, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const block = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, concatBytes(info, HKDF_COUNTER_ONE))
  );
  return block.slice(0, length);
}

/**
 * Imports the ECDSA P-256 VAPID signing key from uncompressed public key + base64url private key.
 */
export async function importVapidSigningKey(publicKey, privateKey) {
  const pubBytes = base64UrlDecode(publicKey);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid uncompressed P-256 VAPID public key');
  }
  const x = base64UrlEncode(pubBytes.slice(1, 33));
  const y = base64UrlEncode(pubBytes.slice(33, 65));

  return crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d: privateKey },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
}

/**
 * Signs a VAPID JWT (ES256) and returns the Authorization header value.
 */
export async function buildVapidAuthHeader({
  endpoint,
  subject,
  publicKey,
  privateKey,
  signingKey = null,
  expirationSec = 12 * 3600,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  const aud = new URL(endpoint).origin;
  const payloadB64 = base64UrlEncode(
    textEncoder.encode(
      JSON.stringify({
        aud,
        exp: nowSec + expirationSec,
        sub: subject,
      })
    )
  );
  const unsignedToken = `${JWT_HEADER_B64}.${payloadB64}`;

  const key = signingKey || (await importVapidSigningKey(publicKey, privateKey));

  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      textEncoder.encode(unsignedToken)
    )
  );

  const jwt = `${unsignedToken}.${base64UrlEncode(signature)}`;
  return `vapid t=${jwt}, k=${publicKey}`;
}

/**
 * Creates a per-run VAPID context that imports the ECDSA P-256 signing key once
 * and caches the signed Authorization header per push service origin.
 */
export function createVapidContext({
  subject,
  publicKey,
  privateKey,
  expirationSec = 12 * 3600,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  let signingKeyPromise = null;
  const authHeaderByOrigin = new Map();

  function getSigningKey() {
    if (!signingKeyPromise) {
      signingKeyPromise = importVapidSigningKey(publicKey, privateKey).catch((err) => {
        signingKeyPromise = null;
        throw err;
      });
    }
    return signingKeyPromise;
  }

  function getAuthHeader(endpoint) {
    const aud = new URL(endpoint).origin;
    let headerPromise = authHeaderByOrigin.get(aud);
    if (!headerPromise) {
      headerPromise = (async () => {
        const signingKey = await getSigningKey();
        return buildVapidAuthHeader({
          endpoint: aud,
          subject,
          publicKey,
          privateKey,
          signingKey,
          expirationSec,
          nowSec,
        });
      })().catch((err) => {
        authHeaderByOrigin.delete(aud);
        throw err;
      });
      authHeaderByOrigin.set(aud, headerPromise);
    }
    return headerPromise;
  }

  return {
    getSigningKey,
    getAuthHeader,
  };
}

/**
 * Encrypts a JSON/UTF-8 push payload per RFC 8291 (aes128gcm).
 */
export async function encryptWebPushPayload({ payload, p256dh, auth }) {
  const uaPublicBytes = base64UrlDecode(p256dh);
  const authSecret = base64UrlDecode(auth);
  const plaintext = textEncoder.encode(
    typeof payload === 'string' ? payload : JSON.stringify(payload)
  );

  const asKeyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKeyPair.privateKey, 256)
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prkKey = await hkdfExtract(authSecret, sharedSecret);
  const keyInfo = concatBytes(WEBPUSH_INFO_PREFIX, uaPublicBytes, asPublicBytes);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  const prk = await hkdfExtract(salt, ikm);
  const cek = await hkdfExpand(prk, CEK_INFO, 16);
  const nonce = await hkdfExpand(prk, NONCE_INFO, 12);

  const paddedPlaintext = concatBytes(plaintext, PADDING_DELIMITER);
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, paddedPlaintext)
  );

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096, false);
  const header = concatBytes(
    salt,
    recordSize,
    new Uint8Array([asPublicBytes.length]),
    asPublicBytes
  );
  return concatBytes(header, ciphertext);
}

/**
 * Parses an HTTP Retry-After header (delta-seconds or HTTP-date) into non-negative seconds.
 * Returns null if the header is missing or unparseable.
 */
export function parseRetryAfterSeconds(headerValue, nowMs = Date.now()) {
  if (headerValue == null) return null;
  const trimmed = String(headerValue).trim();
  if (!trimmed) return null;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
  }

  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) return null;
  return Math.max(0, Math.ceil((parsedMs - nowMs) / 1000));
}

export async function sendWebPushNotification({
  subscription,
  payload,
  vapid,
  vapidContext = null,
  ttl = 3600,
  timeoutMs = DEFAULT_PUSH_TIMEOUT_MS,
  fetchImpl = fetch,
  nowMs = Date.now(),
}) {
  const [body, authorization] = await Promise.all([
    encryptWebPushPayload({
      payload,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
    }),
    vapidContext
      ? vapidContext.getAuthHeader(subscription.endpoint)
      : buildVapidAuthHeader({
          endpoint: subscription.endpoint,
          subject: vapid.subject,
          publicKey: vapid.publicKey,
          privateKey: vapid.privateKey,
        }),
  ]);

  const effectiveTimeoutMs =
    Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
      ? Number(timeoutMs)
      : DEFAULT_PUSH_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    const timeoutErr = new Error(`Web Push request timed out after ${effectiveTimeoutMs}ms`);
    timeoutErr.name = 'TimeoutError';
    controller.abort(timeoutErr);
  }, effectiveTimeoutMs);

  try {
    const response = await fetchImpl(subscription.endpoint, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(ttl),
        Urgency: 'normal',
      },
      body,
      signal: controller.signal,
    });
    const rawRetryAfter =
      response && response.headers && typeof response.headers.get === 'function'
        ? response.headers.get('Retry-After')
        : null;
    return {
      ok: Boolean(response && response.ok),
      status: response ? response.status : 0,
      retryAfterSeconds: parseRetryAfterSeconds(rawRetryAfter, nowMs),
    };
  } finally {
    clearTimeout(timer);
  }
}
