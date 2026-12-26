-- Keep private citation memos and evaluation drafts per delivery version.
CREATE TABLE IF NOT EXISTS portal_evaluation_work (
    result_id TEXT PRIMARY KEY REFERENCES portal_results(id) ON DELETE CASCADE,
    revision TEXT NOT NULL, draft TEXT, memos TEXT NOT NULL
  );
