import { SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { envValue } from '@/app/lib/runtime-env';
import { organizations } from './auth-organizations';
import { PortalError, digest, id, iso, required, value } from './common';

export type Actor = {
  id: string;
  bureau: string;
  division: string;
  role: 'examiner' | 'frontier' | 'admin';
  frontierBureaus: string[];
  via?: 'session' | 'key';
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

const ready = new WeakMap<D1Database, Promise<void>>();
async function init(db: D1Database) {
  if (!ready.has(db)) {
    ready.set(db, db.batch(AUTH_SCHEMA.map(sql => db.prepare(sql))).then(() => undefined)
      .catch(error => { ready.delete(db); throw error; }));
  }
  await ready.get(db);
}

const ADMIN_ID = 'portal-admin';
const MAX_AGE = 8 * 3600;
const unauthorized = () => new PortalError(401, '접속코드 또는 로그인 상태를 확인해 주세요.', 'UNAUTHENTICATED');
const forbidden = () => new PortalError(403, '해당 작업을 수행할 권한이 없습니다.', 'FORBIDDEN');
const notFound = () => new PortalError(404, '대상을 찾을 수 없습니다.', 'NOT_FOUND');
const sample = (bureau: string) => bureau === SAMPLE_BUREAU;

function randomToken(prefix: string) {
  return prefix + Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
}

// Rotating the bootstrap secret also invalidates sessions and automation keys of the root account.
function fingerprint(token: string) {
  const root = token.startsWith('root_');
  return digest(root ? token + '\n' + envValue('PORTAL_ADMIN_CODE') : token);
}

function cookieName(request: Request, bureau: string) {
  const secure = new URL(request.url).protocol === 'https:';
  return (secure ? '__Host-' : '') + (sample(bureau) ? 'portal_sample' : 'portal_session');
}

function cookieValue(request: Request, bureau: string) {
  const prefix = cookieName(request, bureau) + '=';
  const raw = request.headers.get('cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(prefix))?.slice(prefix.length);
  if (sample(bureau) && raw?.startsWith('root_')) return '';
  return raw && /^(?:root_)?ps_[a-f0-9]{64}$/.test(raw) ? raw : '';
}

function sessionResponse(request: Request, bureau: string, token: string, data: object) {
  const name = cookieName(request, bureau);
  const security = name.startsWith('__Host-') ? '; Secure' : '';
  return Response.json(data, { headers: {
    'Set-Cookie': name + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + (token ? MAX_AGE : 0) + security,
    'Cache-Control': 'private, no-store',
  } });
}

function audit(db: D1Database, actor: Actor, action: string, target: string, bureau: string) {
  return db.prepare('INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at) VALUES (?,?,?,?,?,?)')
    .bind(id(), actor.id, action, target, bureau, iso());
}

type UserRow = { id: string; bureau: string; division: string; is_admin: number; scopes: string | null };
const users = `SELECT u.id,u.bureau,u.division,u.is_admin,
  (SELECT group_concat(g.bureau) FROM portal_grants g WHERE g.user_id=u.id) AS scopes FROM portal_users u`;

function actorOf(row: UserRow): Actor {
  const frontierBureaus = row.scopes?.split(',') ?? [];
  return {
    id: row.id, bureau: row.bureau, division: row.division, frontierBureaus,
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
  required(organizations(bureau).some(org => org.bureau === bureau), '심사국을 확인해 주세요.');
  await init(db);
  const authorization = request.headers.get('authorization');
  if (authorization !== null) {
    // Never fall back to a browser session for a failed API key.
    const token = /^Bearer ((?:root_)?pk_[a-f0-9]{64})$/.exec(authorization)?.[1];
    if (!token || (sample(bureau) && token.startsWith('root_'))) throw unauthorized();
    const row = await db.prepare(users + ` JOIN portal_api_keys k ON k.user_id=u.id
      WHERE k.token_hash=? AND k.bureau=? AND k.revoked_at IS NULL AND u.disabled_at IS NULL`)
      .bind(await fingerprint(token), bureau).first<UserRow>();
    if (!row) throw unauthorized();
    const actor = actorOf(row);
    if (!mayEnter(actor, bureau) || (actor.role !== 'admin' && !actor.frontierBureaus.includes(bureau))) throw forbidden();
    // A key is a single-bureau automation credential even when its issuer is the administrator.
    return { ...actor, via: 'key', role: 'frontier', frontierBureaus: [bureau] };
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
    .bind(await fingerprint(token), iso()).first<UserRow>();
  if (!row) return null;
  const actor = actorOf(row);
  return sample(actor.bureau) === sample(bureau) ? { ...actor, via: 'session' } : null;
}

async function login(request: Request, db: D1Database, bureau: string, body: Record<string, unknown>) {
  let userId: string;
  if (sample(bureau) && ['admin', 'examiner', 'frontier'].some(role => role === body.sampleRole)) {
    userId = 'sample-' + body.sampleRole;
    const seed = [db.prepare(`INSERT OR IGNORE INTO portal_users (id,bureau,division,is_admin,created_at)
      VALUES (?,?,?,?,?)`).bind(userId, SAMPLE_BUREAU, '샘플심사과', body.sampleRole === 'admin' ? 1 : 0, iso())];
    if (body.sampleRole === 'frontier') seed.push(db.prepare('INSERT OR IGNORE INTO portal_grants (user_id,bureau) VALUES (?,?)').bind(userId, bureau));
    await db.batch(seed);
  } else {
    const code = value(body.code, 256);
    const hash = await digest(code);
    const admin = sample(bureau) ? '' : envValue('PORTAL_ADMIN_CODE');
    if (admin.length >= 32 && hash === await digest(admin)) {
      userId = ADMIN_ID;
      await db.prepare(`INSERT OR IGNORE INTO portal_users (id,bureau,division,is_admin,created_at)
        VALUES (?,?,?,1,?)`).bind(userId, bureau, '총괄 관리', iso()).run();
    } else {
      const user = await db.prepare(`SELECT id FROM portal_users WHERE code_hash=? AND disabled_at IS NULL AND is_admin=0
        AND (bureau=?)=?`).bind(hash, SAMPLE_BUREAU, Number(sample(bureau))).first<{id: string}>();
      if (!user) throw unauthorized();
      userId = user.id;
    }
  }

  const actor = await findUser(db, userId);
  if (!actor || !mayEnter(actor, bureau)) throw unauthorized();
  const token = randomToken(userId === ADMIN_ID ? 'root_ps_' : 'ps_');
  const previous = cookieValue(request, bureau);
  await db.batch([
    db.prepare('DELETE FROM portal_sessions WHERE expires_at<=? OR token_hash=?').bind(iso(), await fingerprint(previous)),
    db.prepare('INSERT INTO portal_sessions (token_hash,user_id,expires_at) VALUES (?,?,?)')
      .bind(await fingerprint(token), userId, iso(MAX_AGE * 1000)),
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
    const label = value(body.label, 80);
    const key = randomToken(actor.id === ADMIN_ID ? 'root_pk_' : 'pk_');
    const keyId = id();
    const [created] = await db.batch([
      db.prepare(`INSERT INTO portal_api_keys (id,user_id,bureau,label,token_hash,created_at)
        SELECT ?,u.id,?,?,?,? FROM portal_users u WHERE u.id=? AND u.disabled_at IS NULL
        AND (u.is_admin=1 OR EXISTS (SELECT 1 FROM portal_grants WHERE user_id=u.id AND bureau=?))
        AND (SELECT count(*) FROM portal_api_keys WHERE user_id=u.id AND bureau=? AND revoked_at IS NULL)<10`)
        .bind(keyId, bureau, label, await fingerprint(key), iso(), actor.id, bureau, bureau),
      db.prepare(`INSERT INTO portal_auth_events (id,actor_id,action,target_id,bureau,created_at)
        SELECT ?,user_id,'key.issue',id,bureau,created_at FROM portal_api_keys WHERE id=?`).bind(id(), keyId),
    ]);
    if (!created.meta.changes) throw new PortalError(409, '발급 권한과 사용 중인 키 개수(최대 10개)를 확인해 주세요.', 'KEY_LIMIT');
    return Response.json({ id: keyId, key }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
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

async function manageUsers(db: D1Database, bureau: string, actor: Actor, path: string, method: string, body: Record<string, unknown>) {
  if (actor.role !== 'admin') throw forbidden();
  if (path === '/admin/users' && method === 'GET') {
    const scope = sample(bureau) ? '=' : '<>';
    const rows = await db.prepare(users + ' WHERE u.disabled_at IS NULL AND u.bureau' + scope + '? ORDER BY u.created_at DESC')
      .bind(SAMPLE_BUREAU).all<UserRow>();
    return Response.json({ items: rows.results.map(actorOf) });
  }
  if (path === '/admin/users' && method === 'POST') {
    const org = profile(bureau, body);
    const userId = id();
    const code = randomToken('pc_');
    await db.batch([
      db.prepare('INSERT INTO portal_users (id,bureau,division,code_hash,created_at) VALUES (?,?,?,?,?)')
        .bind(userId, org.bureau, org.division, await digest(code), iso()),
      audit(db, actor, 'user.create', userId, org.bureau),
    ]);
    return Response.json({ user: { ...org, id: userId, role: 'examiner', frontierBureaus: [] }, code },
      { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
  }

  const target = /^\/admin\/users\/([^/]+)(\/frontier)?$/.exec(path);
  if (!target) return null;
  const user = await findUser(db, target[1]);
  if (!user || sample(user.bureau) !== sample(bureau)) throw notFound();
  if (user.role === 'admin' || user.id.startsWith('sample-')) throw forbidden();
  if (target[2] && (method === 'PUT' || method === 'DELETE')) {
    const scopes = method === 'DELETE' ? [] : body.bureaus;
    const allowed = new Set(organizations(bureau).map(item => item.bureau));
    required(Array.isArray(scopes) && scopes.length <= allowed.size && scopes.every(item => allowed.has(item)), '담당 심사국을 확인해 주세요.');
    const grants = Array.from(new Set<string>(scopes));
    await db.batch([
      db.prepare('DELETE FROM portal_grants WHERE user_id=?').bind(user.id),
      ...grants.map(name => db.prepare(`INSERT INTO portal_grants (user_id,bureau)
        SELECT id,? FROM portal_users WHERE id=? AND disabled_at IS NULL`).bind(name, user.id)),
      db.prepare(`UPDATE portal_api_keys SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL
        AND bureau NOT IN (SELECT bureau FROM portal_grants WHERE user_id=?)`).bind(iso(), user.id, user.id),
      audit(db, actor, 'frontier.replace', user.id, bureau),
    ]);
    return Response.json(await findUser(db, user.id));
  }
  if (!target[2] && method === 'DELETE') {
    await db.batch([
      db.prepare('UPDATE portal_users SET disabled_at=?,code_hash=NULL WHERE id=?').bind(iso(), user.id),
      db.prepare('DELETE FROM portal_grants WHERE user_id=?').bind(user.id),
      db.prepare('DELETE FROM portal_sessions WHERE user_id=?').bind(user.id),
      db.prepare('UPDATE portal_api_keys SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').bind(iso(), user.id),
      audit(db, actor, 'user.disable', user.id, bureau),
    ]);
    return Response.json({ revoked: true });
  }
  return null;
}

export async function authEndpoint(
  request: Request, db: D1Database, bureau: string, path: string, actor: Actor | null, body: Record<string, unknown>,
): Promise<Response | null> {
  const method = request.method;
  if (actor?.via === 'key') return null;
  if (method === 'GET' && path === '/organizations') return Response.json({ items: organizations(bureau) });
  if (method === 'POST' && path === '/auth/login') return login(request, db, bureau, body);
  if (method === 'POST' && path === '/auth/logout') {
    const token = cookieValue(request, bureau);
    if (token) await db.prepare('DELETE FROM portal_sessions WHERE token_hash=?').bind(await fingerprint(token)).run();
    return sessionResponse(request, bureau, '', { loggedOut: true });
  }
  if (!actor) return null;
  if (method === 'GET' && path === '/me') return Response.json(actor);
  if (method === 'PUT' && path === '/me/profile') {
    const org = profile(bureau, body);
    if (actor.id.startsWith('sample-') && org.bureau !== SAMPLE_BUREAU) throw forbidden();
    await db.batch([
      db.prepare('UPDATE portal_users SET bureau=?,division=? WHERE id=? AND disabled_at IS NULL')
        .bind(org.bureau, org.division, actor.id),
      audit(db, actor, 'user.profile', actor.id, org.bureau),
    ]);
    return Response.json({ ...actor, ...org });
  }
  if (path === '/me/api-keys' || path.startsWith('/me/api-keys/')) return apiKeys(db, bureau, actor, path, method, body);
  if (path === '/admin/users' || path.startsWith('/admin/users/')) return manageUsers(db, bureau, actor, path, method, body);
  return null;
}
