-- Maintain per-result document and submitted rating aggregates.
CREATE INDEX IF NOT EXISTS portal_request_report ON portal_requests(bureau,created,id) WHERE cancelled IS NULL;

CREATE TABLE IF NOT EXISTS portal_result_stats (
    result_id TEXT PRIMARY KEY REFERENCES portal_results(id) ON DELETE CASCADE,
    documents INTEGER NOT NULL DEFAULT 0, ratings INTEGER NOT NULL DEFAULT 0,
    confirmed INTEGER NOT NULL DEFAULT 0, cited INTEGER NOT NULL DEFAULT 0,
    points INTEGER NOT NULL DEFAULT 0, higher INTEGER NOT NULL DEFAULT 0,
    equal INTEGER NOT NULL DEFAULT 0, lower INTEGER NOT NULL DEFAULT 0
  ) WITHOUT ROWID;

CREATE VIEW IF NOT EXISTS portal_result_counts AS
    SELECT s.id AS result_id,(SELECT COUNT(*) FROM portal_citations a WHERE a.result_id=s.id) AS documents,
      COUNT(t.score) AS ratings,COUNT(t.cited) AS confirmed,coalesce(SUM(t.cited),0) AS cited,
      coalesce(SUM(t.score),0) AS points,COUNT(*) FILTER (WHERE t.score>=4) AS higher,
      COUNT(*) FILTER (WHERE t.score=3) AS equal,COUNT(*) FILTER (WHERE t.score<=2) AS lower
    FROM portal_results s LEFT JOIN portal_ratings t ON t.result_id=s.id GROUP BY s.id;

INSERT OR IGNORE INTO portal_result_stats SELECT * FROM portal_result_counts;

CREATE TRIGGER IF NOT EXISTS portal_stats_citation_insert AFTER INSERT ON portal_citations BEGIN
    INSERT INTO portal_result_stats(result_id,documents) VALUES(NEW.result_id,1)
    ON CONFLICT(result_id) DO UPDATE SET documents=documents+1;
  END;

CREATE TRIGGER IF NOT EXISTS portal_stats_rating_insert AFTER INSERT ON portal_ratings BEGIN
    INSERT INTO portal_result_stats(result_id,ratings,confirmed,cited,points,higher,equal,lower)
    VALUES(NEW.result_id,1,NEW.cited IS NOT NULL,coalesce(NEW.cited,0),NEW.score,NEW.score>=4,NEW.score=3,NEW.score<=2)
    ON CONFLICT(result_id) DO UPDATE SET ratings=ratings+1,confirmed=confirmed+excluded.confirmed,
      cited=cited+excluded.cited,points=points+excluded.points,higher=higher+excluded.higher,
      equal=equal+excluded.equal,lower=lower+excluded.lower;
  END;

CREATE TRIGGER IF NOT EXISTS portal_stats_citation_update AFTER UPDATE OF result_id ON portal_citations BEGIN
    INSERT OR REPLACE INTO portal_result_stats SELECT * FROM portal_result_counts WHERE result_id IN (OLD.result_id,NEW.result_id);
  END;

CREATE TRIGGER IF NOT EXISTS portal_stats_citation_delete AFTER DELETE ON portal_citations BEGIN
    INSERT OR REPLACE INTO portal_result_stats SELECT * FROM portal_result_counts WHERE result_id=OLD.result_id;
  END;

CREATE TRIGGER IF NOT EXISTS portal_stats_rating_update AFTER UPDATE OF result_id,score,cited ON portal_ratings BEGIN
    INSERT OR REPLACE INTO portal_result_stats SELECT * FROM portal_result_counts WHERE result_id IN (OLD.result_id,NEW.result_id);
  END;

CREATE TRIGGER IF NOT EXISTS portal_stats_rating_delete AFTER DELETE ON portal_ratings BEGIN
    INSERT OR REPLACE INTO portal_result_stats SELECT * FROM portal_result_counts WHERE result_id=OLD.result_id;
  END;

PRAGMA optimize;
