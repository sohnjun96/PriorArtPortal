-- Bound authentication history reads to one workspace and day.
CREATE INDEX IF NOT EXISTS portal_auth_event_lookup ON portal_auth_events(bureau,created_at);
