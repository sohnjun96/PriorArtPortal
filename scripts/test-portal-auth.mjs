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
  async function login(body) {
    const req = request('POST', '/auth/login');
    const actor = await authenticate(req, db, scope);
    const response = await authEndpoint(req, db, scope, '/auth/login', actor, body);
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
  await assert.rejects(() => api(examiner, 'POST', '/me/api-keys', {label:'test'}), bad(403));
  await assert.rejects(() => api(examiner, 'PUT', '/me/profile', {...profile, division: '미지정'}), bad(400));
  await assert.rejects(() => api(admin, 'DELETE', '/admin/users/sample-frontier'), bad(403));
  await assert.rejects(() => api(admin, 'POST', '/admin/users', {...profile, bureau: '가상국'}), bad(400));
  await assert.rejects(() => login({ code:'잘못된 코드', role:'admin' }), bad(401));

  const {user, code} = await api(admin, 'POST', '/admin/users', {...profile, role:'admin', frontierBureaus: [scope]});
  assert.equal(user.role, 'examiner');
  const member = await login({code, role:'admin', id:'sample-admin'});
  const grantUrl = '/admin/users/' + user.id + '/frontier';
  await assert.rejects(() => api(member, 'PUT', grantUrl, {bureaus:[scope]}), bad(403));
  await assert.rejects(() => api(admin, 'PUT', grantUrl, {bureaus:['가상국']}), bad(400));
  assert.equal((await api(admin, 'PUT', grantUrl, {bureaus:[scope]})).role, 'frontier');
  const changed = await api(member, 'PUT', '/me/profile', {...profile, division:orgs.items[0].divisions[1], role:'admin'});
  assert.equal(changed.role, 'frontier');
  assert.deepEqual(changed.frontierBureaus, [scope]);

  const makeKey = () => api(member, 'POST', '/me/api-keys', {label:'샘플 PC'});
  const authenticateKey = key => authenticate(request('GET', '/jobs', {authorization: 'Bearer ' + key}), db, scope);
  const first = await makeKey();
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
  const tables = ['portal_users','portal_sessions','portal_api_keys','portal_auth_events'];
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
  await assert.rejects(() => login({ code }), bad(401));
  assert.equal(await api(member, 'GET', '/me'), null);
  await api(frontier, 'POST', '/auth/logout');
  assert.equal(await api(frontier, 'GET', '/me'), null);
  await db.prepare('UPDATE portal_sessions SET expires_at=? WHERE user_id=?').bind('2000-01-01', 'sample-admin').run();
  assert.equal(await api(admin, 'GET', '/me'), null);

  console.log('Portal auth passed: isolated sample identities, profiles, grants, hashed credentials, logout, expiry, role and key revocation.');
} finally {
  await sandbox.dispose();
}
