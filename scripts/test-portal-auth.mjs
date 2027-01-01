import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { Miniflare } from 'miniflare';
import ts from 'typescript';
import * as bureaus from '../app/lib/bureaus.ts';
import * as evaluation from '../app/lib/evaluation.ts';

async function load(name, dependencies = {}) {
  const source = await readFile(new URL('../app/lib/portal/' + name + '.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = {exports: {}};
  vm.runInThisContext('(function(require,module,exports){' + compiled + '\n})')(key => {
    assert(key in dependencies, 'Unmapped dependency ' + key);
    return dependencies[key];
  }, mod, mod.exports);
  return mod.exports;
}

const common = await load('common');
const accounts = await load('accounts');
const aliases = { '@/app/lib/bureaus': bureaus };
// Pure permission checks against the static bureau catalog. All sessions and requests below use the sample DB.
const { managedBureaus, PUBLIC_BUREAUS, SAMPLE_BUREAU } = bureaus;
const assigned = PUBLIC_BUREAUS.slice(1, 3);
const manager = { role: 'frontier', bureau: PUBLIC_BUREAUS[0], frontierBureaus: [...assigned, SAMPLE_BUREAU] };
assert.deepEqual(managedBureaus(manager), assigned);
assert.deepEqual(managedBureaus({ ...manager, role: 'admin' }), PUBLIC_BUREAUS);
assert.deepEqual(managedBureaus({ ...manager, role: 'examiner' }), []);
assert.deepEqual(managedBureaus({ ...manager, bureau: SAMPLE_BUREAU }), [SAMPLE_BUREAU]);
assert.deepEqual(managedBureaus({ ...manager, bureau: SAMPLE_BUREAU, role: 'admin' }), [SAMPLE_BUREAU]);

const { authenticate, authEndpoint, productionSession, AUTH_SCHEMA, LOGIN_SCHEMA, ORG_LOGIN_SCHEMA, PASSWORD_SCHEMA, ACCOUNT_LOGIN_SCHEMA } = await load('auth', {
  ...aliases, './common': common, './accounts': accounts,
  './passwords': await load('passwords', { './accounts': accounts, './common': common, 'node:crypto': await import('node:crypto') }),
  './auth-organizations': await load('auth-organizations', aliases),
  '@/app/lib/runtime-env': { envValue() { throw Error('Sample cannot access production secrets'); } },
});

const sandbox = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response() } }',
  compatibilityDate: '2026-05-15',
  d1Databases: { DB: 'portal-auth-qa', MIGRATION: 'portal-login-upgrade-qa' },
  d1Persist: false,
});
try {
  const db = await sandbox.getD1Database('DB');
  const scope = bureaus.SAMPLE_BUREAU;
  const request = (method, path, headers) => {
    const url = new URL('https://test.invalid/api/v1' + path);
    url.searchParams.set('bureau', scope);
    return new Request(url, { method, headers });
  };
  // Verify the session-only field independently of the account directory comparisons.
  async function sessionActor({ sessionScope, ...actor }) {
    assert.equal(sessionScope, await common.digest(JSON.stringify([
      actor.id, actor.loginId, actor.role, actor.bureau, actor.division, [...actor.frontierBureaus].sort(),
    ])));
    return actor;
  }
  async function api(headers, method, path, body = {}, database = db) {
    const req = request(method, path, headers);
    const actor = await authenticate(req, database, scope);
    const response = await authEndpoint(req, database, scope, path.split('?')[0], actor, body);
    if (!response) return null;
    assert(response.ok);
    if (method === 'GET' && path === '/me') return sessionActor(await response.json());
    return response.json();
  }
  async function signInResponse(body, path = '/auth/login') {
    const req = request('POST', path);
    const actor = await authenticate(req, db, scope);
    return authEndpoint(req, db, scope, path, actor, body);
  }
  async function login(body, path) {
    const response = await signInResponse(body, path);
    assert(response.ok);
    const set = response.headers.get('set-cookie');
    assert.match(set, /^__Host-portal_sample=ps_[a-f0-9]{64};/);
    assert.match(set, /HttpOnly; SameSite=Strict; Max-Age=28800; Secure/);
    const cookie = set.split(';')[0];
    const me = await sessionActor(await response.json());
    assert.deepEqual(await api({ cookie }, 'GET', '/me'), me);
    return {cookie};
  }

  assert.equal(await api({}, 'GET', '/me'), null);
  const bad = (status) => error => error instanceof common.PortalError && error.status === status;
  for (const path of ['/auth/check-code','/auth/register'])
    assert.equal(await signInResponse({ sharedCode: 'sample' }, path), null);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM portal_users').first()).n, 0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM portal_sessions').first()).n, 0);
  const [admin, examiner, frontier] = await Promise.all(['admin', 'examiner', 'frontier'].map(sampleRole => login({ sampleRole })));
  const { items: organizations } = await api(admin, 'GET', '/organizations');
  assert.deepEqual(organizations.map(org => org.bureau), [scope]);
  const { patentGuard, legacyEvaluationIdentity } = await load('legacy', {
    ...aliases, '@/app/lib/runtime-env': { database: () => db }, '@/app/lib/evaluation': evaluation,
    './auth': { productionSession },
  });
  // A sample login cannot become a production identity by renaming its cookie.
  const renamed = {cookie: admin.cookie.replace('portal_sample', 'portal_session')};
  assert.equal(await productionSession(request('GET', '/me', renamed), db), null);
  const legacy = (path, headers) => new Request('https://test.invalid/api/' + path + '?bureau=' + encodeURIComponent(scope), {headers});
  for (const suffix of ['', '/document', '/pdf', '/summary', '/usage', '/fulltext']) {
    const blocked = await patentGuard(legacy('patent' + suffix, admin));
    assert.equal(blocked.status, 403);
    assert.match(blocked.headers.get('cache-control'), /no-store/);
  }
  const select = await legacyEvaluationIdentity(legacy('evaluation', {}), scope);
  assert.deepEqual(select({admin: true}), {admin: true});
  await assert.rejects(() => legacyEvaluationIdentity(legacy('evaluation', renamed)), {status: 401});
  await assert.rejects(() => legacyEvaluationIdentity(legacy('evaluation', {origin: 'https://external.invalid'}), scope), {status: 403});
  const profile = {bureau: scope, division: organizations[0].divisions[0]};
  const alternate = {bureau: scope, division: organizations[0].divisions[1]};
  assert.ok(alternate.division && alternate.division !== profile.division);
  await assert.rejects(() => api(examiner, 'GET', '/admin/users'), bad(403));
  await assert.rejects(() => api(examiner, 'POST', '/me/api-keys'), bad(403));
  for (const viewer of [examiner, frontier, admin]) assert.equal(await api(viewer, 'PUT', '/me/profile', alternate), null);
  await assert.rejects(() => api(admin, 'DELETE', '/admin/users/sample-frontier'), bad(403));
  await assert.rejects(() => api(examiner, 'POST', '/admin/users', profile), bad(403));
  await assert.rejects(() => api(admin, 'POST', '/admin/users', profile), bad(400));
  await assert.rejects(() => login({ code:'잘못된 코드', role:'admin' }), bad(401));
  const password = '가상 시험용 비밀번호 ' + crypto.randomUUID();
  const temporary = crypto.randomUUID();
  const credentials = { password, loginId: '심사.ＡBC_01-가' };
  const normalized = { ...credentials, loginId: '심사.abc_01-가' };
  const invalid = { ...credentials, password: 'incorrect' };
  const demoUsers = (await api(admin, 'GET', '/admin/users')).items.length;
  await assert.rejects(() => signInResponse(invalid), bad(401));
  await assert.rejects(() => signInResponse({ ...profile, loginId: credentials.loginId, sharedCode: 'sample' }), bad(401));
  const create = (data, manager = admin) => api(manager, 'POST', '/admin/users', { ...profile, password: temporary, ...data });
  for (const loginId of ['a', 'a'.repeat(33), '.abc', 'a b', 'a/b', 'a@b.com', 'ADMIN', 'ＳＡＭＰＬＥ-foo']) {
    await assert.rejects(() => create({ loginId }), bad(400));
  }
  for (const fields of [{bureau: undefined}, {division: undefined}, {bureau:'가상국'}, {division:'미지정'}])
    await assert.rejects(() => create({ loginId: normalized.loginId, ...fields }), bad(400));
  for (const valid of ['1', '가', 'a', '!', '🙂', 'short', ' a ', '!@#$%^&*()-_+=', '가'.repeat(128)])
    assert.equal(accounts.passwordError(valid), '');
  const blocked = ['"', "'", '`', ';', '<', '>', '\\', '\t', '\r', '\n', '\0'];
  for (const invalidPassword of [null, 1, '', '   ', 'a'.repeat(129), ...blocked.map(char => 'qa' + char)]) {
    const message = accounts.passwordError(invalidPassword);
    assert.ok(message);
    await assert.rejects(() => create({ loginId: normalized.loginId, password: invalidPassword }),
      error => bad(400)(error) && error.message === message);
  }
  const characterError = error => bad(400)(error) && error.message === accounts.passwordError('<');
  await assert.rejects(() => create({ loginId: 'bad', bureau: '가상국' }, frontier), bad(403));
  await assert.rejects(() => create({ loginId: 'bad', bureaus: [scope] }, frontier), bad(403));
  await assert.rejects(() => create({ loginId: 'bad', bureaus: ['가상국'] }), bad(400));
  assert.equal((await api(admin, 'GET', '/admin/users')).items.length, demoUsers);
  const created = await create({ loginId: credentials.loginId, role: 'admin', id: 'sample-admin' }, frontier);
  assert.equal(created.passwordStatus, 'temporary');
  assert.equal(created.role, 'examiner');
  assert.equal(created.loginId, normalized.loginId);
  assert(!JSON.stringify(created).includes(temporary));
  const initialLogin = { loginId: credentials.loginId, password: temporary };
  const firstVisit = await signInResponse(initialLogin);
  assert.equal(firstVisit.headers.has('set-cookie'), false);
  assert.deepEqual(await firstVisit.json(), { mustChangePassword: true });
  await assert.rejects(() => signInResponse({ ...initialLogin, newPassword: temporary }), bad(400));
  await assert.rejects(() => signInResponse({ ...initialLogin, newPassword: 'no<' }), characterError);
  const firstSession = await login({ ...initialLogin, newPassword: password });
  await assert.rejects(() => login(initialLogin), bad(401));
  const user = await api(firstSession, 'GET', '/me');
  // The first-change prompt and ordinary /me calls must not create a sign-in event.
  const signIns = await db.prepare(`SELECT action FROM portal_auth_events
    WHERE actor_id=? AND bureau=? AND action LIKE 'login.%' ORDER BY rowid`).bind(user.id, scope).all();
  assert.deepEqual(signIns.results.map(row => row.action), ['login.success', 'login.failure']);
  assert.equal(user.id, created.id);
  assert.equal(user.loginId, normalized.loginId);
  assert.notEqual(user.id, 'sample-admin');
  assert.equal(user.role, 'examiner');
  assert.deepEqual(user.frontierBureaus, []);
  assert.equal(user.division, profile.division);
  await assert.rejects(() => create(normalized), bad(409));
  await assert.rejects(() => signInResponse(invalid), bad(401));
  await api(firstSession, 'POST', '/auth/logout');
  const member = await login({ ...normalized, role:'admin', id:'sample-admin', ...alternate });
  assert.deepEqual(await api(member, 'GET', '/me'), user);
  const roster = (await api(admin, 'GET', '/admin/users')).items;
  assert.equal(roster.length, demoUsers + 1);
  assert.equal(roster.find(row => row.id === user.id).loginId, normalized.loginId);
  assert.ok(roster.some(row => row.id === 'sample-admin'));
  assert.deepEqual((await api(frontier, 'GET', '/admin/users')).items, roster.filter(row => row.role !== 'admin'));
  await assert.rejects(() => api(frontier, 'PUT', '/admin/users/sample-admin/profile', alternate), bad(404));

  // Pre-password users never become manageable by assigning a name or resetting a password.
  const oldId = crypto.randomUUID();
  const code = 'pc_' + crypto.randomUUID().replaceAll('-', '').repeat(2);
  await db.prepare('INSERT INTO portal_users (id,bureau,division,code_hash,created_at) VALUES (?,?,?,?,?)')
    .bind(oldId, profile.bureau, profile.division, await common.digest(code), common.iso()).run();
  await db.prepare('INSERT INTO portal_grants (user_id,bureau) VALUES (?,?)').bind(oldId, scope).run();
  await assert.rejects(() => login({code}), bad(401));
  const link = { loginId: 'manager01', password };
  for (const viewer of [admin, frontier]) {
    assert(!(await api(viewer, 'GET', '/admin/users?includeDisabled=1')).items.some(row => row.id === oldId));
    await assert.rejects(() => api(viewer, 'PUT', '/admin/users/' + oldId + '/profile',
      { ...profile, currentLoginId: null, newLoginId: link.loginId, password: temporary }), bad(404));
  }
  const provisioned = await create({ loginId: link.loginId, bureaus: [scope] });
  const linked = await login({ ...initialLogin, loginId: link.loginId, newPassword: password });
  const managerUser = await api(linked, 'GET', '/me');
  assert.equal(managerUser.id, provisioned.id);
  assert.equal(managerUser.role, 'frontier');
  assert.deepEqual(managerUser.frontierBureaus, [scope]);
  assert.deepEqual(await api(await login(link), 'GET', '/me'), managerUser);

  const profileUrl = '/admin/users/' + user.id + '/profile';
  assert.equal(await api(member, 'PUT', '/me/profile', alternate), null);
  await assert.rejects(() => api(member, 'PUT', profileUrl, alternate), bad(403));
  await assert.rejects(() => api(frontier, 'PUT', profileUrl, { ...alternate, bureau: '가상국' }), bad(403));
  await assert.rejects(() => api(frontier, 'PUT', profileUrl, { ...alternate, division: '미지정' }), bad(400));
  await assert.rejects(() => api(admin, 'PUT', '/admin/users/sample-examiner/profile', alternate), bad(403));
  await assert.rejects(() => api(frontier, 'PUT', profileUrl, { ...alternate, bureaus: [scope] }), bad(403));
  await assert.rejects(() => api(admin, 'PUT', profileUrl, { ...alternate, bureaus: ['가상국'] }), bad(400));
  assert.deepEqual(await api(member, 'GET', '/me'), user);
  const reassigned = await api(frontier, 'PUT', profileUrl, { ...alternate, role: 'admin', loginId: 'changed' });
  assert.deepEqual({ ...reassigned, via: 'session' }, { ...user, ...alternate });
  assert.deepEqual((await api(frontier, 'GET', '/admin/users?includeDisabled=1')).items.find(row => row.id === user.id), reassigned);
  assert.deepEqual(await api(await login({ ...normalized, ...alternate }), 'GET', '/me'), { ...user, ...alternate });
  assert.deepEqual(await api(member, 'GET', '/me'), { ...user, ...alternate });
  assert.deepEqual(await db.prepare("SELECT actor_id,target_id FROM portal_auth_events WHERE action='user.profile' AND target_id=?").bind(user.id).first(),
    { actor_id: 'sample-frontier', target_id: user.id });
  await api(frontier, 'PUT', profileUrl, profile);
  const grantUrl = '/admin/users/' + user.id + '/frontier';
  await assert.rejects(() => api(member, 'PUT', grantUrl, {bureaus:[scope]}), bad(403));
  await assert.rejects(() => api(admin, 'PUT', grantUrl, {bureaus:['가상국']}), bad(400));
  assert.equal((await api(admin, 'PUT', grantUrl, {bureaus:[scope]})).role, 'frontier');
  // Moving a user moves the name, not the user's grants or records.
  const movedCredentials = normalized;
  await assert.rejects(() => api(member, 'PUT', profileUrl, alternate), bad(403));
  await assert.rejects(() => api(frontier, 'PUT', profileUrl, alternate), bad(403));
  const changed = { ...await api(admin, 'PUT', profileUrl, {...alternate, role:'admin'}), via: 'session' };
  assert.equal(changed.id, user.id);
  assert.equal(changed.division, alternate.division);
  assert.equal(changed.role, 'frontier');
  assert.deepEqual(changed.frontierBureaus, [scope]);
  assert.deepEqual(await api(await login(movedCredentials), 'GET', '/me'), changed);
  // Names are unique across divisions, including disabled accounts.
  await assert.rejects(() => create(credentials), bad(409));
  const secondCredentials = { loginId: '다른아이디', password };
  await create({ loginId: secondCredentials.loginId });
  const namesake = await login({ ...initialLogin, loginId: secondCredentials.loginId, newPassword: password });
  const secondUser = await api(namesake, 'GET', '/me');
  assert.notEqual(secondUser.id, user.id);
  assert.equal(secondUser.role, 'examiner');
  await assert.rejects(() => api(namesake, 'POST', '/me/api-keys'), bad(403));
  assert.deepEqual(await api(member, 'GET', '/me'), changed);
  assert.deepEqual(await api(await login(movedCredentials), 'GET', '/me'), changed);
  const collision = { ...profile, currentLoginId: user.loginId, newLoginId: secondUser.loginId, password: temporary };
  await assert.rejects(() => api(admin, 'PUT', profileUrl, collision), bad(409));

  const makeKey = () => api(member, 'POST', '/me/api-keys');
  const authenticateKey = key => authenticate(request('GET', '/jobs', {authorization: 'Bearer ' + key}), db, scope);
  const adminKeys = await Promise.all([
    api(admin, 'POST', '/me/api-keys'),
    api(admin, 'POST', '/me/api-keys', {label:'  '}),
    api(admin, 'POST', '/me/api-keys', {label:'샘플 PC'}),
  ]);
  assert.equal(adminKeys[2].label, '샘플 PC');
  assert.notEqual(adminKeys[0].label, adminKeys[1].label);
  const adminList = (await api(admin, 'GET', '/me/api-keys')).items;
  for (const issued of adminKeys) {
    const entry = adminList.find(row => row.id === issued.id);
    assert.equal(entry.label, issued.label);
    assert.equal(entry.key, undefined);
    assert.equal((await authenticateKey(issued.key)).role, 'frontier');
  }
  await assert.rejects(() => api(admin, 'POST', '/me/api-keys', { label: 'x'.repeat(81) }), bad(400));
  const first = await makeKey();
  assert.equal(first.label, '자동화 키 ' + first.id.slice(0, 8).toUpperCase());
  const caller = await authenticateKey(first.key);
  assert.equal(caller.via, 'key');
  assert.equal(caller.id, user.id);
  // A collision in the combined edit must roll back the grant removal and keep the key valid.
  await assert.rejects(() => api(admin, 'PUT', profileUrl, { ...collision, bureaus: [] }), bad(409));
  assert.deepEqual(await api(member, 'GET', '/me'), changed);
  assert.deepEqual(await authenticateKey(first.key), caller);
  const auth = {authorization: 'Bearer ' + first.key};
  assert.equal(await api(auth, 'GET', '/me/api-keys'), null);
  await assert.rejects(() => api({...admin, authorization: 'Bearer invalid'}, 'GET', '/admin/users'), bad(401));
  await assert.rejects(() => authenticateKey('root_pk_' + 'a'.repeat(64)), bad(401));
  assert.equal(await api({cookie:'__Host-portal_sample=root_ps_' + 'a'.repeat(64)}, 'GET', '/me'), null);
  await assert.rejects(() => api(frontier, 'DELETE', '/me/api-keys/' + first.id), bad(404));
  assert.equal((await api(member, 'GET', '/me/api-keys')).items.length, 1);
  const tables = ['portal_users','portal_sessions','portal_api_keys','portal_auth_events','portal_account_logins','portal_passwords'];
  const stored = JSON.stringify(await db.batch(tables.map(name => db.prepare('SELECT * FROM ' + name))));
  for (const secret of [member.cookie.split('=')[1], code, first.key, password, temporary]) assert(!stored.includes(secret));
  assert(!JSON.stringify(await api(admin, 'GET', '/admin/users')).includes(code));
  assert(!JSON.stringify(await api(member, 'GET', '/me/api-keys')).includes(first.key));
  await api(member,'DELETE','/me/api-keys/' + first.id);
  await assert.rejects(() => authenticateKey(first.key), bad(401));
  const second = await makeKey();
  await api(admin, 'DELETE', grantUrl);
  assert.equal((await api(member, 'GET', '/me')).role, 'examiner');
  await assert.rejects(() => authenticateKey(second.key), bad(401));
  await api(admin, 'PUT', grantUrl, {bureaus:[scope]});
  await assert.rejects(() => authenticateKey(second.key), bad(401));
  const third = await makeKey();
  await api(admin, 'DELETE', '/admin/users/' + user.id);
  await assert.rejects(() => authenticateKey(third.key), bad(401));
  await assert.rejects(() => signInResponse(movedCredentials), bad(401));
  await assert.rejects(() => create(movedCredentials), bad(409));
  await assert.rejects(() => api(admin, 'PUT', profileUrl, profile), bad(404));
  await assert.rejects(() => api(frontier, 'PUT', '/admin/users/' + secondUser.id + '/profile', { ...alternate, currentLoginId: secondUser.loginId, newLoginId: user.loginId }), bad(409));
  assert.deepEqual(await api(await login(secondCredentials), 'GET', '/me'), secondUser);
  assert.equal(await api(member, 'GET', '/me'), null);

  // Staff can manage examiners only in the bureaus assigned to them.
  const allUsers = '/admin/users?includeDisabled=1';
  const restore = '/admin/users/' + user.id + '/restore';
  const adminKey = { authorization: 'Bearer ' + adminKeys[0].key };
  const activeOnly = (await api(admin, 'GET', '/admin/users')).items;
  assert(!activeOnly.some(row => row.id === user.id));
  assert.deepEqual((await api(admin, 'GET', '/admin/users?includeDisabled=0')).items, activeOnly);
  const directory = (await api(admin, 'GET', allUsers)).items;
  assert.deepEqual(directory.filter(row => !('disabledAt' in row)), activeOnly);
  // Count active home accounts once, including frontiers, with zeroes for empty divisions.
  const divisions = organizations[0].divisions;
  const frontierDirectory = (await api(frontier, 'GET', allUsers)).items;
  assert.deepEqual(accounts.participation(frontierDirectory, divisions, 'division'), {
    total: 4, counts: new Map([[profile.division, 4], [alternate.division, 0]]),
  });
  assert.deepEqual(accounts.participation(directory, [scope], 'bureau'), { total: 4, counts: new Map([[scope, 4]]) });
  const excluded = directory.filter(u => u.disabledAt || u.role === 'admin');
  assert.equal(accounts.participation(excluded, divisions, 'division').total, 0);
  const stopped = directory.find(row => row.id === user.id);
  assert.equal(stopped.loginId, normalized.loginId);
  assert.equal(stopped.division, alternate.division);
  assert.equal(stopped.disabledAt, new Date(stopped.disabledAt).toISOString());
  const stamp = { disabledAt: stopped.disabledAt };
  const secondPath = '/admin/users/' + secondUser.id;
  // A frontier assigned elsewhere may enter their home bureau only as an examiner.
  await db.prepare('INSERT INTO portal_grants (user_id,bureau) VALUES (?,?)').bind(secondUser.id, '가상국').run();
  assert.equal((await api(namesake, 'GET', '/me')).role, 'frontier');
  for (const viewer of [examiner, namesake]) {
    await assert.rejects(() => api(viewer, 'GET', allUsers), bad(403));
    await assert.rejects(() => api(viewer, 'POST', restore, stamp), bad(403));
  }
  const outside = (await api(frontier, 'GET', allUsers)).items.find(row => row.id === secondUser.id);
  assert.equal(outside.role, 'frontier');
  assert.deepEqual(outside.frontierBureaus, []);
  await assert.rejects(() => api(frontier, 'DELETE', secondPath), bad(403));
  await api(admin, 'DELETE', secondPath + '/frontier');
  await assert.rejects(() => api(frontier, 'DELETE', '/admin/users/sample-admin'), bad(404));
  for (const target of ['sample-examiner', 'sample-frontier', managerUser.id]) {
    await assert.rejects(() => api(frontier, 'DELETE', '/admin/users/' + target), bad(403));
  }
  await assert.rejects(() => api(linked, 'DELETE', '/admin/users/' + managerUser.id), bad(403));
  await assert.rejects(() => api(frontier, 'PUT', secondPath + '/frontier', { bureaus: [scope] }), bad(403));
  await assert.rejects(() => api(frontier, 'DELETE', '/admin/users/' + managerUser.id + '/frontier'), bad(403));
  assert.equal((await api(linked, 'GET', '/me')).role, 'frontier');
  assert.equal(await api(adminKey, 'GET', allUsers), null);
  assert.equal(await api(adminKey, 'POST', restore, stamp), null);
  assert.equal(await api(adminKey, 'DELETE', secondPath), null);
  assert.equal(await api(adminKey, 'PUT', secondPath + '/profile', alternate), null);
  await assert.rejects(() => api(admin, 'POST', restore), bad(400));
  await assert.rejects(() => api(admin, 'POST', restore, { disabledAt: '2000-01-01T00:00:00.000Z' }), bad(409));
  await assert.rejects(() => login(movedCredentials), bad(401));
  await assert.rejects(() => api(admin, 'PUT', grantUrl, { bureaus: [scope] }), bad(404));
  for (const [target, bureau, isAdmin, status] of [
    ['unlinked', scope, 0, 404], ['protected', scope, 1, 403], ['out-of-scope', '가상국', 0, 404],
  ]) {
    await db.prepare('INSERT INTO portal_users (id,bureau,division,is_admin,disabled_at,created_at) VALUES (?,?,?,?,?,?)')
      .bind(target, bureau, profile.division, isAdmin, stopped.disabledAt, common.iso()).run();
    await assert.rejects(() => api(admin, 'POST', '/admin/users/' + target + '/restore', stamp), bad(status));
    await assert.rejects(() => api(frontier, 'POST', '/admin/users/' + target + '/restore', stamp), bad(isAdmin ? 404 : status));
  }
  const adminDirectory = (await api(admin, 'GET', allUsers)).items;
  assert(!adminDirectory.some(row => row.id === 'out-of-scope'));
  assert.ok(adminDirectory.some(row => row.id === 'protected' && row.disabledAt));
  for (const viewer of [frontier, linked]) {
    assert.deepEqual((await api(viewer, 'GET', allUsers)).items, adminDirectory.filter(row => row.role !== 'admin'));
  }
  await db.prepare("UPDATE portal_users SET disabled_at=NULL WHERE id='out-of-scope'").run();
  await assert.rejects(() => api(frontier, 'DELETE', '/admin/users/out-of-scope'), bad(404));
  await assert.rejects(() => api(admin, 'POST', '/admin/users/sample-examiner/restore', stamp), bad(403));

  // Concurrent restores must have a single winner, and cannot restore the previous grants.
  const attempts = await Promise.allSettled([0, 1].map(() =>
    api(admin, 'POST', restore, { ...stamp, role: 'admin', bureaus: [scope] })));
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
  assert.ok(bad(409)(attempts.find(result => result.status === 'rejected').reason));
  const restored = attempts.find(result => result.status === 'fulfilled').value;
  assert.deepEqual(restored, { id: user.id, loginId: user.loginId, ...alternate, role: 'examiner', frontierBureaus: [] });
  assert.deepEqual((await api(admin, 'GET', '/admin/users')).items.find(row => row.id === user.id), restored);
  assert.equal(await api(member, 'GET', '/me'), null);
  const fresh = await login(movedCredentials);
  assert.deepEqual(await api(fresh, 'GET', '/me'), { ...restored, via: 'session' });
  await assert.rejects(() => api(fresh, 'POST', '/me/api-keys'), bad(403));
  assert.deepEqual(await api(namesake, 'GET', '/me'), secondUser);
  await api(admin, 'PUT', grantUrl, { bureaus: [scope] });
  await assert.rejects(() => authenticateKey(third.key), bad(401));
  const freshKey = await api(fresh, 'POST', '/me/api-keys');
  await assert.rejects(() => api(admin, 'POST', restore, stamp), bad(409));
  assert.equal((await authenticateKey(freshKey.key)).id, user.id);
  assert.equal((await api(fresh, 'GET', '/me')).role, 'frontier');
  await api(admin, 'DELETE', '/admin/users/' + user.id);
  await assert.rejects(() => api(admin, 'POST', restore, stamp), bad(409));
  await assert.rejects(() => login(movedCredentials), bad(401));
  assert.equal((await db.prepare("SELECT count(*) AS n FROM portal_auth_events WHERE action='user.restore' AND target_id=?")
    .bind(user.id).first()).n, 1);

  // A frontier can suspend and restore a regular examiner, without reactivating old sessions.
  const visible = async () => (await api(frontier, 'GET', '/admin/users')).items.some(row => row.id === secondUser.id);
  assert(await visible());
  await api(frontier, 'DELETE', secondPath);
  assert.equal(await api(namesake, 'GET', '/me'), null);
  assert.equal(await visible(), false);
  const disabled = (await api(frontier, 'GET', allUsers)).items.find(row => row.id === secondUser.id);
  assert.ok(disabled.disabledAt);
  await assert.rejects(() => api(frontier, 'POST', secondPath + '/restore', { disabledAt: 'stale' }), bad(409));
  await api(frontier, 'POST', secondPath + '/restore', { disabledAt: disabled.disabledAt, role: 'admin', bureaus: [scope] });
  assert(await visible());
  assert.equal(await api(namesake, 'GET', '/me'), null);
  assert.deepEqual(await api(await login(secondCredentials), 'GET', '/me'), secondUser);

  // A rename moves the login, while ownership and the active session stay with the same user ID.
  const secondProfile = secondPath + '/profile';
  const previous = await login(secondCredentials);
  const rename = { ...profile, currentLoginId: secondUser.loginId, newLoginId: '  새이름.ＡBC  ' };
  for (const newLoginId of ['', ' ', 'a', 'a'.repeat(33), 'a b', '.abc', 'ＡＤＭＩＮ', 'Portal-Admin', 'sample-example', null]) {
    await assert.rejects(() => api(frontier, 'PUT', secondProfile, { ...rename, newLoginId }), bad(400));
  }
  await assert.rejects(() => api(previous, 'PUT', secondProfile, rename), bad(403));
  await assert.rejects(() => api(frontier, 'PUT', '/admin/users/' + managerUser.id + '/profile', rename), bad(403));
  await assert.rejects(() => api(frontier, 'PUT', secondProfile, { ...rename, newLoginId: managerUser.loginId }), bad(409));
  assert.deepEqual(await api(previous, 'GET', '/me'), secondUser);
  const next = await api(frontier, 'PUT', secondProfile, rename);
  assert.deepEqual({ ...next, via: 'session' }, { ...secondUser, loginId: '새이름.abc' });
  assert.deepEqual(await api(previous, 'GET', '/me'), { ...next, via: 'session' });
  await assert.rejects(() => signInResponse(secondCredentials), bad(401));
  assert.equal((await api(await login({ ...credentials, loginId: next.loginId }), 'GET', '/me')).id, secondUser.id);
  await assert.rejects(() => api(frontier, 'PUT', secondProfile, { ...rename, newLoginId: '덮어쓰기' }), bad(409));
  assert.equal((await api(previous, 'GET', '/me')).loginId, next.loginId);

  // Save a rename, a move and a grant change together. A collision leaves even the key untouched.
  const combined = '/admin/users/' + managerUser.id + '/profile';
  const { key } = await api(linked, 'POST', '/me/api-keys');
  const move = { ...alternate, currentLoginId: managerUser.loginId, bureaus: [] };
  await assert.rejects(() => api(admin, 'PUT', combined, { ...move, newLoginId: user.loginId }), bad(409));
  assert.deepEqual(await api(linked, 'GET', '/me'), managerUser);
  assert.equal((await authenticateKey(key)).id, managerUser.id);
  await assert.rejects(() => api(admin, 'PUT', combined, { ...move, newLoginId: next.loginId }), bad(409));
  const demoted = await api(admin, 'PUT', combined, { ...move, newLoginId: '전보계정' });
  assert.deepEqual({ ...demoted, via: 'session' }, { ...managerUser, ...alternate, loginId: demoted.loginId, role: 'examiner', frontierBureaus: [] });
  assert.deepEqual(await api(linked, 'GET', '/me'), { ...demoted, via: 'session' });
  assert.equal((await api(await login({ ...credentials, loginId: demoted.loginId }), 'GET', '/me')).id, managerUser.id);
  assert.deepEqual(accounts.participation((await api(frontier, 'GET', allUsers)).items, divisions, 'division'), {
    total: 4, counts: new Map([[profile.division, 3], [alternate.division, 1]]),
  });
  await assert.rejects(() => authenticateKey(key), bad(401));
  const promoted = await api(admin, 'PUT', combined, {
    ...profile, currentLoginId: demoted.loginId, newLoginId: managerUser.loginId, bureaus: [scope],
  });
  assert.deepEqual({ ...promoted, via: 'session' }, managerUser);
  assert.deepEqual(await api(await login(link), 'GET', '/me'), managerUser);
  await assert.rejects(() => authenticateKey(key), bad(401));
  await assert.rejects(() => api(linked, 'PUT', combined, alternate), bad(403));

  // A stale edit must not silently reverse a transfer or reset the renamed account.
  const reset = { ...profile, currentLoginId: next.loginId, currentBureau: scope,
    currentDivision: profile.division, password: '7' };
  await assert.rejects(() => api(frontier, 'PUT', secondProfile, { ...reset, currentDivision: alternate.division }), bad(409));
  await assert.rejects(() => api(frontier, 'PUT', secondProfile, { ...reset, currentLoginId: secondUser.loginId }), bad(409));

  const beforeChange = { loginId: next.loginId, password };
  const otherDevice = await login(beforeChange);
  const changedPassword = '가';
  await assert.rejects(() => api(previous, 'PUT', '/me/password', { password, newPassword: 'new;' }), characterError);
  await assert.rejects(() => api(previous, 'PUT', '/me/password', { password: 'wrong', newPassword: changedPassword }), bad(400));
  assert.deepEqual(await api(previous, 'PUT', '/me/password', { password, newPassword: changedPassword }), { loggedOut: true });
  for (const session of [previous, otherDevice]) assert.equal(await api(session, 'GET', '/me'), null);
  await assert.rejects(() => login(beforeChange), bad(401));
  const afterChange = { ...beforeChange, password: changedPassword };
  const beforeReset = await login(afterChange);
  await assert.rejects(() => api(frontier, 'PUT', secondProfile, { ...reset, password: 'no"' }), characterError);
  assert.equal((await api(beforeReset, 'GET', '/me')).id, next.id);
  await api(frontier, 'PUT', secondProfile, reset);
  assert.equal(await api(beforeReset, 'GET', '/me'), null);
  await assert.rejects(() => login(afterChange), bad(401));
  const afterReset = { ...beforeChange, password: reset.password };
  const challenge = await signInResponse(afterReset);
  assert.equal(challenge.headers.has('set-cookie'), false);
  assert.deepEqual(await challenge.json(), { mustChangePassword: true });
  const competing = await Promise.allSettled([0, 1].map(() => login({ ...afterReset, newPassword: crypto.randomUUID() })));
  assert.equal(competing.filter(result => result.status === 'fulfilled').length, 1);
  assert.ok(bad(401)(competing.find(result => result.status === 'rejected').reason));
  assert.equal((await db.prepare("SELECT count(*) AS n FROM portal_auth_events WHERE action='password.reset' AND target_id=?")
    .bind(next.id).first()).n, 1);

  const assignedFrontier = await create({ loginId: '배정시험', bureaus: [scope] });
  const asFrontier = await login({ ...initialLogin, loginId: assignedFrontier.loginId, newPassword: password });
  assert.deepEqual((await api(asFrontier, 'GET', '/me')).frontierBureaus, [scope]);
  await assert.rejects(() => api(frontier, 'PUT', '/admin/users/' + assignedFrontier.id + '/profile', profile), bad(403));
  const initialPath = '/admin/users/' + assignedFrontier.id + '/initial-password';
  for (const viewer of [admin, frontier, asFrontier]) assert.equal(await api(viewer, 'POST', initialPath, {}), null);
  assert.equal((await api(asFrontier, 'GET', '/me')).id, assignedFrontier.id);
  const listed = JSON.stringify(await api(admin, 'GET', allUsers));
  assert(!listed.includes('password_hash') && !listed.includes(temporary) && !listed.includes(password));
  const oneCharacter = { loginId: '한글자', password: '1' };
  const shortAccount = await create(oneCharacter, frontier);
  assert.deepEqual(await (await signInResponse(oneCharacter)).json(), { mustChangePassword: true });
  const shortSession = await login({ ...oneCharacter, newPassword: '!' });
  assert.equal((await api(shortSession, 'GET', '/me')).id, shortAccount.id);
  await api(shortSession, 'POST', '/auth/logout');
  const signedIn = await login({ ...oneCharacter, password: '!' });
  assert.equal((await api(signedIn, 'GET', '/me')).id, shortAccount.id);
  const absent = { loginId: '비등록', password };
  const unknownFailures = async () => (await db.prepare(`SELECT count(*) AS n FROM portal_auth_events
    WHERE actor_id='' AND target_id='' AND action='login.failure' AND bureau=?`).bind(scope).first()).n;
  const priorFailures = await unknownFailures();
  for (let failed = 0; failed < 10; failed++) await assert.rejects(() => signInResponse(absent), bad(401));
  await assert.rejects(() => signInResponse(absent), bad(429));
  assert.equal(await unknownFailures(), priorFailures + 10);
  assert.deepEqual(await api(await login(link), 'GET', '/me'), managerUser);

  await api(frontier, 'POST', '/auth/logout');
  assert.equal(await api(frontier, 'GET', '/me'), null);
  await db.prepare('UPDATE portal_sessions SET expires_at=? WHERE user_id=?').bind('2000-01-01', 'sample-admin').run();
  assert.equal(await api(admin, 'GET', '/me'), null);

  // Reproduce a 0019 installation with a password account plus two older users that shared a name.
  const prior = await sandbox.getD1Database('MIGRATION');
  await prior.batch([...AUTH_SCHEMA, ...LOGIN_SCHEMA, ...ORG_LOGIN_SCHEMA].map(sql => prior.prepare(sql)));
  const reused = '동명이인';
  for (const [id, name, org] of [['first', reused, profile], ['second', reused, alternate], ['ready', normalized.loginId, profile]]) {
    await prior.batch([
      prior.prepare('INSERT INTO portal_users(id,bureau,division,created_at) VALUES(?,?,?,?)')
        .bind(id, scope, org.division, common.iso()),
      prior.prepare("INSERT INTO portal_org_logins(scope,bureau,division,login_id,user_id) VALUES('sample',?,?,?,?)")
        .bind(scope, org.division, name, id),
    ]);
  }
  await prior.batch(PASSWORD_SCHEMA.map(sql => prior.prepare(sql)));
  const savedHash = await db.prepare('SELECT password_hash FROM portal_passwords WHERE user_id=?').bind(provisioned.id).first('password_hash');
  const oldKey = 'pk_' + 'a'.repeat(64);
  const oldSession = 'ps_' + 'b'.repeat(64);
  await prior.batch([
    prior.prepare("INSERT INTO portal_passwords(user_id,password_hash,must_change) VALUES('ready',?,0)").bind(savedHash),
    prior.prepare("INSERT INTO portal_grants(user_id,bureau) VALUES('first',?)").bind(scope),
    prior.prepare("INSERT INTO portal_sessions(token_hash,user_id,expires_at) VALUES(?,'first',?)")
      .bind(await common.digest(oldSession), common.iso(60000)),
    prior.prepare("INSERT INTO portal_api_keys(id,user_id,bureau,label,token_hash,created_at) VALUES('prior','first',?,'qa',?,?)")
      .bind(scope, await common.digest(oldKey), common.iso()),
  ]);
  const loginReq = request('POST', '/auth/login');
  assert.equal(await authenticate(loginReq, prior, scope), null);
  assert.equal(await authenticate(request('GET', '/me', {cookie: '__Host-portal_sample=' + oldSession}), prior, scope), null);
  await assert.rejects(() => authenticate(request('GET', '/jobs', {authorization: 'Bearer ' + oldKey}), prior, scope), bad(401));
  const session = await authEndpoint(loginReq, prior, scope, '/auth/login', null, { sampleRole: 'admin' });
  const headers = { cookie: session.headers.get('set-cookie').split(';')[0] };
  const directoryAfterUpgrade = async () => (await api(headers, 'GET', allUsers, {}, prior)).items.filter(row => row.role !== 'admin');
  assert.deepEqual((await directoryAfterUpgrade()).map(row => row.id), ['ready']);
  assert.equal((await api({}, 'POST', '/auth/login', normalized, prior)).id, 'ready');
  await assert.rejects(() => api(headers, 'PUT', '/admin/users/first/profile', { ...profile, password }, prior), bad(404));
  const freshLogin = { loginId: reused, password: temporary };
  await assert.rejects(() => api({}, 'POST', '/auth/login', freshLogin, prior), bad(401));
  const replacement = await api(headers, 'POST', '/admin/users', { ...profile, ...freshLogin }, prior);
  assert(!['first', 'second'].includes(replacement.id));
  assert.equal(replacement.role, 'examiner');
  assert.equal((await directoryAfterUpgrade()).find(row => row.id === replacement.id).passwordStatus, 'temporary');
  assert.deepEqual(await api({}, 'POST', '/auth/login', freshLogin, prior), { mustChangePassword: true });
  const active = await api({}, 'POST', '/auth/login', { ...freshLogin, newPassword: password }, prior);
  assert.equal(active.id, replacement.id);
  assert.deepEqual(active.frontierBureaus, []);
  assert.equal((await directoryAfterUpgrade()).length, 2);
  assert((await directoryAfterUpgrade()).every(row => !row.passwordStatus));
  assert.equal((await prior.prepare('SELECT count(*) AS n FROM portal_org_logins').first()).n, 3);
  assert.deepEqual((await prior.prepare("SELECT user_id FROM portal_report_logins WHERE login_id=?").bind(reused).all()).results,
    [{ user_id: replacement.id }]);
  await api(headers, 'PUT', '/admin/users/ready/profile', { ...alternate, currentLoginId: normalized.loginId, newLoginId: '새이름' }, prior);
  await prior.batch(ACCOUNT_LOGIN_SCHEMA.map(sql => prior.prepare(sql)));
  assert.equal((await api({}, 'POST', '/auth/login', { loginId: '새이름', password }, prior)).id, 'ready');
  await assert.rejects(() => api({}, 'POST', '/auth/login', normalized, prior), bad(401));
  console.log('Portal auth passed: password accounts, mandatory first change, directory isolation, grants, suspension, keys and sessions.');
} finally {
  await sandbox.dispose();
}
