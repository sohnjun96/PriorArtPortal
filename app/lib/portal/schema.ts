export const PORTAL_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS portal_policies (
    bureau TEXT PRIMARY KEY, version INTEGER NOT NULL, policy TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS portal_lookups (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, bureau TEXT NOT NULL, snapshot TEXT NOT NULL, expires TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS portal_lookup_expiry ON portal_lookups(expires)',
  `CREATE TABLE IF NOT EXISTS portal_requests (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, bureau TEXT NOT NULL, division TEXT NOT NULL,
    number TEXT NOT NULL, title TEXT NOT NULL, cpc TEXT NOT NULL, claim_id TEXT NOT NULL, claims TEXT NOT NULL,
    reference_date TEXT NOT NULL, notes TEXT NOT NULL, targets TEXT NOT NULL, policy TEXT NOT NULL,
    created TEXT NOT NULL, cancelled TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS portal_request_owner ON portal_requests(owner,bureau,created)',
  'CREATE INDEX IF NOT EXISTS portal_request_bureau ON portal_requests(bureau,created)',
  'CREATE UNIQUE INDEX IF NOT EXISTS portal_request_active ON portal_requests(owner,number,claim_id) WHERE cancelled IS NULL',
  `CREATE TABLE IF NOT EXISTS portal_jobs (
    id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES portal_requests(id), model TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('queued','in_progress','failed','delivered','cancelled')),
    assignee TEXT, lease TEXT, expires TEXT, failure TEXT, revision INTEGER NOT NULL DEFAULT 0,
    result_id TEXT, version INTEGER NOT NULL DEFAULT 0,
    UNIQUE(request_id, model)
  )`,
  'CREATE INDEX IF NOT EXISTS portal_job_queue ON portal_jobs(state,expires)',
  `CREATE TABLE IF NOT EXISTS portal_results (
    id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES portal_jobs(id), version INTEGER NOT NULL,
    author TEXT NOT NULL, delivered TEXT NOT NULL, searched TEXT NOT NULL,
    model_version TEXT NOT NULL, method_version TEXT NOT NULL, overall_md TEXT NOT NULL, shortfall TEXT NOT NULL,
    UNIQUE(job_id,version)
  )`,
  `CREATE TABLE IF NOT EXISTS portal_citations (
    id TEXT PRIMARY KEY, result_id TEXT NOT NULL REFERENCES portal_results(id), rank INTEGER NOT NULL,
    citation TEXT NOT NULL, report_md TEXT NOT NULL, UNIQUE(result_id,rank)
  )`,
  `CREATE TABLE IF NOT EXISTS portal_evaluations (
    result_id TEXT PRIMARY KEY REFERENCES portal_results(id), owner TEXT NOT NULL,
    comment TEXT NOT NULL, updated TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS portal_ratings (
    citation_id TEXT PRIMARY KEY REFERENCES portal_citations(id), result_id TEXT NOT NULL REFERENCES portal_evaluations(result_id),
    score INTEGER NOT NULL CHECK(score BETWEEN 1 AND 5), cited INTEGER CHECK(cited IN (0,1))
  )`,
  'CREATE INDEX IF NOT EXISTS portal_rating_result ON portal_ratings(result_id)',
  `CREATE TABLE IF NOT EXISTS portal_events (
    id TEXT PRIMARY KEY, actor TEXT NOT NULL, bureau TEXT NOT NULL, action TEXT NOT NULL,
    resource TEXT NOT NULL, created TEXT NOT NULL, detail TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS portal_event_lookup ON portal_events(bureau,created)',
  `CREATE TABLE IF NOT EXISTS portal_replays (
    actor TEXT NOT NULL, bureau TEXT NOT NULL, operation TEXT NOT NULL, token TEXT NOT NULL,
    fingerprint TEXT NOT NULL, response TEXT NOT NULL, created TEXT NOT NULL,
    PRIMARY KEY(actor,bureau,operation,token)
  )`,
  // A zero-row compare-and-set must abort the entire D1 batch, including any later writes.
  'CREATE TABLE IF NOT EXISTS portal_guard (ok INTEGER NOT NULL CONSTRAINT portal_stale CHECK(ok=1))',
];

// Only old claims have a deadline. Both statements use portal_job_queue(state, expires).
export const INDEFINITE_JOBS = [
  `UPDATE portal_jobs SET state='queued',assignee=NULL,lease=NULL,expires=NULL,revision=revision+1
    WHERE state='in_progress' AND expires<=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  `UPDATE portal_jobs SET expires=NULL
    WHERE state='in_progress' AND expires IS NOT NULL`,
];

export const REQUEST_QUOTAS = [
  'CREATE INDEX IF NOT EXISTS portal_request_quota ON portal_requests(bureau,owner) WHERE cancelled IS NULL',
];

export const BUREAU_NOTICES = [
  `CREATE TABLE IF NOT EXISTS portal_notices (
    bureau TEXT PRIMARY KEY, version INTEGER NOT NULL, markdown TEXT NOT NULL, updated TEXT NOT NULL
  )`,
];

export const UTILIZATION_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS portal_utilization (
    request_id TEXT NOT NULL REFERENCES portal_requests(id), mode TEXT NOT NULL CHECK(mode IN ('after','latest')),
    delivery_revision INTEGER NOT NULL, checked TEXT NOT NULL, assessment TEXT NOT NULL,
    PRIMARY KEY(request_id,mode)
  )`,
];

export const NOTICE_CHECKS = [
  `CREATE TABLE IF NOT EXISTS portal_notice_checks (
    request_id TEXT PRIMARY KEY REFERENCES portal_requests(id), token TEXT NOT NULL, expires TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS portal_kipris_slots (
    id INTEGER PRIMARY KEY CHECK(id BETWEEN 1 AND 50), scheduled_ms INTEGER NOT NULL, available_ms INTEGER NOT NULL
  )`,
  `WITH RECURSIVE slots(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM slots WHERE n<50)
    INSERT OR IGNORE INTO portal_kipris_slots SELECT n,0,0 FROM slots`,
];

// The assignment ID is also the lease of each job claimed together. Releasing
// or delivering a job already clears its lease in the existing portal workflow.
export const PC_ASSIGNMENTS = [
  `CREATE TABLE IF NOT EXISTS portal_pc_assignments (
    id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES portal_requests(id),
    key_id TEXT NOT NULL REFERENCES portal_api_keys(id), batch_id TEXT NOT NULL, created TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS portal_pc_key ON portal_pc_assignments(key_id,id)',
  'CREATE INDEX IF NOT EXISTS portal_pc_batch ON portal_pc_assignments(batch_id,request_id)',
  "CREATE INDEX IF NOT EXISTS portal_pc_active ON portal_jobs(assignee,lease) WHERE state='in_progress'",
  "CREATE INDEX IF NOT EXISTS portal_pc_open ON portal_jobs(state,request_id) WHERE state='queued' OR state='in_progress'",
];

// Draft scores never enter the submitted ratings used by statistics and manager views.
export const EVALUATION_WORK = [
  `CREATE TABLE IF NOT EXISTS portal_evaluation_work (
    result_id TEXT PRIMARY KEY REFERENCES portal_results(id) ON DELETE CASCADE,
    revision TEXT NOT NULL, draft TEXT, memos TEXT NOT NULL
  )`,
];

export const REQUEST_MEMOS = [
  `CREATE TABLE IF NOT EXISTS portal_request_memos (
    request_id TEXT NOT NULL REFERENCES portal_requests(id) ON DELETE CASCADE,
    owner TEXT NOT NULL, revision TEXT NOT NULL, memo TEXT NOT NULL,
    PRIMARY KEY(request_id,owner)
  )`,
];

export const MANUAL_UTILIZATION = [
  `CREATE TABLE IF NOT EXISTS portal_manual_utilization (
    request_id TEXT PRIMARY KEY REFERENCES portal_requests(id) ON DELETE CASCADE,
    delivery_revision INTEGER NOT NULL, revision TEXT NOT NULL, updated TEXT NOT NULL, actor TEXT NOT NULL,
    decision TEXT NOT NULL
  )`,
];

// Changes to the assignment or published version invalidate its private working copy.
export const DELIVERY_DRAFTS = [
  `CREATE TABLE IF NOT EXISTS portal_delivery_drafts (
    job_id TEXT PRIMARY KEY REFERENCES portal_jobs(id) ON DELETE CASCADE,
    author TEXT NOT NULL, revision TEXT NOT NULL, updated TEXT NOT NULL, draft TEXT
  )`,
];

export const FAMILY_CACHE = [
  `CREATE TABLE IF NOT EXISTS portal_family_cache (
    lookup TEXT PRIMARY KEY, expires TEXT NOT NULL, metadata TEXT NOT NULL
  )`,
];

// One row per published result version. Scope, cancellation and the current
// version are still resolved from requests/jobs at read time. This view is
// also the source of truth for rebuilding an individual corrected result.
export const RESULT_STATS = [
  'CREATE INDEX IF NOT EXISTS portal_request_report ON portal_requests(bureau,created,id) WHERE cancelled IS NULL',
  `CREATE TABLE IF NOT EXISTS portal_result_stats (
    result_id TEXT PRIMARY KEY REFERENCES portal_results(id) ON DELETE CASCADE,
    documents INTEGER NOT NULL DEFAULT 0, ratings INTEGER NOT NULL DEFAULT 0,
    confirmed INTEGER NOT NULL DEFAULT 0, cited INTEGER NOT NULL DEFAULT 0,
    points INTEGER NOT NULL DEFAULT 0, higher INTEGER NOT NULL DEFAULT 0,
    equal INTEGER NOT NULL DEFAULT 0, lower INTEGER NOT NULL DEFAULT 0
  ) WITHOUT ROWID`,
  `CREATE VIEW IF NOT EXISTS portal_result_counts AS
    SELECT s.id AS result_id,(SELECT COUNT(*) FROM portal_citations a WHERE a.result_id=s.id) AS documents,
      COUNT(t.score) AS ratings,COUNT(t.cited) AS confirmed,coalesce(SUM(t.cited),0) AS cited,
      coalesce(SUM(t.score),0) AS points,COUNT(*) FILTER (WHERE t.score>=4) AS higher,
      COUNT(*) FILTER (WHERE t.score=3) AS equal,COUNT(*) FILTER (WHERE t.score<=2) AS lower
    FROM portal_results s LEFT JOIN portal_ratings t ON t.result_id=s.id GROUP BY s.id`,
  'INSERT OR IGNORE INTO portal_result_stats SELECT * FROM portal_result_counts',
  `CREATE TRIGGER IF NOT EXISTS portal_stats_citation_insert AFTER INSERT ON portal_citations BEGIN
    INSERT INTO portal_result_stats(result_id,documents) VALUES(NEW.result_id,1)
    ON CONFLICT(result_id) DO UPDATE SET documents=documents+1;
  END`,
  `CREATE TRIGGER IF NOT EXISTS portal_stats_rating_insert AFTER INSERT ON portal_ratings BEGIN
    INSERT INTO portal_result_stats(result_id,ratings,confirmed,cited,points,higher,equal,lower)
    VALUES(NEW.result_id,1,NEW.cited IS NOT NULL,coalesce(NEW.cited,0),NEW.score,NEW.score>=4,NEW.score=3,NEW.score<=2)
    ON CONFLICT(result_id) DO UPDATE SET ratings=ratings+1,confirmed=confirmed+excluded.confirmed,
      cited=cited+excluded.cited,points=points+excluded.points,higher=higher+excluded.higher,
      equal=equal+excluded.equal,lower=lower+excluded.lower;
  END`,
  `CREATE TRIGGER IF NOT EXISTS portal_stats_citation_update AFTER UPDATE OF result_id ON portal_citations BEGIN
    INSERT OR REPLACE INTO portal_result_stats SELECT * FROM portal_result_counts WHERE result_id IN (OLD.result_id,NEW.result_id);
  END`,
  `CREATE TRIGGER IF NOT EXISTS portal_stats_citation_delete AFTER DELETE ON portal_citations BEGIN
    INSERT OR REPLACE INTO portal_result_stats SELECT * FROM portal_result_counts WHERE result_id=OLD.result_id;
  END`,
  `CREATE TRIGGER IF NOT EXISTS portal_stats_rating_update AFTER UPDATE OF result_id,score,cited ON portal_ratings BEGIN
    INSERT OR REPLACE INTO portal_result_stats SELECT * FROM portal_result_counts WHERE result_id IN (OLD.result_id,NEW.result_id);
  END`,
  `CREATE TRIGGER IF NOT EXISTS portal_stats_rating_delete AFTER DELETE ON portal_ratings BEGIN
    INSERT OR REPLACE INTO portal_result_stats SELECT * FROM portal_result_counts WHERE result_id=OLD.result_id;
  END`,
  'PRAGMA optimize',
];

let initialized: Promise<void> | undefined;
export async function initPortal(db: D1Database) {
  initialized ??= db.batch([...PORTAL_SCHEMA, ...INDEFINITE_JOBS, ...REQUEST_QUOTAS, ...BUREAU_NOTICES, ...UTILIZATION_SCHEMA,
    ...NOTICE_CHECKS, ...PC_ASSIGNMENTS, ...EVALUATION_WORK, ...REQUEST_MEMOS, ...MANUAL_UTILIZATION,
    ...DELIVERY_DRAFTS, ...FAMILY_CACHE,
    "SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='portal_stats_rating_delete'",
  ].map(sql => db.prepare(sql)))
    .then(async results => {
      // D1 batches are atomic. The last trigger marks a completed installation
      // even on empty databases. Avoid a historical scan on each worker start.
      if (!results.at(-1)?.results.length) await db.batch(RESULT_STATS.map(sql => db.prepare(sql)));
    }).catch(error => { initialized = undefined; throw error; });
  await initialized;
}
