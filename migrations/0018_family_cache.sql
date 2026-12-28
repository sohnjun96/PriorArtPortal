-- Cache public patent identifiers and publication dates only.
CREATE TABLE IF NOT EXISTS portal_family_cache (
    lookup TEXT PRIMARY KEY, expires TEXT NOT NULL, metadata TEXT NOT NULL
  );
