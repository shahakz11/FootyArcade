# Playmaker Daily Web Push Reminders Worker

Stateless, zero-PII Cloudflare Worker + D1 + 3-minute Cron scheduler for Playmaker daily Web Push reminders.

## Architecture

- **Zero PII**: Stores only `{ endpoint_hash, endpoint, p256dh, auth, time, time_zone, locale, last_sent_date, last_sent_utc_date, last_played_utc_date, next_due_at, consecutive_failures, updated_at }` in Cloudflare D1 (`PUSH_DB`, table `push_subscriptions`), indexed by `idx_push_subscriptions_next_due (next_due_at, endpoint_hash)`.
- **Routes**:
  - `GET /api/push/health` — Health check.
  - `GET /api/push/config` — Returns the production `VAPID_PUBLIC_KEY` so clients do not embed demo keys.
  - `POST /api/push/subscribe` — Validates `Origin`, `Sec-Fetch-Site`, per-IP rate limits, official Web Push provider hosts, and decoded P-256 (`p256dh`, 65 bytes with `0x04` prefix) / `auth` (16 bytes) keys, precomputes `next_due_at` in UTC with deterministic daily-rotated jitter (`0..14` minutes), resets `consecutive_failures`, and upserts the anonymous subscription in D1.
  - `POST /api/push/unsubscribe` — Validates `Origin`, `Sec-Fetch-Site`, per-IP rate limits, and endpoint host, then deletes the subscription from D1.
  - `POST /api/push/played` — Validates `Origin`, `Sec-Fetch-Site`, per-IP rate limits, endpoint host, and `utcDate`, deduplicates repeat requests per `(endpoint_hash, utcDate)` via the Workers Cache API (`caches.default`) without hitting D1, and advances `next_due_at` to the next UTC puzzle day's reminder window.
- **Cron Trigger (`*/3 * * * *`)**: Runs 480 times/day with zero KV operations, scans up to 60 due rows per page via the indexed query `WHERE next_due_at <= ? ORDER BY next_due_at ASC, endpoint_hash ASC LIMIT 60` while capping outbound dispatches at 20 per tick (staying safely under Cloudflare Free Tier CPU, 50-subrequest, and 5M daily D1 row read limits), spreads clustered slots with deterministic daily-rotated jitter (`0..14` minutes), memoizes timezone formatters and VAPID tokens per run, pre-claims each bounded concurrent micro-batch (5 concurrent requests with `AbortSignal` timeouts) in D1 before `sendPush` with post-send retry/per-statement fallback, applies a 90-minute catch-up window with structured missed-window warning logs and once-per-UTC-day deduplication, sends localized (`en`, `es`, or `pt`) RFC 8291 `aes128gcm` Web Push payloads, logs failures with status code and `endpoint_hash` only, deletes HTTP `404`/`410` immediately, applies `Retry-After` or exponential backoff (`15m`, `1h`, `4h`, `12h`, next day) on transient failures (`429`, `5xx`, network errors), and prunes subscriptions after `5` consecutive failures or repeated permanent client errors (`400`, `401`, `403`).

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

## Production Activation Checklist

Follow these steps in order to provision Cloudflare D1, deploy `push.playmaker.best`, and activate production Web Push reminders on Firebase Hosting. Until step 6 is complete, `.github/workflows/deploy.yml` runs safely in **degraded calendar-only mode** (emits a CI warning and step summary, hides the Web Push toggle in Settings, and keeps `.ics` and Google Calendar reminders active).

1. **Generate a production VAPID key pair** (never use the public Google Web Push Codelab dummy key and never commit private keys):
   ```bash
   npx --yes web-push generate-vapid-keys
   ```
   Save the generated **Public Key** (`VAPID_PUBLIC_KEY`) and **Private Key** (`VAPID_PRIVATE_KEY`).

2. **Provision the Cloudflare D1 database** (one-time setup):
   ```bash
   cd workers/push-reminders
   npx wrangler d1 create playmaker-push-reminders
   ```
   Record the returned `database_id` (UUID) for `CLOUDFLARE_D1_DATABASE_ID` and your Cloudflare Account ID for `CLOUDFLARE_ACCOUNT_ID`. Create a scoped Cloudflare API token (`CLOUDFLARE_API_TOKEN`) with **Workers Scripts: Edit**, **D1: Edit**, and **Zone / Custom Domains** permissions for `playmaker.best`.

3. **Configure GitHub Actions repository secrets** in **Settings → Secrets and variables → Actions → Secrets**:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
   - `CLOUDFLARE_D1_DATABASE_ID`
   - `VAPID_PUBLIC_KEY`
   - `VAPID_PRIVATE_KEY`

