-- Count non-cancelled requests per bureau and examiner.
CREATE INDEX IF NOT EXISTS portal_request_quota ON portal_requests(bureau,owner) WHERE cancelled IS NULL;
