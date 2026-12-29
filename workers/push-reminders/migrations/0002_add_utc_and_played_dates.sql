-- Track UTC puzzle date delivery and played-today suppression (zero PII)
ALTER TABLE push_subscriptions ADD COLUMN last_sent_utc_date TEXT;
ALTER TABLE push_subscriptions ADD COLUMN last_played_utc_date TEXT;
