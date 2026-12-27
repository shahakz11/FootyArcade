# Playmaker Daily Web Push Reminders Worker

Stateless, zero-PII Cloudflare Worker + KV + Cron scheduler for Playmaker daily Web Push reminders.

## Architecture

- **Zero PII**: Stores only `{ endpoint, keys: { p256dh, auth }, time, timeZone, locale, lastSentDate, updatedAt }` keyed by `sub:<sha256(endpoint)>` in Cloudflare KV (`PUSH_SUBSCRIPTIONS`).
- **Routes**:
  - `POST /api/push/subscribe` — Saves or updates an anonymous subscription schedule.
  - `POST /api/push/unsubscribe` — Removes the subscription from KV.
  - `GET /api/push/health` — Health check.
- **Cron Trigger (`* * * * *`)**: Matches each subscriber's local `HH:MM` in their IANA `timeZone`, sends one localized (`en` or `es`) RFC 8291 `aes128gcm` Web Push payload per local day, and automatically deletes subscriptions returning HTTP `404` or `410`.

## Deployment

1. Generate a VAPID P-256 keypair (base64url uncompressed public key + base64url private scalar `d`).
2. Create the KV namespace and set its ID in `wrangler.toml`:
   ```bash
   npx wrangler kv namespace create PUSH_SUBSCRIPTIONS
   ```
3. Configure secrets:
   ```bash
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_KEY
   ```
4. Deploy and bind custom domain `push.playmaker.best` (allowlisted in `firebase.json` CSP `connect-src`):
   ```bash
   npx wrangler deploy
   ```
5. Update `PUSH_VAPID_PUBLIC_KEY` in `src/footy-ui/js/reminders.js` (or inject `window.__FA_VAPID_PUBLIC_KEY__`) to match your deployed `VAPID_PUBLIC_KEY`.
