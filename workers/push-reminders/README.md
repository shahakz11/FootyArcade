# Playmaker Daily Web Push Reminders Worker

Stateless, zero-PII Cloudflare Worker + D1 + 15-minute Cron scheduler for Playmaker daily Web Push reminders.

## Architecture

- **Zero PII**: Stores only `{ endpoint_hash, endpoint, p256dh, auth, time, time_zone, locale, last_sent_date, updated_at }` in Cloudflare D1 (`PUSH_DB`, table `push_subscriptions`).
- **Routes**:
  - `GET /api/push/health` — Health check.
  - `GET /api/push/config` — Returns the production `VAPID_PUBLIC_KEY` so clients do not embed demo keys.
  - `POST /api/push/subscribe` — Validates `Origin`, per-IP rate limits, official Web Push provider hosts, and decoded P-256 (`p256dh`, 65 bytes with `0x04` prefix) / `auth` (16 bytes) keys, then upserts the anonymous subscription in D1.
  - `POST /api/push/unsubscribe` — Validates `Origin`, per-IP rate limits, and endpoint host, then deletes the subscription from D1.
- **Cron Trigger (`*/15 * * * *`)**: Runs 96 times/day with zero KV operations, pre-filters already-sent/played rows in D1 outside the UTC midnight rollover edge, memoizes timezone formatters and VAPID tokens per run, dispatches at most 20 due subscriptions per tick in bounded concurrent micro-batches (5 concurrent requests with `AbortSignal` timeouts, staying safely under Cloudflare Free Tier CPU and 50-subrequest limits), checkpoints D1 updates/deletes after each micro-batch, applies a 90-minute catch-up window with once-per-UTC-day deduplication, sends localized (`en`, `es`, or `pt`) RFC 8291 `aes128gcm` Web Push payloads, logs failures with status code and `endpoint_hash` only, and automatically deletes subscriptions returning HTTP `404` or `410`.

## Deployment

Automated deployment runs via `.github/workflows/deploy_push_worker.yml` using repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_D1_DATABASE_ID`
- `VAPID_PUBLIC_KEY`
- `VAPID_PRIVATE_KEY`

### Manual Provisioning

1. Create the D1 database once:
   ```bash
   npx wrangler d1 create playmaker-push-reminders
   ```
2. Apply migrations:
   ```bash
   npx wrangler d1 migrations apply playmaker-push-reminders --remote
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
   `npm run check:deploy` fails fast if `wrangler.toml` contains an unprovisioned placeholder or if production client bundles ship the dummy codelab VAPID key.
5. Inject the production public VAPID key into the client build via `PLAYMAKER_VAPID_PUBLIC_KEY` (when running `npm run build:runtime`) or at runtime via `window.__FA_VAPID_PUBLIC_KEY__`. Unconfigured builds automatically hide the push toggle and fall back to `.ics` and Google Calendar controls.
