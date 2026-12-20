-- Requeue expired claims and preserve active assignments without deadlines.
UPDATE portal_jobs SET state='queued',assignee=NULL,lease=NULL,expires=NULL,revision=revision+1
    WHERE state='in_progress' AND expires<=strftime('%Y-%m-%dT%H:%M:%fZ','now');

UPDATE portal_jobs SET expires=NULL
    WHERE state='in_progress' AND expires IS NOT NULL;
