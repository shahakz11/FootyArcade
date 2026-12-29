# Playmaker Daily Web Push Reminders Worker

Stateless, zero-PII Cloudflare Worker + D1 + 15-minute Cron scheduler for Playmaker daily Web Push reminders.

## Architecture

- **Zero PII**: Stores only `{ endpoint_hash, endpoint, p256dh, auth, time, time_zone, locale, last_sent_date, last_sent_utc_date, last_played_utc_date, next_due_at, consecutive_failures, updated_at }` in Cloudflare D1 (`PUSH_DB`, table `push_subscriptions`), indexed by `idx_push_subscriptions_next_due (next_due_at, endpoint_hash)`.
- **Routes**:
  - `GET /api/push/health` — Health check.
  - `GET /api/push/config` — Returns the production `VAPID_PUBLIC_KEY` so clients do not embed demo keys.
  - `POST /api/push/subscribe` — Validates `Origin`, `Sec-Fetch-Site`, per-IP rate limits, official Web Push provider hosts, and decoded P-256 (`p256dh`, 65 bytes with `0x04` prefix) / `auth` (16 bytes) keys, precomputes `next_due_at` in UTC, resets `consecutive_failures`, and upserts the anonymous subscription in D1.
  - `POST /api/push/unsubscribe` — Validates `Origin`, `Sec-Fetch-Site`, per-IP rate limits, and endpoint host, then deletes the subscription from D1.
  - `POST /api/push/played` — Validates `Origin`, `Sec-Fetch-Site`, per-IP rate limits, endpoint host, and `utcDate`, deduplicates repeat requests per `(endpoint_hash, utcDate)` via the Workers Cache API (`caches.default`) without hitting D1, and advances `next_due_at` to the next UTC puzzle day's reminder window.
- **Cron Trigger (`*/15 * * * *`)**: Runs 96 times/day with zero KV operations, reads only due rows via the indexed query `WHERE next_due_at <= ? ORDER BY next_due_at ASC, endpoint_hash ASC LIMIT 20` (staying safely under Cloudflare Free Tier CPU, 50-subrequest, and 5M daily D1 row read limits), memoizes timezone formatters and VAPID tokens per run, dispatches due subscriptions in bounded concurrent micro-batches (5 concurrent requests with `AbortSignal` timeouts) with per-micro-batch D1 checkpoints, applies a 90-minute catch-up window with once-per-UTC-day deduplication, sends localized (`en`, `es`, or `pt`) RFC 8291 `aes128gcm` Web Push payloads, logs failures with status code and `endpoint_hash` only, deletes HTTP `404`/`410` immediately, applies `Retry-After` or exponential backoff (`15m`, `1h`, `4h`, `12h`, next day) on transient failures (`429`, `5xx`, network errors), and prunes subscriptions after `5` consecutive failures or repeated permanent client errors (`400`, `401`, `403`).

## Edge WAF Rate Limiting (Cloudflare Free Plan)

In addition to the Worker's in-isolate rate limiter, `Origin` + `Sec-Fetch-Site` validation, and Workers Cache API deduplication, configure a **Cloudflare Free-plan WAF Rate Limiting rule** on the `playmaker.best` zone so per-IP floods are dropped at the edge before invoking the Worker or writing to D1 (staying well under the 100,000 daily D1 row write limit):

1. Open **Cloudflare Dashboard → `playmaker.best` → Security → WAF → Rate limiting rules → Create rule**.
2. Set the rule parameters:
   - **Rule name**: `Push API Per-IP Rate Limit`
   - **When incoming requests match** (Custom expression):
     ```text
     (http.host eq "push.playmaker.best" and starts_with(http.request.uri.path, "/api/push/"))
     ```
   - **With the same characteristics**: `IP` (Free plan default)
   - **Requests**: `20` requests per `10 seconds` (Free plan period)
   - **Choose action**: `Block` (returns HTTP `429 Too Many Requests`)
   - **For duration**: `10 seconds` (Free plan mitigation timeout)
3. Deploy the rule and verify with repeated `POST` requests to `https://push.playmaker.best/api/push/played` that requests beyond the threshold receive edge HTTP `429` before reaching the Worker.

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
