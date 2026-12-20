-- Portal v1 initial schema. Add new migrations for subsequent changes.
CREATE TABLE IF NOT EXISTS portal_users (
    id TEXT PRIMARY KEY, bureau TEXT NOT NULL, division TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0 CHECK(is_admin IN (0,1)),
    code_hash TEXT UNIQUE, disabled_at TEXT, created_at TEXT NOT NULL
  );

CREATE TABLE IF NOT EXISTS portal_grants (
    user_id TEXT NOT NULL REFERENCES portal_users(id), bureau TEXT NOT NULL,
    PRIMARY KEY (user_id, bureau)
  );

CREATE TABLE IF NOT EXISTS portal_sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES portal_users(id), expires_at TEXT NOT NULL
  );

CREATE INDEX IF NOT EXISTS portal_sessions_expiry ON portal_sessions(expires_at);

CREATE INDEX IF NOT EXISTS portal_sessions_user ON portal_sessions(user_id);

CREATE TABLE IF NOT EXISTS portal_api_keys (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES portal_users(id), bureau TEXT NOT NULL,
    label TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, revoked_at TEXT
  );

CREATE INDEX IF NOT EXISTS portal_api_keys_owner ON portal_api_keys(user_id, bureau, revoked_at);

CREATE TABLE IF NOT EXISTS portal_auth_events (
    id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, action TEXT NOT NULL, target_id TEXT NOT NULL,
    bureau TEXT NOT NULL, created_at TEXT NOT NULL
  );

CREATE TABLE IF NOT EXISTS portal_policies (
    bureau TEXT PRIMARY KEY, version INTEGER NOT NULL, policy TEXT NOT NULL
  );

CREATE TABLE IF NOT EXISTS portal_lookups (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, bureau TEXT NOT NULL, snapshot TEXT NOT NULL, expires TEXT NOT NULL
  );

CREATE INDEX IF NOT EXISTS portal_lookup_expiry ON portal_lookups(expires);

CREATE TABLE IF NOT EXISTS portal_requests (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, bureau TEXT NOT NULL, division TEXT NOT NULL,
    number TEXT NOT NULL, title TEXT NOT NULL, cpc TEXT NOT NULL, claim_id TEXT NOT NULL, claims TEXT NOT NULL,
    reference_date TEXT NOT NULL, notes TEXT NOT NULL, targets TEXT NOT NULL, policy TEXT NOT NULL,
    created TEXT NOT NULL, cancelled TEXT
  );

CREATE INDEX IF NOT EXISTS portal_request_owner ON portal_requests(owner,bureau,created);

CREATE INDEX IF NOT EXISTS portal_request_bureau ON portal_requests(bureau,created);

CREATE UNIQUE INDEX IF NOT EXISTS portal_request_active ON portal_requests(owner,number,claim_id) WHERE cancelled IS NULL;

CREATE TABLE IF NOT EXISTS portal_jobs (
    id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES portal_requests(id), model TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('queued','in_progress','failed','delivered','cancelled')),
    assignee TEXT, lease TEXT, expires TEXT, failure TEXT, revision INTEGER NOT NULL DEFAULT 0,
    result_id TEXT, version INTEGER NOT NULL DEFAULT 0,
    UNIQUE(request_id, model)
  );

CREATE INDEX IF NOT EXISTS portal_job_queue ON portal_jobs(state,expires);

CREATE TABLE IF NOT EXISTS portal_results (
    id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES portal_jobs(id), version INTEGER NOT NULL,
    author TEXT NOT NULL, delivered TEXT NOT NULL, searched TEXT NOT NULL,
    model_version TEXT NOT NULL, method_version TEXT NOT NULL, overall_md TEXT NOT NULL, shortfall TEXT NOT NULL,
    UNIQUE(job_id,version)
  );

CREATE TABLE IF NOT EXISTS portal_citations (
    id TEXT PRIMARY KEY, result_id TEXT NOT NULL REFERENCES portal_results(id), rank INTEGER NOT NULL,
    citation TEXT NOT NULL, report_md TEXT NOT NULL, UNIQUE(result_id,rank)
  );

CREATE TABLE IF NOT EXISTS portal_evaluations (
    result_id TEXT PRIMARY KEY REFERENCES portal_results(id), owner TEXT NOT NULL,
    comment TEXT NOT NULL, updated TEXT NOT NULL
  );

CREATE TABLE IF NOT EXISTS portal_ratings (
    citation_id TEXT PRIMARY KEY REFERENCES portal_citations(id), result_id TEXT NOT NULL REFERENCES portal_evaluations(result_id),
    score INTEGER NOT NULL CHECK(score BETWEEN 1 AND 5), cited INTEGER CHECK(cited IN (0,1))
  );

CREATE INDEX IF NOT EXISTS portal_rating_result ON portal_ratings(result_id);

CREATE TABLE IF NOT EXISTS portal_events (
    id TEXT PRIMARY KEY, actor TEXT NOT NULL, bureau TEXT NOT NULL, action TEXT NOT NULL,
    resource TEXT NOT NULL, created TEXT NOT NULL, detail TEXT NOT NULL
  );

CREATE INDEX IF NOT EXISTS portal_event_lookup ON portal_events(bureau,created);

CREATE TABLE IF NOT EXISTS portal_replays (
    actor TEXT NOT NULL, bureau TEXT NOT NULL, operation TEXT NOT NULL, token TEXT NOT NULL,
    fingerprint TEXT NOT NULL, response TEXT NOT NULL, created TEXT NOT NULL,
    PRIMARY KEY(actor,bureau,operation,token)
  );

CREATE TABLE IF NOT EXISTS portal_guard (ok INTEGER NOT NULL CONSTRAINT portal_stale CHECK(ok=1));
