-- Playmaker Daily Web Push Reminders (Zero-PII Anonymous Subscriptions)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint_hash TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  time TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en',
  last_sent_date TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_last_sent_updated
  ON push_subscriptions (last_sent_date, updated_at);
