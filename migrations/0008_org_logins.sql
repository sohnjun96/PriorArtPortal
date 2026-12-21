-- Scope login names to a bureau and division, retaining existing user IDs.
CREATE TABLE IF NOT EXISTS portal_org_logins (
    scope TEXT NOT NULL CHECK(scope IN ('sample','live')),
    bureau TEXT NOT NULL, division TEXT NOT NULL, login_id TEXT NOT NULL,
    user_id TEXT NOT NULL UNIQUE REFERENCES portal_users(id),
    PRIMARY KEY (scope,bureau,division,login_id)
  );

INSERT INTO portal_org_logins (scope,bureau,division,login_id,user_id)
    SELECT l.scope,u.bureau,u.division,l.login_id,l.user_id
    FROM portal_login_ids l JOIN portal_users u ON u.id=l.user_id
    WHERE NOT EXISTS (SELECT 1 FROM portal_org_logins n WHERE n.user_id=l.user_id);
