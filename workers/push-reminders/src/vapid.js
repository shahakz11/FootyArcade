// Zero-dependency Web Crypto VAPID (RFC 8292) + Web Push Encryption (RFC 8291 aes128gcm)

const textEncoder = new TextEncoder();

export function base64UrlEncode(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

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
    await crypto.subtle.sign('HMAC', key, concatBytes(info, new Uint8Array([1])))
  );
  return block.slice(0, length);
}

/**
 * Signs a VAPID JWT (ES256) and returns the Authorization header value.
 */
export async function buildVapidAuthHeader({
  endpoint,
  subject,
  publicKey,
  privateKey,
  expirationSec = 12 * 3600,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  const aud = new URL(endpoint).origin;
  const headerB64 = base64UrlEncode(
    textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  );
  const payloadB64 = base64UrlEncode(
    textEncoder.encode(
      JSON.stringify({
        aud,
        exp: nowSec + expirationSec,
        sub: subject,
      })
    )
  );
  const unsignedToken = `${headerB64}.${payloadB64}`;

  const pubBytes = base64UrlDecode(publicKey);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid uncompressed P-256 VAPID public key');
  }
  const x = base64UrlEncode(pubBytes.slice(1, 33));
  const y = base64UrlEncode(pubBytes.slice(33, 65));

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d: privateKey },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      textEncoder.encode(unsignedToken)
    )
  );

  const jwt = `${unsignedToken}.${base64UrlEncode(signature)}`;
  return `vapid t=${jwt}, k=${publicKey}`;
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
  const keyInfo = concatBytes(textEncoder.encode('WebPush: info\0'), uaPublicBytes, asPublicBytes);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  const prk = await hkdfExtract(salt, ikm);
  const cek = await hkdfExpand(prk, textEncoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdfExpand(prk, textEncoder.encode('Content-Encoding: nonce\0'), 12);

  const paddedPlaintext = concatBytes(plaintext, new Uint8Array([0x02]));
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
  ttl = 3600,
  fetchImpl = fetch,
  nowMs = Date.now(),
}) {
  const body = await encryptWebPushPayload({
    payload,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
  });
  const authorization = await buildVapidAuthHeader({
    endpoint: subscription.endpoint,
    subject: vapid.subject,
    publicKey: vapid.publicKey,
    privateKey: vapid.privateKey,
  });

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
}
