import { managedBureaus, SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { envValue } from '@/app/lib/runtime-env';
import { parseLoginId } from './accounts';
import { equalSecret, hashPassword, reserveAttempt, verifyPassword } from './passwords';
import { organizations } from './auth-organizations';
import { PortalError, conflict, digest, id, iso, required, value } from './common';

export type Actor = {
  id: string;
  loginId?: string;
  bureau: string;
  division: string;
  role: 'examiner' | 'frontier' | 'admin';
  frontierBureaus: string[];
  via?: 'session' | 'key';
  keyId?: string;
};

export const AUTH_SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS portal_users (
    id TEXT PRIMARY KEY, bureau TEXT NOT NULL, division TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0 CHECK(is_admin IN (0,1)),
    code_hash TEXT UNIQUE, disabled_at TEXT, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS portal_grants (
    user_id TEXT NOT NULL REFERENCES portal_users(id), bureau TEXT NOT NULL,
    PRIMARY KEY (user_id, bureau)
  )`,
  `CREATE TABLE IF NOT EXISTS portal_sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES portal_users(id), expires_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS portal_sessions_expiry ON portal_sessions(expires_at)',
  'CREATE INDEX IF NOT EXISTS portal_sessions_user ON portal_sessions(user_id)',
  `CREATE TABLE IF NOT EXISTS portal_api_keys (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES portal_users(id), bureau TEXT NOT NULL,
    label TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, revoked_at TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS portal_api_keys_owner ON portal_api_keys(user_id, bureau, revoked_at)',
  `CREATE TABLE IF NOT EXISTS portal_auth_events (
    id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, action TEXT NOT NULL, target_id TEXT NOT NULL,
    bureau TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
];

// Keep the internal user ID stable for requests, evaluations and frontier grants.
export const LOGIN_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS portal_login_ids (
    scope TEXT NOT NULL CHECK(scope IN ('sample','live')), login_id TEXT NOT NULL,
    user_id TEXT NOT NULL UNIQUE REFERENCES portal_users(id),
    PRIMARY KEY (scope, login_id)
  )`,
  `CREATE TABLE IF NOT EXISTS portal_access_codes (
    purpose TEXT PRIMARY KEY CHECK(purpose IN ('shared','admin')),
    code_hash TEXT NOT NULL UNIQUE CHECK(length(code_hash)=64)
  )`,
  `CREATE TABLE IF NOT EXISTS portal_login_failures (
    source TEXT PRIMARY KEY, failures INTEGER NOT NULL, expires TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS portal_login_failure_expiry ON portal_login_failures(expires)',
];

// Keep the previous table as the migration source. Never overwrite a user's
// current organization or revive the old mapping after a profile change.
export const ORG_LOGIN_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS portal_org_logins (
    scope TEXT NOT NULL CHECK(scope IN ('sample','live')),
    bureau TEXT NOT NULL, division TEXT NOT NULL, login_id TEXT NOT NULL,
    user_id TEXT NOT NULL UNIQUE REFERENCES portal_users(id),
    PRIMARY KEY (scope,bureau,division,login_id)
  )`,
  `INSERT INTO portal_org_logins (scope,bureau,division,login_id,user_id)
    SELECT l.scope,u.bureau,u.division,l.login_id,l.user_id
    FROM portal_login_ids l JOIN portal_users u ON u.id=l.user_id
    WHERE NOT EXISTS (SELECT 1 FROM portal_org_logins n WHERE n.user_id=l.user_id)`,
];

// Old divisions could legitimately use the same name. Keep those rows intact
// until a manager renames them. Enforce uniqueness even for concurrent writes.
export const PASSWORD_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS portal_passwords (
    user_id TEXT PRIMARY KEY REFERENCES portal_users(id),
    password_hash TEXT NOT NULL, must_change INTEGER NOT NULL CHECK(must_change IN (0,1))
  )`,
  'CREATE INDEX IF NOT EXISTS portal_login_by_name ON portal_org_logins(scope,login_id)',
  `CREATE TRIGGER IF NOT EXISTS portal_unique_login_insert BEFORE INSERT ON portal_org_logins
    WHEN EXISTS (SELECT 1 FROM portal_org_logins WHERE scope=NEW.scope AND login_id=NEW.login_id AND user_id<>NEW.user_id)
    BEGIN SELECT RAISE(ABORT,'portal_login_conflict'); END`,
  `CREATE TRIGGER IF NOT EXISTS portal_unique_login_update BEFORE UPDATE OF scope,login_id ON portal_org_logins
    WHEN EXISTS (SELECT 1 FROM portal_org_logins WHERE scope=NEW.scope AND login_id=NEW.login_id AND user_id<>NEW.user_id)
    BEGIN SELECT RAISE(ABORT,'portal_login_conflict'); END`,
];

// Only accounts provisioned with a password own a sign-in name. Keep the
// historical directory intact for reports, separate from the new namespace.
export const ACCOUNT_LOGIN_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS portal_account_logins (
    user_id TEXT PRIMARY KEY REFERENCES portal_passwords(user_id),
    scope TEXT NOT NULL CHECK(scope IN ('sample','live')), login_id TEXT NOT NULL,
    UNIQUE (scope,login_id)
  )`,
  `INSERT INTO portal_account_logins (user_id,scope,login_id)
    SELECT l.user_id,l.scope,l.login_id FROM portal_org_logins l
    JOIN portal_passwords p ON p.user_id=l.user_id
    WHERE NOT EXISTS (SELECT 1 FROM portal_account_logins a WHERE a.user_id=l.user_id)`,
  `CREATE VIEW IF NOT EXISTS portal_report_logins AS
    SELECT user_id,login_id FROM portal_account_logins
    UNION ALL
    SELECT l.user_id,l.login_id FROM portal_org_logins l
    WHERE NOT EXISTS (SELECT 1 FROM portal_account_logins a WHERE a.user_id=l.user_id)
      AND NOT EXISTS (SELECT 1 FROM portal_account_logins a WHERE a.scope=l.scope AND a.login_id=l.login_id)`,
];

export const ACTIVITY_INDEX = [
  'CREATE INDEX IF NOT EXISTS portal_auth_event_lookup ON portal_auth_events(bureau,created_at)',
];

const ready = new WeakMap<D1Database, Promise<void>>();
async function init(db: D1Database) {
  if (!ready.has(db)) {
    ready.set(db, db.batch([...AUTH_SCHEMA, ...LOGIN_SCHEMA, ...ORG_LOGIN_SCHEMA, ...PASSWORD_SCHEMA, ...ACCOUNT_LOGIN_SCHEMA, ...ACTIVITY_INDEX]
      .map(sql => db.prepare(sql))).then(() => undefined)
      .catch(error => { ready.delete(db); throw error; }));
  }
  await ready.get(db);
}

const ADMIN_ID = 'portal-admin';
const MAX_AGE = 8 * 3600;
const sample = (bureau: string) => bureau === SAMPLE_BUREAU;
const loginScope = (bureau: string) => sample(bureau) ? 'sample' : 'live';
const unauthorized = () => new PortalError(401, '아이디 또는 비밀번호를 확인해 주세요.', 'UNAUTHENTICATED');
const forbidden = () => new PortalError(403, '해당 작업을 수행할 권한이 없습니다.', 'FORBIDDEN');
const notFound = () => new PortalError(404, '대상을 찾을 수 없습니다.', 'NOT_FOUND');

function randomToken(prefix: string) {
  return prefix + Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
}

// Keep the existing dedicated admin secret and the D1 fallback so a deployed
// administrator can provision the first password accounts after the upgrade.
async function adminHash(db: D1Database) {
  const configured = envValue('PORTAL_ADMIN_CODE');
  if (configured) return configured.length >= 32 && configured.length <= 256 ? digest(configured) : null;
  const row = await db.prepare("SELECT code_hash FROM portal_access_codes WHERE purpose='admin'")
    .first<{code_hash:string}>();
  return row?.code_hash ?? null;
}

async function fingerprint(db: D1Database, token: string) {
  if (!token.startsWith('root_')) return digest(token);
  const binding = await adminHash(db);
  if (!binding) return null;
  // Existing administrator PC keys were issued using the original Pages secret.
  if (token.startsWith('root_pk_') && envValue('PORTAL_ADMIN_CODE'))
    return digest(token + '\n' + envValue('PORTAL_ADMIN_CODE'));
  return digest(token + '\n' + binding);
}

function cookieName(request: Request, bureau: string) {
  const secure = new URL(request.url).protocol === 'https:';
  return (secure ? '__Host-' : '') + (sample(bureau) ? 'portal_sample' : 'portal_session');
}

function cookieValue(request: Request, bureau: string) {
  const prefix = cookieName(request, bureau) + '=';
  const raw = request.headers.get('cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(prefix))?.slice(prefix.length);
  const pattern = sample(bureau) ? /^ps_[a-f0-9]{64}$/ : /^(?:root_)?pwd_ps_[a-f0-9]{64}$/;
  return raw && pattern.test(raw) ? raw : '';
}

function sessionResponse(request: Request, bureau: string, token: string, data: object) {
  const name = cookieName(request, bureau);
  const security = name.startsWith('__Host-') ? '; Secure' : '';
  return Response.json(data, { headers: {
    'Set-Cookie': name + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + (token ? MAX_AGE : 0) + security,
    'Cache-Control': 'private, no-store',
  } });
}

type UserRow = { id: string; login_id: string | null; bureau: string; division: string; is_admin: number; scopes: string | null; disabled_at: string | null };
const users = `SELECT u.id,u.bureau,u.division,u.is_admin,u.disabled_at,u.created_at,l.login_id,
  (SELECT group_concat(g.bureau) FROM portal_grants g WHERE g.user_id=u.id) AS scopes FROM portal_users u
  LEFT JOIN portal_account_logins l ON l.user_id=u.id`;
// Sessions, PC keys and directory entries must refer to the same set of accounts.
const account = "(l.user_id IS NOT NULL OR u.is_admin=1 OR u.id IN ('sample-examiner','sample-frontier'))";

function actorOf(row: UserRow, frontierBureaus = row.scopes?.split(',') ?? []): Actor {
  return {
    id: row.id, loginId: row.login_id ?? (row.id === ADMIN_ID ? 'admin' : undefined),
    bureau: row.bureau, division: row.division, frontierBureaus,
    role: row.is_admin ? 'admin' : frontierBureaus.length ? 'frontier' : 'examiner',
  };
}

// Stable across renewed cookies, but changes when the account or its permissions change.
function sessionScope(actor: Actor) {
  return digest(JSON.stringify([
    actor.id, actor.loginId, actor.role, actor.bureau, actor.division, [...actor.frontierBureaus].sort(),
  ]));
}

function mayEnter(actor: Actor, bureau: string) {
  if (sample(actor.bureau) !== sample(bureau)) return false;
  return actor.role === 'admin' || actor.bureau === bureau || actor.frontierBureaus.includes(bureau);
}

export async function authenticate(request: Request, db: D1Database, bureau: string): Promise<Actor | null> {
  required(bureau === 'portal' || organizations(bureau).some(org => org.bureau === bureau), '심사국을 확인해 주세요.');
  await init(db);
  if (bureau === 'portal') {
    if (request.headers.has('authorization')) throw forbidden();
    return productionSession(request, db);
  }
  const authorization = request.headers.get('authorization');
  if (authorization !== null) {
    // Never fall back to a browser session for a failed API key.
    const token = /^Bearer ((?:root_)?pk_[a-f0-9]{64})$/.exec(authorization)?.[1];
    if (!token || (sample(bureau) && token.startsWith('root_'))) throw unauthorized();
    const row = await db.prepare(`SELECT u.*,k.id AS key_id FROM (${users} WHERE ${account}) u JOIN portal_api_keys k ON k.user_id=u.id
      WHERE k.token_hash=? AND k.bureau=? AND k.revoked_at IS NULL AND u.disabled_at IS NULL`)
      .bind(await fingerprint(db, token), bureau).first<UserRow & {key_id:string}>();
    if (!row) throw unauthorized();
    const actor = actorOf(row);
    if (!mayEnter(actor, bureau) || (actor.role !== 'admin' && !actor.frontierBureaus.includes(bureau))) throw forbidden();
    // A key is a single-bureau automation credential even when its issuer is the administrator.
    return { ...actor, via: 'key', keyId:row.key_id, role: 'frontier', frontierBureaus: [bureau] };
  }
  const actor = await browserSession(request, db, bureau);
  return actor && mayEnter(actor, bureau) ? actor : null;
}

// Standalone legacy tools have no bureau in their URL. Select the production
// cookie explicitly and check its account scope even if the cookie was copied.
export async function productionSession(request: Request, db: D1Database) {
  if (request.headers.has('authorization')) return null;
  return browserSession(request, db, '');
}

async function browserSession(request: Request, db: D1Database, bureau: string): Promise<Actor | null> {
  const token = cookieValue(request, bureau);
  if (!token) return null;
  await init(db);
  const row = await db.prepare(users + ` JOIN portal_sessions s ON s.user_id=u.id
    WHERE s.token_hash=? AND s.expires_at>? AND u.disabled_at IS NULL AND ${account}`)
    .bind(await fingerprint(db, token), iso()).first<UserRow>();
  if (!row) return null;
  const actor = actorOf(row);
  return sample(actor.bureau) === sample(bureau) ? { ...actor, via: 'session' } : null;
}

type LoginBody = Record<string, unknown>;
type LoginRow = UserRow & { password_hash: string; must_change: number };

async function passwordAccount(db: D1Database, bureau: string, loginId: string) {
  const row = await db.prepare(`SELECT a.*,p.password_hash,p.must_change FROM (${users}
    WHERE l.scope=? AND l.login_id=?) a JOIN portal_passwords p ON p.user_id=a.id`)
    .bind(loginScope(bureau), loginId).first<LoginRow>();
  return row && !row.disabled_at && !row.is_admin && !row.id.startsWith('sample-') &&
    row.id !== ADMIN_ID && sample(row.bureau) === sample(bureau) ? row : undefined;
}

// Only record attempts that passed the rate limiter. Never persist a typed login name or password.
async function failedLogin(db: D1Database, bureau: string, userId = ''): Promise<never> {
  try {
    await db.prepare(`INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at)
      VALUES (?,?,'login.failure','',?,?)`).bind(id(), userId, bureau, iso()).run();
  } catch {
    console.warn('Portal login event unavailable');
  }
  throw unauthorized();
}

async function login(request: Request, db: D1Database, bureau: string, body: LoginBody) {
  let userId: string;
  let expectedHash: string | undefined;
  let expectedLogin: string | undefined;
  const writes: D1PreparedStatement[] = [];
  if (sample(bureau) && ['admin', 'examiner', 'frontier'].some(role => role === body.sampleRole)) {
    userId = 'sample-' + body.sampleRole;
    writes.push(db.prepare(`INSERT OR IGNORE INTO portal_users (id,bureau,division,is_admin,created_at)
      VALUES (?,?,?,?,?)`).bind(userId, SAMPLE_BUREAU, '샘플심사과', body.sampleRole === 'admin' ? 1 : 0, iso()));
    if (body.sampleRole === 'frontier') writes.push(db.prepare('INSERT OR IGNORE INTO portal_grants (user_id,bureau) VALUES (?,?)').bind(userId, bureau));
  } else {
    const { password, newPassword } = body;
    if (typeof body.loginId !== 'string' || body.loginId.length > 128 ||
        typeof password !== 'string' || !password || password.length > 256) throw unauthorized();
    const { loginId, error } = parseLoginId(body.loginId);
    const admin = !sample(bureau) && loginId === 'admin';
    if (!admin && error) throw unauthorized();
    const release = await reserveAttempt(db, request, loginScope(bureau), loginId);
    if (admin) {
      const expected = await adminHash(db);
      if (!expected || !equalSecret(await digest(password), expected)) return failedLogin(db, bureau, ADMIN_ID);
      userId = ADMIN_ID;
      const home = organizations(bureau)[0];
      writes.push(db.prepare(`INSERT OR IGNORE INTO portal_users (id,bureau,division,is_admin,created_at)
        VALUES (?,?,?,1,?)`).bind(userId, home.bureau, home.divisions[0], iso()));
    } else {
      const row = await passwordAccount(db, bureau, loginId);
      if (!await verifyPassword(password, row?.password_hash) || !row)
        return failedLogin(db, row?.bureau ?? bureau, row?.id);
      userId = row.id;
      expectedLogin = loginId;
      expectedHash = row.password_hash;
      if (row.must_change) {
        if (newPassword === undefined) {
          await db.batch(release);
          return Response.json({ mustChangePassword: true });
        }
        expectedHash = await hashPassword(newPassword, password);
        writes.push(...changePasswordStatements(db, row, expectedHash));
      } else if (newPassword !== undefined) throw unauthorized();
    }
    writes.push(...release);
  }
  const token = randomToken(sample(bureau) ? 'ps_' : userId === ADMIN_ID ? 'root_pwd_ps_' : 'pwd_ps_');
  const previous = cookieValue(request, bureau);
  const hash = await fingerprint(db, token);
  if (!hash) throw unauthorized();
  // Check the verified credential again when writing the session. A simultaneous
  // reset, rename, suspension or first sign-in cannot revive the old password.
  writes.push(
    db.prepare('DELETE FROM portal_sessions WHERE expires_at<=? OR token_hash=?').bind(iso(), await fingerprint(db, previous)),
    db.prepare(`INSERT INTO portal_sessions (token_hash,user_id,expires_at)
      SELECT ?,u.id,? FROM portal_users u WHERE u.id=? AND u.disabled_at IS NULL AND u.is_admin=?
      AND (u.bureau=?)=? AND (? IS NULL OR EXISTS (
        SELECT 1 FROM portal_passwords p JOIN portal_account_logins l ON l.user_id=p.user_id
        WHERE p.user_id=u.id AND p.password_hash=? AND p.must_change=0 AND l.login_id=? AND l.scope=?))`)
      .bind(hash, iso(MAX_AGE * 1000), userId, Number(userId === ADMIN_ID || userId === 'sample-admin'),
        SAMPLE_BUREAU, Number(sample(bureau)), expectedHash ?? null, expectedHash ?? null, expectedLogin ?? null, loginScope(bureau)),
    // A password-change prompt or a stale credential must not count as a sign-in.
    db.prepare(`INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at)
      SELECT ?,u.id,'login.success','',CASE WHEN u.is_admin=1 THEN ? ELSE u.bureau END,?
      FROM portal_sessions s JOIN portal_users u ON u.id=s.user_id WHERE s.token_hash=?`)
      .bind(id(), bureau, iso(), hash),
    db.prepare(users + ' JOIN portal_sessions s ON s.user_id=u.id WHERE s.token_hash=?').bind(hash),
  );
  const results = await db.batch<UserRow>(writes);
  const row = results.at(-1)?.results[0];
  if (!row) throw unauthorized();
  const actor = actorOf(row);
  return sessionResponse(request, bureau, token, { ...actor, via: 'session', sessionScope: await sessionScope(actor) });
}

function changePasswordStatements(db: D1Database, row: LoginRow, nextHash: string) {
  return [
    db.prepare(`UPDATE portal_passwords SET password_hash=?,must_change=0 WHERE user_id=? AND password_hash=?
      AND EXISTS (SELECT 1 FROM portal_account_logins l JOIN portal_users u ON u.id=l.user_id
        WHERE u.id=? AND l.login_id=? AND u.disabled_at IS NULL)`)
      .bind(nextHash, row.id, row.password_hash, row.id, row.login_id),
    db.prepare(`INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at)
      SELECT ?,?,'password.change',?,?,? WHERE changes()=1`).bind(id(), row.id, row.id, row.bureau, iso()),
    db.prepare('DELETE FROM portal_sessions WHERE user_id=? AND changes()=1').bind(row.id),
  ];
}

async function changePassword(request: Request, db: D1Database, bureau: string, actor: Actor, body: LoginBody) {
  if (actor.via !== 'session' || actor.role === 'admin' || !actor.loginId) throw forbidden();
  const { password, newPassword } = body;
  required(typeof password === 'string' && !!password && password.length <= 128, '현재 비밀번호를 입력하세요.');
  const release = await reserveAttempt(db, request, loginScope(bureau), actor.loginId);
  const row = await passwordAccount(db, bureau, actor.loginId);
  if (!row || row.id !== actor.id || row.must_change || !await verifyPassword(password, row.password_hash))
    throw new PortalError(400, '현재 비밀번호를 확인해 주세요.');
  const [updated] = await db.batch([
    ...changePasswordStatements(db, row, await hashPassword(newPassword, password)), ...release,
  ]);
  if (!updated.meta.changes) throw stale();
  return sessionResponse(request, bureau, '', { loggedOut: true });
}

function profile(bureau: string, body: Record<string, unknown>) {
  const org = organizations(bureau).find(item => item.bureau === body.bureau);
  const division = value(body.division, 80);
  required(org && org.divisions.includes(division), '소속 심사국과 심사과를 확인해 주세요.');
  return { bureau: org.bureau, division };
}

async function apiKeys(db: D1Database, bureau: string, actor: Actor, path: string, method: string, body: Record<string, unknown>) {
  if (actor.role !== 'admin' && !actor.frontierBureaus.includes(bureau)) throw forbidden();
  if (path === '/me/api-keys' && method === 'GET') {
    const { results } = await db.prepare(`SELECT id,bureau,label,created_at AS createdAt FROM portal_api_keys
      WHERE user_id=? AND bureau=? AND revoked_at IS NULL ORDER BY created_at DESC`).bind(actor.id, bureau).all();
    return Response.json({ items: results });
  }
  if (path === '/me/api-keys' && method === 'POST') {
    const keyId = id();
    // Use the public record ID so the label reveals no part of the credential.
    const label = value(body.label, 80, true) || '자동화 키 ' + keyId.slice(0, 8).toUpperCase();
    const key = randomToken(actor.id === ADMIN_ID ? 'root_pk_' : 'pk_');
    const keyHash = await fingerprint(db, key);
    if (!keyHash) throw unauthorized();
    const [created] = await db.batch([
      db.prepare(`INSERT INTO portal_api_keys (id,user_id,bureau,label,token_hash,created_at)
        SELECT ?,u.id,?,?,?,? FROM portal_users u WHERE u.id=? AND u.disabled_at IS NULL
        AND (u.is_admin=1 OR EXISTS (SELECT 1 FROM portal_grants WHERE user_id=u.id AND bureau=?))
        AND (SELECT count(*) FROM portal_api_keys WHERE user_id=u.id AND bureau=? AND revoked_at IS NULL)<10`)
        .bind(keyId, bureau, label, keyHash, iso(), actor.id, bureau, bureau),
      db.prepare(`INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at)
        SELECT ?,user_id,'key.issue',id,bureau,created_at FROM portal_api_keys WHERE id=?`).bind(id(), keyId),
    ]);
    if (!created.meta.changes) throw new PortalError(409, '발급 권한과 사용 중인 키 개수(최대 10개)를 확인해 주세요.', 'KEY_LIMIT');
    return Response.json({ id: keyId, key, label }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
  }
  const keyId = /^\/me\/api-keys\/([^/]+)$/.exec(path)?.[1];
  if (keyId && method === 'DELETE') {
    const [changed] = await db.batch([
      db.prepare('UPDATE portal_api_keys SET revoked_at=? WHERE id=? AND user_id=? AND bureau=? AND revoked_at IS NULL')
        .bind(iso(), keyId, actor.id, bureau),
      db.prepare(`INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at)
        SELECT ?,?,'key.revoke',?,?,? WHERE changes()>0`).bind(id(), actor.id, keyId, bureau, iso()),
    ]);
    if (!changed.meta.changes) throw notFound();
    return Response.json({ revoked: true });
  }
  return null;
}

const stale = () => conflict('계정 상태가 변경되었습니다. 목록을 새로고침해 주세요.');

function accountError(error: unknown): never {
  if (error instanceof Error && /UNIQUE constraint failed: portal_account_logins/i.test(error.message))
    throw conflict('이미 등록된 아이디입니다. 중지된 계정을 포함해 포털 전체에서 다른 아이디를 사용하세요.');
  throw error;
}

function validatedGrants(bureau: string, actor: Actor, scopes: unknown) {
  if (actor.role !== 'admin') throw forbidden();
  const allowed = new Set(organizations(bureau).map(item => item.bureau));
  required(Array.isArray(scopes) && scopes.length <= allowed.size && scopes.every(item => allowed.has(item)), '담당 심사국을 확인해 주세요.');
  return [...new Set<string>(scopes)];
}

async function createAccount(db: D1Database, bureau: string, actor: Actor, body: LoginBody) {
  if (actor.role !== 'admin' && body.bureau !== bureau) throw forbidden();
  const org = profile(bureau, body);
  const { loginId, error } = parseLoginId(value(body.loginId, 128));
  required(!error, error);
  const grants = body.bureaus === undefined ? [] : validatedGrants(bureau, actor, body.bureaus);
  const passwordHash = await hashPassword(body.password);
  const userId = id();
  const now = iso();
  try {
    const [created] = await db.batch([
      db.prepare(`INSERT INTO portal_users (id,bureau,division,created_at)
        SELECT ?,?,?,? FROM portal_users a WHERE a.id=? AND a.disabled_at IS NULL AND
        (a.is_admin=1 OR EXISTS (SELECT 1 FROM portal_grants WHERE user_id=a.id AND bureau=?))`)
        .bind(userId, org.bureau, org.division, now, actor.id, org.bureau),
      db.prepare(`INSERT INTO portal_passwords (user_id,password_hash,must_change)
        SELECT id,?,1 FROM portal_users WHERE id=?`).bind(passwordHash, userId),
      db.prepare(`INSERT INTO portal_account_logins (user_id,scope,login_id)
        SELECT id,?,? FROM portal_users WHERE id=?`).bind(loginScope(bureau), loginId, userId),
      db.prepare(`INSERT INTO portal_grants (user_id,bureau)
        SELECT u.id,b.value FROM portal_users u CROSS JOIN json_each(?) b WHERE u.id=?`).bind(JSON.stringify(grants), userId),
      db.prepare(`INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at)
        SELECT ?,?,'user.create',id,bureau,? FROM portal_users WHERE id=?`).bind(id(), actor.id, now, userId),
    ]);
    if (!created.meta.changes) throw forbidden();
  } catch (error) {
    accountError(error);
  }
  return Response.json({ id: userId, loginId, ...org, role: grants.length ? 'frontier' : 'examiner',
    frontierBureaus: grants, passwordStatus: 'temporary' }, { status: 201 });
}

// Recheck the target and the manager's authority in the write batch.
function accountTarget(bureau: string, actor: Actor, row: UserRow) {
  let eligible = `SELECT u.id FROM portal_users u JOIN portal_account_logins l ON l.user_id=u.id
    WHERE u.id=? AND u.bureau=? AND u.division=? AND u.disabled_at IS ? AND u.is_admin=0 AND l.scope=? AND l.login_id=?`;
  const match = [row.id, row.bureau, row.division, row.disabled_at, loginScope(bureau), row.login_id];
  if (actor.role !== 'admin') {
    eligible += ` AND NOT EXISTS (SELECT 1 FROM portal_grants WHERE user_id=u.id)
      AND EXISTS (SELECT 1 FROM portal_grants WHERE user_id=? AND bureau=u.bureau)`;
    match.push(actor.id);
  }
  return { eligible, match };
}

async function updateAccount(db: D1Database, bureau: string, actor: Actor, row: UserRow,
  changes: Record<string, unknown> | null, scopes: unknown) {
  if (changes && actor.role !== 'admin' && !managedBureaus(actor).includes(String(changes.bureau))) throw forbidden();
  if (changes && ((changes.currentBureau !== undefined && changes.currentBureau !== row.bureau) ||
    (changes.currentDivision !== undefined && changes.currentDivision !== row.division) ||
    ((changes.currentLoginId !== undefined || changes.newLoginId !== undefined) && changes.currentLoginId !== row.login_id)))
    throw stale();
  const org = changes && profile(bureau, changes);
  let loginId = row.login_id;
  if (changes?.newLoginId !== undefined) {
    const next = parseLoginId(value(changes.newLoginId, 128));
    required(!next.error, next.error);
    loginId = next.loginId;
  }
  if (org) required(loginId, '로그인 아이디를 입력하세요.');
  const passwordHash = changes?.password === undefined ? undefined : await hashPassword(changes.password);
  const target = accountTarget(bureau, actor, row);
  if (org && actor.role !== 'admin' && org.bureau !== bureau) {
    target.eligible += ' AND EXISTS (SELECT 1 FROM portal_grants WHERE user_id=? AND bureau=?)';
    target.match.push(actor.id, org.bureau);
  }
  const { eligible, match } = target;
  const writes: D1PreparedStatement[] = [];
  let grants: string[] | undefined;
  // Match the original affiliation until the last step. A login collision rolls back grants and key revocations too.
  if (!org || scopes !== undefined) {
    grants = validatedGrants(bureau, actor, scopes);
    writes.push(
      db.prepare(`DELETE FROM portal_grants WHERE user_id IN (${eligible})`).bind(...match),
      db.prepare(`INSERT INTO portal_grants (user_id,bureau)
        SELECT u.id,b.value FROM (${eligible}) u CROSS JOIN json_each(?) b`).bind(...match, JSON.stringify(grants)),
      db.prepare(`UPDATE portal_api_keys SET revoked_at=? WHERE user_id IN (${eligible}) AND revoked_at IS NULL
        AND bureau NOT IN (SELECT bureau FROM portal_grants WHERE user_id=?)`).bind(iso(), ...match, row.id),
      db.prepare(`INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at)
        SELECT ?,?,'frontier.replace',id,?,? FROM (${eligible})`).bind(id(), actor.id, bureau, iso(), ...match),
    );
  }
  if (passwordHash) {
    writes.push(
      db.prepare(`UPDATE portal_passwords SET password_hash=?,must_change=1 WHERE user_id IN (${eligible})`)
        .bind(passwordHash, ...match),
      db.prepare(`DELETE FROM portal_sessions WHERE user_id IN (${eligible})`).bind(...match),
      db.prepare(`INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at)
        SELECT ?,?,'password.reset',id,?,? FROM (${eligible})`).bind(id(), actor.id, bureau, iso(), ...match),
    );
  }
  if (org) {
    writes.push(
      db.prepare(`UPDATE portal_users SET bureau=?,division=? WHERE id IN (${eligible})`)
        .bind(org.bureau, org.division, ...match),
      db.prepare('UPDATE portal_account_logins SET login_id=? WHERE user_id=? AND changes()=1')
        .bind(loginId, row.id),
      db.prepare(`INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at)
        SELECT ?,?,'user.profile',?,?,? WHERE changes()=1`).bind(id(), actor.id, row.id, org.bureau, iso()),
    );
  }
  try {
    const results = await db.batch(writes);
    if (!results.at(-1)?.meta.changes) throw stale();
  } catch (error) {
    accountError(error);
  }
  return Response.json(actorOf({ ...row, ...org, login_id: loginId }, grants));
}

async function changeAccountStatus(db: D1Database, bureau: string, actor: Actor, row: UserRow, restore: boolean, disabledAt: unknown) {
  if (restore) {
    required(typeof disabledAt === 'string' && disabledAt.length > 0, '계정 중지 일시를 확인해 주세요.');
    if (row.disabled_at !== disabledAt) throw stale();
  }
  const { eligible, match } = accountTarget(bureau, actor, row);
  const [, , , changed] = await db.batch([
    db.prepare(`DELETE FROM portal_grants WHERE user_id IN (${eligible})`).bind(...match),
    db.prepare(`DELETE FROM portal_sessions WHERE user_id IN (${eligible})`).bind(...match),
    db.prepare(`UPDATE portal_api_keys SET revoked_at=? WHERE revoked_at IS NULL AND user_id IN (${eligible})`).bind(iso(), ...match),
    db.prepare(`UPDATE portal_users SET disabled_at=? WHERE id IN (${eligible})`).bind(restore ? null : iso(), ...match),
    db.prepare(`INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at)
      SELECT ?,?,?,?,?,? WHERE changes()=1`).bind(id(), actor.id, restore ? 'user.restore' : 'user.disable', row.id, bureau, iso()),
  ]);
  if (!changed.meta.changes) throw stale();
  return Response.json(restore ? actorOf({ ...row, scopes: null }) : { revoked: true });
}

async function manageUsers(db: D1Database, bureau: string, actor: Actor, path: string, request: Request, body: Record<string, unknown>) {
  const admin = actor.role === 'admin';
  if (actor.via !== 'session' || !managedBureaus(actor).includes(bureau)) throw forbidden();
  // Apply the same visibility rule to the directory and individual account lookups.
  const location = admin ? (sample(bureau) ? 'u.bureau=?' : 'u.bureau<>?') : 'u.bureau=? AND u.is_admin=0';
  const scope = `${location} AND ${account}`;
  const home = admin ? SAMPLE_BUREAU : bureau;
  const method = request.method;
  if (path === '/admin/users' && method === 'GET') {
    const includeDisabled = new URL(request.url).searchParams.get('includeDisabled') === '1';
    const rows = await db.prepare(`SELECT a.*,p.must_change FROM (
      ${users} WHERE (u.disabled_at IS NULL OR ?=1) AND ${scope}) a
      LEFT JOIN portal_passwords p ON p.user_id=a.id ORDER BY a.created_at DESC,a.id`)
      .bind(Number(includeDisabled), home).all<UserRow & { must_change: number | null }>();
    return Response.json({ items: rows.results.map(row => {
      const user = actorOf(row);
      if (!admin) user.frontierBureaus = user.frontierBureaus.filter(name => name === bureau);
      const passwordStatus = row.must_change ? 'temporary' : undefined;
      return { ...user, passwordStatus, disabledAt: row.disabled_at ?? undefined };
    }) });
  }
  if (path === '/admin/users' && method === 'POST') return createAccount(db, bureau, actor, body);

  const target = /^\/admin\/users\/([^/]+)(?:\/(frontier|restore|profile))?$/.exec(path);
  if (!target) return null;
  const [, userId, action] = target;
  if (action === 'frontier' && !admin) throw forbidden();
  const restore = action === 'restore' && method === 'POST';
  const user = await db.prepare(users + ` WHERE u.id=? AND ${scope}`).bind(userId, home).first<UserRow>();
  if (!user || (!restore && user.disabled_at)) throw notFound();
  if (user.is_admin || userId === ADMIN_ID || userId.startsWith('sample-') || userId === actor.id ||
    (!admin && user.scopes)) throw forbidden();
  if (action === 'profile' && method === 'PUT')
    return updateAccount(db, bureau, actor, user, body, body.bureaus);
  if (restore || (!action && method === 'DELETE'))
    return changeAccountStatus(db, bureau, actor, user, restore, body.disabledAt);
  if (action === 'frontier' && (method === 'PUT' || method === 'DELETE'))
    return updateAccount(db, bureau, actor, user, null, method === 'DELETE' ? [] : body.bureaus);
  return null;
}

export async function authEndpoint(
  request: Request, db: D1Database, bureau: string, path: string, actor: Actor | null, body: Record<string, unknown>,
): Promise<Response | null> {
  const method = request.method;
  if (actor?.via === 'key') return null;
  if (method === 'POST' && path === '/auth/login') return login(request, db, bureau, body);
  const expected = request.headers.get('X-Portal-Scope');
  const logout = method === 'POST' && path === '/auth/logout';
  const me = method === 'GET' && path === '/me';
  // A different tab may now own the shared cookie, even outside this workspace.
  const current = actor ?? (logout && expected !== null ? await browserSession(request, db, bureau) : null);
  const scope = current && (me || expected !== null) ? await sessionScope(current) : undefined;
  if (current && expected !== null && expected !== scope)
    throw new PortalError(403, '로그인 계정 또는 권한이 변경되었습니다. 다시 로그인해 주세요.', 'SESSION_CHANGED');
  if (logout) {
    const token = cookieValue(request, bureau);
    if (token) await db.prepare('DELETE FROM portal_sessions WHERE token_hash=?').bind(await fingerprint(db, token)).run();
    return sessionResponse(request, bureau, '', { loggedOut: true });
  }
  if (!actor) return null;
  if (method === 'GET' && path === '/organizations') return Response.json({ items: organizations(bureau) });
  if (me) return Response.json({ ...actor, sessionScope: scope });
  if (method === 'PUT' && path === '/me/password') return changePassword(request, db, bureau, actor, body);
  if (path === '/me/api-keys' || path.startsWith('/me/api-keys/')) return apiKeys(db, bureau, actor, path, method, body);
  if (path === '/admin/users' || path.startsWith('/admin/users/')) return manageUsers(db, bureau, actor, path, request, body);
  return null;
}
