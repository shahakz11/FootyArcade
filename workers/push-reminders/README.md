# Playmaker Daily Web Push Reminders Worker

Stateless, zero-PII Cloudflare Worker + KV + Cron scheduler for Playmaker daily Web Push reminders.

## Architecture

- **Zero PII**: Stores only `{ endpoint, keys: { p256dh, auth }, time, timeZone, locale, lastSentDate, updatedAt }` keyed by `sub:<sha256(endpoint)>` in Cloudflare KV (`PUSH_SUBSCRIPTIONS`).
- **Routes**:
  - `POST /api/push/subscribe` — Saves or updates an anonymous subscription schedule.
  - `POST /api/push/unsubscribe` — Removes the subscription from KV.
  - `GET /api/push/health` — Health check.
- **Cron Trigger (`* * * * *`)**: Matches each subscriber's local `HH:MM` in their IANA `timeZone`, sends one localized (`en`, `es`, or `pt`) RFC 8291 `aes128gcm` Web Push payload per local day, and automatically deletes subscriptions returning HTTP `404` or `410`.

## Deployment

1. Generate a VAPID P-256 keypair (base64url uncompressed public key + base64url private scalar `d`).
2. Create the KV namespace and replace `REPLACE_WITH_KV_NAMESPACE_ID` in `wrangler.toml`:
   ```bash
   npx wrangler kv namespace create PUSH_SUBSCRIPTIONS
   ```
3. Configure secrets (never commit private keys or API tokens):
   ```bash
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_KEY
   ```
4. Validate config and deploy with custom domain `push.playmaker.best` (allowlisted in `firebase.json` CSP `connect-src`):
   ```bash
   npm run deploy
   ```
   `npm run check:deploy` fails fast if `wrangler.toml` still contains `REPLACE_WITH_KV_NAMESPACE_ID` or if production client bundles ship the dummy codelab VAPID key.
5. Inject the production public VAPID key into the client build via `PLAYMAKER_VAPID_PUBLIC_KEY` (when running `npm run build:runtime`) or at runtime via `window.__FA_VAPID_PUBLIC_KEY__`. Unconfigured builds automatically hide the push toggle and fall back to `.ics` and Google Calendar controls.
