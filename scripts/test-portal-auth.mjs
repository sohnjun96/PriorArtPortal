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
const aliases = { '@/app/lib/bureaus': bureaus };
const { authenticate, authEndpoint, productionSession } = await load('auth', {
  ...aliases, './common': common,
  './auth-organizations': await load('auth-organizations', aliases),
  '@/app/lib/runtime-env': { envValue() { throw Error('Sample cannot access production secrets'); } },
});

const sandbox = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response() } }',
  compatibilityDate: '2026-05-15',
  d1Databases: { DB: 'portal-auth-qa' }, d1Persist: false,
});
try {
  const db = await sandbox.getD1Database('DB');
  const scope = bureaus.SAMPLE_BUREAU;
  const request = (method, path, headers) => new Request('https://test.invalid/api/v1' + path + '?bureau=' + encodeURIComponent(scope), { method, headers });
  async function api(headers, method, path, body = {}) {
    const req = request(method, path, headers);
    const actor = await authenticate(req, db, scope);
    const response = await authEndpoint(req, db, scope, path, actor, body);
    if (!response) return null;
    assert(response.ok);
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
    const me = await response.json();
    assert.deepEqual(await api({ cookie }, 'GET', '/me'), me);
    return {cookie};
  }

  assert.equal(await api({}, 'GET', '/me'), null);
  const orgs = await api({}, 'GET', '/organizations');
  assert.deepEqual(orgs.items.map(org => org.bureau), [scope]);
  const [admin, examiner, frontier] = await Promise.all(['admin', 'examiner', 'frontier'].map(sampleRole => login({ sampleRole })));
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
  const bad = (status) => error => error instanceof common.PortalError && error.status === status;
  const profile = {bureau: scope, division: orgs.items[0].divisions[0]};
  await assert.rejects(() => api(examiner, 'GET', '/admin/users'), bad(403));
  await assert.rejects(() => api(examiner, 'POST', '/me/api-keys'), bad(403));
  await assert.rejects(() => api(examiner, 'PUT', '/me/profile', {...profile, division: '미지정'}), bad(400));
  await assert.rejects(() => api(admin, 'DELETE', '/admin/users/sample-frontier'), bad(403));
  await assert.rejects(() => api(examiner, 'POST', '/admin/users', profile), bad(403));
  await assert.rejects(() => api(admin, 'POST', '/admin/users', profile), bad(405));
  await assert.rejects(() => login({ code:'잘못된 코드', role:'admin' }), bad(401));

  const credentials = { sharedCode: 'sample', loginId: '심사.ＡBC_01-가' };
  const normalized = { ...credentials, loginId: '심사.abc_01-가' };
  const invalidCode = { ...credentials, sharedCode: 'incorrect' };
  const register = body => login(body, '/auth/register');
  const demoUsers = (await api(admin, 'GET', '/admin/users')).items.length;
  await assert.rejects(() => signInResponse(invalidCode), bad(401));
  await assert.rejects(() => register({ ...invalidCode, ...profile }), bad(401));
  for (const loginId of ['a', 'a'.repeat(33), '.abc', 'a b', 'a/b', 'a@b.com']) {
    await assert.rejects(() => signInResponse({ ...credentials, loginId }), bad(400));
  }
  const reserved = { ...credentials, loginId: 'ADMIN' };
  await assert.rejects(() => signInResponse(reserved), bad(401));
  await assert.rejects(() => register({ ...reserved, ...profile }), bad(401));
  const firstVisit = await signInResponse(credentials);
  assert.equal(firstVisit.status, 200);
  assert.equal(firstVisit.headers.has('set-cookie'), false);
  const pending = await firstVisit.json();
  assert.equal(pending.needsRegistration, true);
  assert.equal(pending.loginId, normalized.loginId);
  assert.deepEqual(pending.organizations, orgs.items);
  assert.equal(pending.id, undefined);
  assert.equal(pending.sharedCode, undefined);
  await assert.rejects(() => register(credentials), bad(400));
  await assert.rejects(() => register({ ...credentials, ...profile, bureau: '가상국' }), bad(400));
  await assert.rejects(() => register({ ...credentials, ...profile, division: '미지정' }), bad(400));
  assert.equal((await api(admin, 'GET', '/admin/users')).items.length, demoUsers);

  // The shared code permits self-registration but cannot grant staff permissions.
  const signup = { ...credentials, ...profile, role:'admin', id:'sample-admin', frontierBureaus: [scope] };
  const firstSession = await register(signup);
  const user = await api(firstSession, 'GET', '/me');
  assert.equal(user.loginId, normalized.loginId);
  assert.notEqual(user.id, 'sample-admin');
  assert.equal(user.role, 'examiner');
  assert.deepEqual(user.frontierBureaus, []);
  assert.equal(user.division, profile.division);
  await assert.rejects(() => register({ ...normalized, ...profile }), bad(409));
  await assert.rejects(() => signInResponse(invalidCode), bad(401));
  await api(firstSession, 'POST', '/auth/logout');
  const member = await login({ ...normalized, role:'admin', id:'sample-admin' });
  assert.deepEqual(await api(member, 'GET', '/me'), user);
  const roster = (await api(admin, 'GET', '/admin/users')).items;
  assert.equal(roster.length, demoUsers + 1);
  assert.equal(roster.find(row => row.id === user.id).loginId, normalized.loginId);

  // An existing personal code may link one legacy account exactly once.
  const oldId = crypto.randomUUID();
  const code = 'pc_' + crypto.randomUUID().replaceAll('-', '').repeat(2);
  await db.prepare('INSERT INTO portal_users (id,bureau,division,code_hash,created_at) VALUES (?,?,?,?,?)')
    .bind(oldId, profile.bureau, profile.division, await common.digest(code), common.iso()).run();
  await db.prepare('INSERT INTO portal_grants (user_id,bureau) VALUES (?,?)').bind(oldId, scope).run();
  await assert.rejects(() => login({code}), bad(401));
  const link = { ...profile, sharedCode: 'sample', loginId: 'legacy01', legacyCode: code };
  await assert.rejects(() => register({ ...link, legacyCode: 'pc_' + 'a'.repeat(64) }), bad(401));
  await assert.rejects(() => register({ ...link, division:orgs.items[0].divisions[1] }), bad(400));
  const linked = await register(link);
  const migrated = await api(linked, 'GET', '/me');
  assert.equal(migrated.id, oldId);
  assert.equal(migrated.role, 'frontier');
  assert.deepEqual(migrated.frontierBureaus, [scope]);
  assert.equal((await db.prepare('SELECT code_hash FROM portal_users WHERE id=?').bind(oldId).first()).code_hash, null);
  await assert.rejects(() => register({ ...link, loginId: 'legacy02' }), bad(401));
  const returning = await login({sharedCode: 'sample', loginId: 'legacy01'});
  assert.deepEqual(await api(returning, 'GET', '/me'), migrated);

  const grantUrl = '/admin/users/' + user.id + '/frontier';
  await assert.rejects(() => api(member, 'PUT', grantUrl, {bureaus:[scope]}), bad(403));
  await assert.rejects(() => api(admin, 'PUT', grantUrl, {bureaus:['가상국']}), bad(400));
  assert.equal((await api(admin, 'PUT', grantUrl, {bureaus:[scope]})).role, 'frontier');
  const changed = await api(member, 'PUT', '/me/profile', {...profile, division:orgs.items[0].divisions[1], role:'admin'});
  assert.equal(changed.role, 'frontier');
  assert.deepEqual(changed.frontierBureaus, [scope]);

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
  const auth = {authorization: 'Bearer ' + first.key};
  assert.equal(await api(auth, 'GET', '/me/api-keys'), null);
  await assert.rejects(() => api({...admin, authorization: 'Bearer invalid'}, 'GET', '/admin/users'), bad(401));
  await assert.rejects(() => authenticateKey('root_pk_' + 'a'.repeat(64)), bad(401));
  assert.equal(await api({cookie:'__Host-portal_sample=root_ps_' + 'a'.repeat(64)}, 'GET', '/me'), null);
  await assert.rejects(() => api(frontier, 'DELETE', '/me/api-keys/' + first.id), bad(404));
  assert.equal((await api(member, 'GET', '/me/api-keys')).items.length, 1);
  const tables = ['portal_users','portal_sessions','portal_api_keys','portal_auth_events','portal_login_ids'];
  const stored = JSON.stringify(await db.batch(tables.map(name => db.prepare('SELECT * FROM ' + name))));
  for (const secret of [member.cookie.split('=')[1], code, first.key]) assert(!stored.includes(secret));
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
  await assert.rejects(() => signInResponse(credentials), bad(401));
  await assert.rejects(() => register(signup), bad(409));
  assert.equal(await api(member, 'GET', '/me'), null);
  await api(frontier, 'POST', '/auth/logout');
  assert.equal(await api(frontier, 'GET', '/me'), null);
  await db.prepare('UPDATE portal_sessions SET expires_at=? WHERE user_id=?').bind('2000-01-01', 'sample-admin').run();
  assert.equal(await api(admin, 'GET', '/me'), null);

  console.log('Portal auth passed: shared-code registration, normalized ID login, legacy linking, disabled IDs, isolated sample identities, profiles, grants, hashed credentials, logout, expiry, automatic key labels and key revocation.');
} finally {
  await sandbox.dispose();
}
