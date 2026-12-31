-- Reserve login names for password accounts and keep historical report ownership separate.
CREATE TABLE IF NOT EXISTS portal_account_logins (
    user_id TEXT PRIMARY KEY REFERENCES portal_passwords(user_id),
    scope TEXT NOT NULL CHECK(scope IN ('sample','live')), login_id TEXT NOT NULL,
    UNIQUE (scope,login_id)
  );

INSERT INTO portal_account_logins (user_id,scope,login_id)
    SELECT l.user_id,l.scope,l.login_id FROM portal_org_logins l
    JOIN portal_passwords p ON p.user_id=l.user_id
    WHERE NOT EXISTS (SELECT 1 FROM portal_account_logins a WHERE a.user_id=l.user_id);

CREATE VIEW IF NOT EXISTS portal_report_logins AS
    SELECT user_id,login_id FROM portal_account_logins
    UNION ALL
    SELECT l.user_id,l.login_id FROM portal_org_logins l
    WHERE NOT EXISTS (SELECT 1 FROM portal_account_logins a WHERE a.user_id=l.user_id)
      AND NOT EXISTS (SELECT 1 FROM portal_account_logins a WHERE a.scope=l.scope AND a.login_id=l.login_id);
