-- Keep a private overall memo for each completed request.
CREATE TABLE IF NOT EXISTS portal_request_memos (
    request_id TEXT NOT NULL REFERENCES portal_requests(id) ON DELETE CASCADE,
    owner TEXT NOT NULL, revision TEXT NOT NULL, memo TEXT NOT NULL,
    PRIMARY KEY(request_id,owner)
  );
