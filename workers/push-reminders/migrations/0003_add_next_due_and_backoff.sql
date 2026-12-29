-- Precompute next due UTC timestamp and failure backoff state for indexed cron dispatch (zero PII)
ALTER TABLE push_subscriptions ADD COLUMN next_due_at TEXT;
ALTER TABLE push_subscriptions ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0;

-- Backfill existing rows to migration time so the next cron tick normalizes their exact next_due_at
-- without dropping any active subscribers.
UPDATE push_subscriptions
SET next_due_at = strftime('%Y-%m-%dT%H:%M:%S.000Z', 'now')
WHERE next_due_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_next_due
  ON push_subscriptions (next_due_at, endpoint_hash);

-- Drop unused legacy index to avoid unnecessary write amplification on D1 Free Tier.
DROP INDEX IF EXISTS idx_push_subscriptions_last_sent_updated;
