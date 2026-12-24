-- Keep automated assessments separate from manual ratings.
CREATE TABLE IF NOT EXISTS portal_utilization (
    request_id TEXT NOT NULL REFERENCES portal_requests(id), mode TEXT NOT NULL CHECK(mode IN ('after','latest')),
    delivery_revision INTEGER NOT NULL, checked TEXT NOT NULL, assessment TEXT NOT NULL,
    PRIMARY KEY(request_id,mode)
  );
