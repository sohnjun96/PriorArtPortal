-- Store request-level utilization decisions separately from automatic assessments.
CREATE TABLE IF NOT EXISTS portal_manual_utilization (
    request_id TEXT PRIMARY KEY REFERENCES portal_requests(id) ON DELETE CASCADE,
    delivery_revision INTEGER NOT NULL, revision TEXT NOT NULL, updated TEXT NOT NULL, actor TEXT NOT NULL,
    decision TEXT NOT NULL
  );
