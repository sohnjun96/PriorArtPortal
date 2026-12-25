-- Assign pending model jobs by request and PC automation key.
CREATE TABLE IF NOT EXISTS portal_pc_assignments (
    id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES portal_requests(id),
    key_id TEXT NOT NULL REFERENCES portal_api_keys(id), batch_id TEXT NOT NULL, created TEXT NOT NULL
  );

CREATE INDEX IF NOT EXISTS portal_pc_key ON portal_pc_assignments(key_id,id);

CREATE INDEX IF NOT EXISTS portal_pc_batch ON portal_pc_assignments(batch_id,request_id);

CREATE INDEX IF NOT EXISTS portal_pc_active ON portal_jobs(assignee,lease) WHERE state='in_progress';

CREATE INDEX IF NOT EXISTS portal_pc_open ON portal_jobs(state,request_id) WHERE state='queued' OR state='in_progress';
