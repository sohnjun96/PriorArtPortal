import { managedBureaus, SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { envValue } from '@/app/lib/runtime-env';
import { parseLoginId } from './accounts';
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

const ready = new WeakMap<D1Database, Promise<void>>();
async function init(db: D1Database) {
  if (!ready.has(db)) {
    ready.set(db, db.batch([...AUTH_SCHEMA, ...LOGIN_SCHEMA, ...ORG_LOGIN_SCHEMA].map(sql => db.prepare(sql))).then(() => undefined)
      .catch(error => { ready.delete(db); throw error; }));
  }
  await ready.get(db);
}

const ADMIN_ID = 'portal-admin';
const MAX_AGE = 8 * 3600;
const unauthorized = () => new PortalError(401, '공유코드와 아이디를 확인해 주세요.', 'UNAUTHENTICATED');
const forbidden = () => new PortalError(403, '해당 작업을 수행할 권한이 없습니다.', 'FORBIDDEN');
const notFound = () => new PortalError(404, '대상을 찾을 수 없습니다.', 'NOT_FOUND');
const sample = (bureau: string) => bureau === SAMPLE_BUREAU;

function randomToken(prefix: string) {
  return prefix + Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
}

async function codeHash(db: D1Database, purpose: 'shared' | 'admin') {
  const configured = envValue(purpose === 'admin' ? 'PORTAL_ADMIN_CODE' : 'PORTAL_SHARED_CODE');
  if (configured) {
    return configured.length >= (purpose === 'admin' ? 32 : 12) && configured.length <= 256
      ? digest(configured) : null;
  }
  const row = await db.prepare('SELECT code_hash FROM portal_access_codes WHERE purpose=?')
    .bind(purpose).first<{code_hash:string}>();
  return row?.code_hash ?? null;
}

// Bind production sessions to the code that authorized them. A code rotation
// invalidates those sessions without touching an examiner's records.
async function fingerprint(db: D1Database, token: string) {
  const root = token.startsWith('root_');
  if (!root && !token.startsWith('shared_')) return digest(token);
  const binding = await codeHash(db, root ? 'admin' : 'shared');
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
  const pattern = sample(bureau) ? /^ps_[a-f0-9]{64}$/ : /^(?:root|shared)_ps_[a-f0-9]{64}$/;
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
const users = `SELECT u.id,u.bureau,u.division,u.is_admin,u.disabled_at,l.login_id,
  (SELECT group_concat(g.bureau) FROM portal_grants g WHERE g.user_id=u.id) AS scopes FROM portal_users u
  LEFT JOIN portal_org_logins l ON l.user_id=u.id`;

function actorOf(row: UserRow, frontierBureaus = row.scopes?.split(',') ?? []): Actor {
  return {
    id: row.id, loginId: row.login_id ?? (row.id === ADMIN_ID ? 'admin' : undefined),
    bureau: row.bureau, division: row.division, frontierBureaus,
    role: row.is_admin ? 'admin' : frontierBureaus.length ? 'frontier' : 'examiner',
  };
}

function mayEnter(actor: Actor, bureau: string) {
  if (sample(actor.bureau) !== sample(bureau)) return false;
  return actor.role === 'admin' || actor.bureau === bureau || actor.frontierBureaus.includes(bureau);
}

async function findUser(db: D1Database, userId: string) {
  const row = await db.prepare(users + ' WHERE u.id=? AND u.disabled_at IS NULL').bind(userId).first<UserRow>();
  return row && actorOf(row);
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
    const row = await db.prepare(`SELECT u.*,k.id AS key_id FROM (${users}) u JOIN portal_api_keys k ON k.user_id=u.id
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
    WHERE s.token_hash=? AND s.expires_at>? AND u.disabled_at IS NULL`)
    .bind(await fingerprint(db, token), iso()).first<UserRow>();
  if (!row) return null;
  const actor = actorOf(row);
  return sample(actor.bureau) === sample(bureau) ? { ...actor, via: 'session' } : null;
}

type LoginBody = Record<string, unknown>;

async function verifyCode(request: Request, db: D1Database, bureau: string, body: LoginBody, purpose?: 'admin' | 'shared') {
  if (typeof body.sharedCode !== 'string' || !body.sharedCode.trim() || body.sharedCode.length > 256) throw unauthorized();
  const input = body.sharedCode.trim();
  if (sample(bureau)) {
    if (purpose === 'admin' || input !== 'sample') throw unauthorized();
    return 'shared';
  }
  const ip = request.headers.get('CF-Connecting-IP');
  const source = ip ? await digest(ip + '/' + (purpose || 'check-code')) : null;
  if (source) {
    const locked = await db.prepare('SELECT 1 FROM portal_login_failures WHERE source=? AND failures>=20 AND expires>?')
      .bind(source, iso()).first();
    if (locked) throw new PortalError(429, '로그인 시도가 많습니다. 잠시 후 다시 시도하세요.', 'RATE_LIMITED');
  }
  const [given, shared, admin] = await Promise.all([
    digest(input), codeHash(db, 'shared'), purpose === 'shared' ? null : codeHash(db, 'admin'),
  ]);
  const matched = given === shared ? 'shared' : given === admin ? 'admin' : null;
  if (!matched || (purpose && matched !== purpose)) {
    if (source) {
      await db.batch([
        db.prepare('DELETE FROM portal_login_failures WHERE expires<=?').bind(iso()),
        db.prepare(`INSERT INTO portal_login_failures VALUES(?,1,?)
          ON CONFLICT(source) DO UPDATE SET failures=failures+1`).bind(source, iso(60_000)),
      ]);
    }
    throw unauthorized();
  }
  return matched;
}

async function checkCode(request: Request, db: D1Database, bureau: string, body: LoginBody) {
  const purpose = await verifyCode(request, db, bureau, body);
  if (purpose === 'admin') {
    // The single portal administrator signs in with the registered affiliation.
    const admin = await findUser(db, ADMIN_ID);
    if (admin) return Response.json({ organizations: [{ bureau: admin.bureau, divisions: [admin.division] }] });
  }
  return Response.json({ organizations: organizations(bureau) });
}

async function registerUser(db: D1Database, bureau: string, body: LoginBody,
  identity: { loginId: string; admin: boolean; scope: string; org: ReturnType<typeof profile> }) {
  const { loginId, admin, scope, org } = identity;
  const legacyCode = value(body.legacyCode, 256, true);
  let userId = admin ? ADMIN_ID : id();
  const writes: D1PreparedStatement[] = [];
  if (legacyCode) {
    if (admin) throw unauthorized();
    const hash = await digest(legacyCode);
    const old = await db.prepare(`SELECT id,bureau,division FROM portal_users
      WHERE code_hash=? AND is_admin=0 AND disabled_at IS NULL AND (bureau=?)=?
      AND NOT EXISTS(SELECT 1 FROM portal_org_logins WHERE user_id=portal_users.id)`)
      .bind(hash, SAMPLE_BUREAU, Number(sample(bureau))).first<{id:string; bureau:string; division:string}>();
    if (!old) throw unauthorized();
    required(old.bureau === org.bureau && old.division === org.division, '기존 계정의 심사국과 심사과를 선택하세요.');
    userId = old.id;
    // The conditional insert fails atomically if the old code was consumed or revoked in the meantime.
    writes.push(db.prepare(`INSERT INTO portal_org_logins (scope,bureau,division,login_id,user_id)
      VALUES (?,?,?,?,(SELECT id FROM portal_users WHERE id=? AND code_hash=? AND bureau=? AND division=?
        AND disabled_at IS NULL AND is_admin=0))`)
      .bind(scope, org.bureau, org.division, loginId, userId, hash, org.bureau, org.division));
    writes.push(db.prepare('UPDATE portal_users SET code_hash=NULL WHERE id=?').bind(userId));
    writes.push(db.prepare('DELETE FROM portal_sessions WHERE user_id=?').bind(userId));
  } else {
    writes.push(db.prepare(`INSERT INTO portal_users (id,bureau,division,is_admin,created_at)
      VALUES (?,?,?,?,?)`).bind(userId, org.bureau, org.division, Number(admin), iso()));
    writes.push(db.prepare('INSERT INTO portal_org_logins (scope,bureau,division,login_id,user_id) VALUES (?,?,?,?,?)')
      .bind(scope, org.bureau, org.division, loginId, userId));
  }
  writes.push(db.prepare('INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at) VALUES (?,?,?,?,?,?)')
    .bind(id(), userId, legacyCode ? 'user.link' : 'user.register', userId, org.bureau, iso()));
  try {
    await db.batch(writes);
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed|NOT NULL constraint failed/i.test(error.message))
      throw conflict('이미 등록된 아이디 또는 계정입니다. 로그인 화면에서 다시 시도하세요.');
    throw error;
  }
  return userId;
}

async function login(request: Request, db: D1Database, bureau: string, body: LoginBody, register: boolean) {
  let userId: string;
  let org: ReturnType<typeof profile> | undefined;
  if (!register && sample(bureau) && ['admin', 'examiner', 'frontier'].some(role => role === body.sampleRole)) {
    userId = 'sample-' + body.sampleRole;
    const seed = [db.prepare(`INSERT OR IGNORE INTO portal_users (id,bureau,division,is_admin,created_at)
      VALUES (?,?,?,?,?)`).bind(userId, SAMPLE_BUREAU, '샘플심사과', body.sampleRole === 'admin' ? 1 : 0, iso())];
    if (body.sampleRole === 'frontier') seed.push(db.prepare('INSERT OR IGNORE INTO portal_grants (user_id,bureau) VALUES (?,?)').bind(userId, bureau));
    await db.batch(seed);
  } else {
    if (typeof body.sharedCode !== 'string' || !body.sharedCode.trim()) throw unauthorized();
    const { loginId, reserved, error } = parseLoginId(value(body.loginId, 128));
    const admin = loginId === 'admin';
    if (!admin && reserved) throw unauthorized();
    if (!admin) required(!error, error);
    await verifyCode(request, db, bureau, body, admin ? 'admin' : 'shared');
    org = profile(bureau, body);
    const scope = sample(bureau) ? 'sample' : 'live';
    const existing = admin
      ? await db.prepare('SELECT id FROM portal_users WHERE id=? AND is_admin=1').bind(ADMIN_ID).first<{id:string}>()
      : await db.prepare(`SELECT user_id AS id FROM portal_org_logins
          WHERE scope=? AND bureau=? AND division=? AND login_id=?`)
        .bind(scope, org.bureau, org.division, loginId).first<{id:string}>();
    if (register) {
      if (existing) throw conflict('이미 등록된 아이디입니다. 로그인 화면에서 다시 시도하세요.');
      userId = await registerUser(db, bureau, body, { loginId, admin, scope, org });
    } else if (!existing) {
      return Response.json({ needsRegistration: true, loginId });
    } else {
      userId = existing.id;
    }
    if ((userId === ADMIN_ID) !== admin || userId.startsWith('sample-')) throw unauthorized();
  }
  const actor = await findUser(db, userId);
  if (!actor || sample(actor.bureau) !== sample(bureau)) throw unauthorized();
  if (org && (actor.bureau !== org.bureau || actor.division !== org.division)) throw unauthorized();
  if (!sample(bureau) && (actor.role === 'admin') !== (userId === ADMIN_ID)) throw unauthorized();
  const token = randomToken(sample(bureau) ? 'ps_' : userId === ADMIN_ID ? 'root_ps_' : 'shared_ps_');
  const previous = cookieValue(request, bureau);
  const hash = await fingerprint(db, token);
  if (!hash) throw unauthorized();
  await db.batch([
    db.prepare('DELETE FROM portal_sessions WHERE expires_at<=? OR token_hash=?').bind(iso(), await fingerprint(db, previous)),
    db.prepare('INSERT INTO portal_sessions (token_hash,user_id,expires_at) VALUES (?,?,?)')
      .bind(hash, userId, iso(MAX_AGE * 1000)),
  ]);
  return sessionResponse(request, bureau, token, { ...actor, via: 'session' });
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

// Recheck the target and the manager's authority in the write batch.
function accountTarget(bureau: string, actor: Actor, row: UserRow, requireLogin: boolean) {
  let eligible = `SELECT u.id FROM portal_users u WHERE u.id=? AND u.bureau=? AND u.division=? AND u.disabled_at IS ? AND u.is_admin=0`;
  const match = [row.id, row.bureau, row.division, row.disabled_at];
  if (requireLogin || actor.role !== 'admin') {
    eligible += ` AND EXISTS (SELECT 1 FROM portal_org_logins l WHERE l.user_id=u.id
      AND l.scope=? AND l.bureau=u.bureau AND l.division=u.division AND l.login_id=?)`;
    match.push(sample(bureau) ? 'sample' : 'live', row.login_id);
  }
  if (actor.role !== 'admin') {
    eligible += ` AND NOT EXISTS (SELECT 1 FROM portal_grants WHERE user_id=u.id)
      AND EXISTS (SELECT 1 FROM portal_grants WHERE user_id=? AND bureau=u.bureau)`;
    match.push(actor.id);
  }
  return { eligible, match };
}

async function updateAccount(db: D1Database, bureau: string, actor: Actor, row: UserRow,
  changes: Record<string, unknown> | null, scopes: unknown) {
  if (changes && (!row.login_id || (actor.role !== 'admin' && changes.bureau !== bureau))) throw forbidden();
  const org = changes && profile(bureau, changes);
  let loginId = row.login_id;
  if (changes?.newLoginId !== undefined) {
    if (changes.currentLoginId !== row.login_id) throw stale();
    const next = parseLoginId(value(changes.newLoginId, 128));
    required(!next.error, next.error);
    loginId = next.loginId;
  }
  const { eligible, match } = accountTarget(bureau, actor, row, !!org);
  const writes: D1PreparedStatement[] = [];
  let grants: string[] | undefined;
  // Match the original affiliation until the last step. A login collision rolls back grants and key revocations too.
  if (!org || scopes !== undefined) {
    if (actor.role !== 'admin') throw forbidden();
    const allowed = new Set(organizations(bureau).map(item => item.bureau));
    required(Array.isArray(scopes) && scopes.length <= allowed.size && scopes.every(item => allowed.has(item)), '담당 심사국을 확인해 주세요.');
    grants = [...new Set<string>(scopes)];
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
  if (org) {
    writes.push(
      db.prepare(`UPDATE portal_users SET bureau=?,division=? WHERE id IN (${eligible})`)
        .bind(org.bureau, org.division, ...match),
      db.prepare('UPDATE portal_org_logins SET bureau=?,division=?,login_id=? WHERE user_id=? AND changes()=1')
        .bind(org.bureau, org.division, loginId, row.id),
      db.prepare(`INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at)
        SELECT ?,?,'user.profile',?,?,? WHERE changes()=1`).bind(id(), actor.id, row.id, org.bureau, iso()),
    );
  }
  try {
    const results = await db.batch(writes);
    if (!results.at(-1)?.meta.changes) throw stale();
  } catch (error) {
    if (org && error instanceof Error && /UNIQUE constraint failed/i.test(error.message))
      throw conflict('해당 심사과에 같은 아이디가 있습니다. 이름이나 심사과를 확인해 주세요.');
    throw error;
  }
  return Response.json(actorOf({ ...row, ...org, login_id: loginId }, grants));
}

async function changeAccountStatus(db: D1Database, bureau: string, actor: Actor, row: UserRow, restore: boolean, disabledAt: unknown) {
  if (restore) {
    if (!row.login_id) throw forbidden();
    required(typeof disabledAt === 'string' && disabledAt.length > 0, '계정 중지 일시를 확인해 주세요.');
    if (row.disabled_at !== disabledAt) throw stale();
  }
  const { eligible, match } = accountTarget(bureau, actor, row, restore);
  const [, , , changed] = await db.batch([
    db.prepare(`DELETE FROM portal_grants WHERE user_id IN (${eligible})`).bind(...match),
    db.prepare(`DELETE FROM portal_sessions WHERE user_id IN (${eligible})`).bind(...match),
    db.prepare(`UPDATE portal_api_keys SET revoked_at=? WHERE revoked_at IS NULL AND user_id IN (${eligible})`).bind(iso(), ...match),
    db.prepare(`UPDATE portal_users SET disabled_at=?,code_hash=NULL WHERE id IN (${eligible})`).bind(restore ? null : iso(), ...match),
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
  const scope = admin ? (sample(bureau) ? 'u.bureau=?' : 'u.bureau<>?') : 'u.bureau=? AND u.is_admin=0';
  const home = admin ? SAMPLE_BUREAU : bureau;
  const method = request.method;
  if (path === '/admin/users' && method === 'GET') {
    const includeDisabled = new URL(request.url).searchParams.get('includeDisabled') === '1';
    const rows = await db.prepare(users + ` WHERE (u.disabled_at IS NULL OR ?=1) AND ${scope} ORDER BY u.created_at DESC`)
      .bind(Number(includeDisabled), home).all<UserRow>();
    return Response.json({ items: rows.results.map(row => {
      const user = actorOf(row);
      if (!admin) user.frontierBureaus = user.frontierBureaus.filter(name => name === bureau);
      return row.disabled_at ? { ...user, disabledAt: row.disabled_at } : user;
    }) });
  }
  if (path === '/admin/users' && method === 'POST')
    throw new PortalError(405, '새 사용자는 로그인 화면에서 직접 등록하세요.', 'METHOD_NOT_ALLOWED');

  const target = /^\/admin\/users\/([^/]+)(?:\/(frontier|restore|profile))?$/.exec(path);
  if (!target) return null;
  const [, userId, action] = target;
  if (action === 'frontier' && !admin) throw forbidden();
  const restore = action === 'restore' && method === 'POST';
  const user = await db.prepare(users + ` WHERE u.id=? AND ${scope}`).bind(userId, home).first<UserRow>();
  if (!user || (!restore && user.disabled_at)) throw notFound();
  if (user.is_admin || userId === ADMIN_ID || userId.startsWith('sample-') || userId === actor.id ||
    (!admin && (user.scopes || !user.login_id))) throw forbidden();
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
  if (method === 'POST' && path === '/auth/check-code') return checkCode(request, db, bureau, body);
  if (method === 'POST' && (path === '/auth/login' || path === '/auth/register'))
    return login(request, db, bureau, body, path === '/auth/register');
  if (method === 'POST' && path === '/auth/logout') {
    const token = cookieValue(request, bureau);
    if (token) await db.prepare('DELETE FROM portal_sessions WHERE token_hash=?').bind(await fingerprint(db, token)).run();
    return sessionResponse(request, bureau, '', { loggedOut: true });
  }
  if (!actor) return null;
  if (method === 'GET' && path === '/organizations') return Response.json({ items: organizations(bureau) });
  if (method === 'GET' && path === '/me') return Response.json(actor);
  if (path === '/me/api-keys' || path.startsWith('/me/api-keys/')) return apiKeys(db, bureau, actor, path, method, body);
  if (path === '/admin/users' || path.startsWith('/admin/users/')) return manageUsers(db, bureau, actor, path, request, body);
  return null;
}
