-- Keep private delivery drafts separate from published result versions.
CREATE TABLE IF NOT EXISTS portal_delivery_drafts (
    job_id TEXT PRIMARY KEY REFERENCES portal_jobs(id) ON DELETE CASCADE,
    author TEXT NOT NULL, revision TEXT NOT NULL, updated TEXT NOT NULL, draft TEXT
  );
