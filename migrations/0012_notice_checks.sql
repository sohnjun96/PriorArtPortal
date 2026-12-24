-- Coordinate notice assessments and pace KIPRIS Plus requests.
CREATE TABLE IF NOT EXISTS portal_notice_checks (
    request_id TEXT PRIMARY KEY REFERENCES portal_requests(id), token TEXT NOT NULL, expires TEXT NOT NULL
  );

CREATE TABLE IF NOT EXISTS portal_kipris_slots (
    id INTEGER PRIMARY KEY CHECK(id BETWEEN 1 AND 50), scheduled_ms INTEGER NOT NULL, available_ms INTEGER NOT NULL
  );

WITH RECURSIVE slots(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM slots WHERE n<50)
    INSERT OR IGNORE INTO portal_kipris_slots SELECT n,0,0 FROM slots;