4. **Configure Cloudflare Edge WAF Rate Limiting** on the `playmaker.best` zone using the rule parameters in [Edge WAF Rate Limiting (Cloudflare Free Plan)](#edge-waf-rate-limiting-cloudflare-free-plan) above so per-IP floods against `https://push.playmaker.best/api/push/*` are blocked at the edge before invoking the Worker or writing to D1.

5. **Verify secrets, deploy the Worker, and confirm live endpoints**:
   - Run **Actions → Deploy Push Reminders Worker (Cloudflare D1) → Run workflow** with `verify_only: true` to validate all five secrets and `workers/push-reminders/wrangler.toml` bindings without running migrations or deploying.
   - Once `verify_only` passes, re-run the workflow with `verify_only: false`. The workflow will apply D1 migrations, sync `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` to the Worker, deploy to `https://push.playmaker.best`, and run post-deploy smoke tests against:
     - `GET https://push.playmaker.best/api/push/health` (expects HTTP `200` and `{ "ok": true, "service": "playmaker-push-reminders" }`)
     - `GET https://push.playmaker.best/api/push/config` (expects HTTP `200` and `{ "ok": true, "vapidPublicKey": "<VAPID_PUBLIC_KEY>" }`)
   - Optionally verify manually from a terminal:
     ```bash
     curl -fsS https://push.playmaker.best/api/push/health
     curl -fsS https://push.playmaker.best/api/push/config
     ```

6. **Activate production Web Push on Firebase Hosting**:
   - In GitHub **Settings → Secrets and variables → Actions → Variables**, create repository variable:
     - `WEB_PUSH_ENABLED` = `true`
   - Trigger **Actions → Deploy Playmaker → Run workflow** (or merge to `main`). With `vars.WEB_PUSH_ENABLED == 'true'`, `compile_and_stage` injects `secrets.VAPID_PUBLIC_KEY` into `games/footy-ui.js` and `games/footy-shell.js` and enforces `node scripts/verify_push_config.js --require-vapid-key` on every non-PR production deploy.

## Deployment

Automated validation and deployment run via `.github/workflows/deploy_push_worker.yml`:

- **Pre-deploy validation (`validate` job)**: Runs on every `pull_request` and `push` to `main` touching `workers/push-reminders/**`, `scripts/verify_push_config.js`, `scripts/lint_push_migrations.js`, `tests/test_web_push_reminders.js`, or the workflow file itself (and before every `workflow_dispatch` deploy). It installs the pinned Wrangler dependency once via `npm ci`, runs `node tests/test_web_push_reminders.js`, runs `node scripts/verify_push_config.js --require-worker-provisioned`, lints D1 SQL migrations (`node scripts/lint_push_migrations.js`), applies migrations locally (`wrangler d1 migrations apply playmaker-push-reminders --local`), and verifies Worker bundling for both the default `workers.dev` route (`wrangler deploy --dry-run`) and the optional custom-domain environment (`wrangler deploy --dry-run --env custom_domain`) without making any remote Cloudflare API calls.
- **Production deployment (`deploy` job)**: Requires `validate` to pass and runs only on `push` to `main` or `workflow_dispatch` (supporting `verify_only: true` for secret and binding readiness checks). It uses the five repository secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`), runs `wrangler deploy --dry-run` **before** applying remote D1 migrations, deploys to `workers.dev` by default (or to `https://push.playmaker.best` via `--env custom_domain` when repository variable `PUSH_WORKER_USE_CUSTOM_DOMAIN=true`), runs `wrangler deploy` **before** updating secrets, syncs `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` atomically via `wrangler secret bulk` over stdin JSON (never writing secrets to disk or logs), and probes `/api/push/health` and `/api/push/config` on the active Worker origin (`vars.PUSH_API_ORIGIN`, the captured `workers.dev` URL, or `https://push.playmaker.best`) with bounded retries.

### Pinned Wrangler Setup

Wrangler is pinned to an exact version in `workers/push-reminders/package.json` with a committed `workers/push-reminders/package-lock.json` (no floating `npx wrangler@4` invocations). Install and run local checks from `workers/push-reminders/`:

```bash
cd workers/push-reminders
npm ci
npm run check:deploy
npm run lint:migrations
npm run migrate:local
npm run dry-run
```

### Atomic VAPID Secret Sync

To avoid split-brain key windows during VAPID key rotation, update both `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` together in a single atomic `wrangler secret bulk` call **after** `wrangler deploy`, streaming JSON from environment variables via stdin so secrets never touch disk:

```bash
node -e 'process.stdout.write(JSON.stringify({ VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY.trim(), VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY.trim() }))' \
  | ./node_modules/.bin/wrangler secret bulk
```

### D1 Migrations (Expand-and-Contract Rule)

Remote D1 migrations apply **before** the new Worker code deploys. To keep the previously deployed Worker healthy during rollout, follow the expand-and-contract pattern:

1. **Expand**: Add new tables, columns, or indexes in a backwards-compatible migration and deploy Worker code that writes and reads the new schema.
2. **Contract (follow-up release)**: Only after the new Worker code is live and no longer references legacy tables, columns, or indexes, open a separate cleanup migration to drop them.

`scripts/lint_push_migrations.js` runs in the `validate` job and rejects unannotated destructive SQL (`DROP TABLE`, `DROP COLUMN`, `DROP INDEX`) in new migration files. For intentional post-deploy cleanup migrations, include the explicit opt-in comment at the top of the `.sql` file:

```sql
-- allow-destructive-migration: post-deploy-cleanup
```

### Manual Provisioning

1. Install the pinned Wrangler CLI:
   ```bash
   cd workers/push-reminders
   npm ci
   ```
2. Create the D1 database once:
   ```bash
   ./node_modules/.bin/wrangler d1 create playmaker-push-reminders
   ```
3. Apply migrations:
   ```bash
   ./node_modules/.bin/wrangler d1 migrations apply playmaker-push-reminders --remote
   ```
4. Validate config and deploy with custom domain `push.playmaker.best` (allowlisted in `firebase.json` CSP `connect-src`):
   ```bash
   npm run deploy
   ```
   `npm run check:deploy` fails fast if `wrangler.toml` contains an unprovisioned placeholder or if production client bundles ship the dummy codelab VAPID key.
5. Sync VAPID secrets atomically (never commit private keys or API tokens):
   ```bash
   node -e 'process.stdout.write(JSON.stringify({ VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY.trim(), VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY.trim() }))' \
     | ./node_modules/.bin/wrangler secret bulk
   ```
6. Inject the production public VAPID key into the client build via `PLAYMAKER_VAPID_PUBLIC_KEY` (when running `npm run build:runtime`) or at runtime via `window.__FA_VAPID_PUBLIC_KEY__`. Unconfigured builds automatically hide the push toggle and fall back to `.ics` and Google Calendar controls.
