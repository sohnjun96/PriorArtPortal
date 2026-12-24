-- Keep one versioned portal notice per bureau.
CREATE TABLE IF NOT EXISTS portal_notices (
    bureau TEXT PRIMARY KEY, version INTEGER NOT NULL, markdown TEXT NOT NULL, updated TEXT NOT NULL
  );
