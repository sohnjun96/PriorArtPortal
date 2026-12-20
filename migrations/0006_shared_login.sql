-- Portal login names and shared access codes. No credentials are seeded.
CREATE TABLE IF NOT EXISTS portal_login_ids (
    scope TEXT NOT NULL CHECK(scope IN ('sample','live')), login_id TEXT NOT NULL,
    user_id TEXT NOT NULL UNIQUE REFERENCES portal_users(id),
    PRIMARY KEY (scope, login_id)
  );

CREATE TABLE IF NOT EXISTS portal_access_codes (
    purpose TEXT PRIMARY KEY CHECK(purpose IN ('shared','admin')),
    code_hash TEXT NOT NULL UNIQUE CHECK(length(code_hash)=64)
  );

CREATE TABLE IF NOT EXISTS portal_login_failures (
    source TEXT PRIMARY KEY, failures INTEGER NOT NULL, expires TEXT NOT NULL
  );

CREATE INDEX IF NOT EXISTS portal_login_failure_expiry ON portal_login_failures(expires);
