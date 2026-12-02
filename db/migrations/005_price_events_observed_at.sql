-- The admin dashboard counts price changes of the last 7, 30 or 90 days (admin/src/queries.ts):
-- without this index every load scans all of price_events.
CREATE INDEX IF NOT EXISTS price_events_observed_at_idx ON price_events (observed_at);
