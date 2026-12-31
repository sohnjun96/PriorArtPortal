-- Manager-provisioned passwords and unique new login names. Retain existing users and flag old collisions.
CREATE TABLE IF NOT EXISTS portal_passwords (
    user_id TEXT PRIMARY KEY REFERENCES portal_users(id),
    password_hash TEXT NOT NULL, must_change INTEGER NOT NULL CHECK(must_change IN (0,1))
  );

CREATE INDEX IF NOT EXISTS portal_login_by_name ON portal_org_logins(scope,login_id);

CREATE TRIGGER IF NOT EXISTS portal_unique_login_insert BEFORE INSERT ON portal_org_logins
    WHEN EXISTS (SELECT 1 FROM portal_org_logins WHERE scope=NEW.scope AND login_id=NEW.login_id AND user_id<>NEW.user_id)
    BEGIN SELECT RAISE(ABORT,'portal_login_conflict'); END;

CREATE TRIGGER IF NOT EXISTS portal_unique_login_update BEFORE UPDATE OF scope,login_id ON portal_org_logins
    WHEN EXISTS (SELECT 1 FROM portal_org_logins WHERE scope=NEW.scope AND login_id=NEW.login_id AND user_id<>NEW.user_id)
    BEGIN SELECT RAISE(ABORT,'portal_login_conflict'); END;
