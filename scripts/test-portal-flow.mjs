// Start Pages with an isolated local D1, then set PORTAL_TEST_URL to its loopback origin.
import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { defaultJobStates } from '../app/lib/portal/job-states.ts';
import { nextUnratedIndex } from '../app/lib/portal/request-evaluation.ts';

const base = new URL(process.env.PORTAL_TEST_URL || 'http://invalid');
assert.ok(base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) &&
  base.port && base.origin + '/' === base.href, 'Set PORTAL_TEST_URL to a local, isolated Pages server (http://127.0.0.1:PORT).');
const bureau = '샘플';
const division = '샘플심사과';
const policyPath = '/admin/bureaus/' + encodeURIComponent(bureau) + '/policy';
const success = [200, 201, 204];

// Both decisions count, including an explicit choice not to cite a document.
const rated = { score: 4, cited: false };
const missingScore = { score: null, cited: true };
const missingChoice = { score: 5, cited: null };
assert.equal(nextUnratedIndex([rated, rated, missingScore, missingChoice], 0), 2);
assert.equal(nextUnratedIndex([missingChoice, rated, missingScore], 2), 0);
assert.equal(nextUnratedIndex([rated, missingChoice], 1), 1);
assert.equal(nextUnratedIndex([rated, { score: 1, cited: true }], 1), -1);
assert.equal(nextUnratedIndex([], 0), -1);

// vinext's development server injects client CSS dynamically. The built Pages
// document must ship those styles in its initial response as well.
async function verifyPageStyles() {
  const url = new URL('/' + bureau + '/portal', base);
  const page = await fetch(url, { redirect: 'error' });
  assert.equal(page.status, 200);
  const html = await page.text();
  // The browser resolves the session after hydration. Never flash workspace navigation first.
  assert.match(html, /<main\b[^>]*\sid=["']pp-main["']/i, 'Missing portal main region');
  const classes = new Set(Array.from(html.matchAll(/\sclass=["']([^"']*)["']/gi), m => m[1].split(/\s+/)).flat());
  assert.ok(classes.has('pp-guest'), 'Expected guest layout before session resolution');
  const navigation = ['pp-sidebar', 'pp-mobile-header', 'pp-drawer'];
  for (const name of navigation) {
    assert.ok(!classes.has(name), 'Unexpected signed-in navigation in initial HTML: ' + name);
  }
  const links = Array.from(html.matchAll(/<link\b[^>]*>/gi), m => m[0])
    .filter(tag => /\brel=["']stylesheet["']/i.test(tag))
    .map(tag => new URL(/\bhref=["']([^"']+)["']/i.exec(tag)[1], url));
  if (html.includes('/@vite/client')) return;
  const css = await Promise.all(links.filter(link => link.origin === base.origin).map(async link => {
    // Ask Vite for the stylesheet itself, not its JavaScript module wrapper.
    const result = await fetch(link, { redirect: 'error', headers: { Accept: 'text/css,*/*;q=0.1' } });
    assert.equal(result.status, 200);
    assert.match(result.headers.get('Content-Type'), /^text\/css/i);
    return result.text();
  }));
  for (const name of [...navigation, 'pp-guest', 'pp-welcome', 'pp-login-art', 'pp-motion', 'pp-role', 'notice-markdown',
    'pp-admin-panel', 'pp-admin-directory', 'pp-admin-model', 'pp-admin-dialog', 'pp-notice',
    'pp-stat-metrics', 'pp-performance-chart', 'pp-notice-overview', 'pp-notice-table',
    'pp-api', 'pp-reader-stage', 'pp-reader-layout', 'pp-reader-choice', 'pp-reader-inspector', 'pp-reader-copy',
    'pp-reader-models', 'pp-reader-evaluation', 'pp-reader-memo', 'pp-reader-autosave', 'pp-reader-results',
    'pp-eval-results', 'pp-eval-documents', 'pp-overall-memo',
    'pp-import', 'pp-delivery-submit', 'pp-citation-kind', 'pp-citation-editor', 'pp-report-editor', 'pp-work-dialog',
    'pp-rail-toggle', 'pp-login-help', 'pp-password-field', 'pp-work-filters', 'pp-request-tabs', 'pp-request-search',
    'pp-request-action', 'pp-request-refresh', 'pp-partial-result', 'pp-reader-actions', 'pp-reader-cite', 'pp-reader-facts']) {
    assert.ok(css.some(text => text.includes('.' + name)), 'Missing portal stylesheet rule .' + name);
  }
  for (const name of ['pp-login-org', 'pp-login-link', 'pp-login-steps', 'pp-verified-code', 'pp-stat-ring', 'pp-reader-progress', 'pp-reader-dialog', 'pp-reader-claims', 'pp-delivery-list', 'pp-overall-row', 'pp-result-edit', 'pp-reader-comment', 'pp-eval-jump']) {
    assert.ok(!css.some(text => text.includes('.' + name)), 'Unexpected obsolete portal style .' + name);
  }
  assert.ok(css.some(text => text.includes('Noto Sans KR Variable') && text.includes('noto-sans-kr-')),
    'Missing bundled portal font');
  console.log('Passed initial Pages document and portal stylesheet checks.');
}
await verifyPageStyles();

function client(key) {
  let cookie;
  async function api(path, method = 'GET', body, expected = success, replay = randomUUID(), scope) {
    const url = new URL('/api/v1' + path, base);
    url.searchParams.set('bureau', bureau);
    const headers = { Origin: base.origin };
    if (key) headers.Authorization = 'Bearer ' + key;
    if (cookie) headers.Cookie = cookie;
    if (scope !== undefined) headers['X-Portal-Scope'] = scope;
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      if (replay) headers['Idempotency-Key'] = replay;
    }
    const res = await fetch(url, { method, headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(15000) });
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('application/json') ? await res.json() : null;
    assert.ok([expected].flat().includes(res.status), method + ' ' + path + ' returned ' + res.status + ' ' + (data?.code ?? ''));
    if (data?.mustChangePassword || !res.ok) {
      assert.equal(res.headers.has('set-cookie'), false, 'Rejected or incomplete sign-in must not create a session');
    }
    if (res.headers.has('set-cookie')) {
      const value = res.headers.get('set-cookie');
      assert.ok(value.includes('HttpOnly') && value.includes('SameSite=Strict'), 'Session cookie flags missing');
      cookie = value.split(';')[0];
    }
    if (!res.ok) return { status: res.status, code: data?.code };
    return data ?? res;
  }
  api.withScope = scope => (path, method, body, expected, replay) => api(path, method, body, expected, replay, scope);
  return api;
}

const admin = client(), examiner = client(), frontier = client(), other = client();
const users = [];
async function createUser(api, loginId = '연습-' + randomUUID().slice(0, 18), selectedDivision = division) {
  const { items } = await admin('/organizations');
  assert.deepEqual(items.map(org => org.bureau), [bureau]);
  assert.ok(items[0].divisions.includes(selectedDivision));
  await api('/me', 'GET', undefined, 401);
  const initial = { loginId, password: randomUUID() };
  const user = await admin('/admin/users', 'POST', { ...initial, bureau, division: selectedDivision });
  users.push(user.id);
  assert.equal(user.loginId, loginId);
  assert.equal(user.role, 'examiner');
  assert.deepEqual(user.frontierBureaus, []);
  assert.deepEqual(await api('/auth/login', 'POST', initial), { mustChangePassword: true });
  await api('/me', 'GET', undefined, 401);
  const password = randomUUID();
  const first = await api('/auth/login', 'POST', { ...initial, newPassword: password });
  assert.match(first.sessionScope, /^[a-f0-9]{64}$/);
  const tab = api.withScope(first.sessionScope);
  assert.deepEqual(await tab('/me'), first);
  await tab('/auth/logout', 'POST', {});
  const actor = await api('/auth/login', 'POST', { password, loginId: loginId.toUpperCase() });
  assert.equal(actor.sessionScope, first.sessionScope);
  assert.deepEqual(await tab('/me'), actor);
  assert.equal(actor.id, user.id);
  assert.equal(actor.loginId, loginId);
  assert.equal(actor.bureau, bureau);
  assert.equal(actor.division, selectedDivision);
  assert.equal(actor.role, 'examiner');
  return actor.id;
}
async function checkNotices(pc) {
  await client()('/notice', 'GET', undefined, 401);
  await pc('/notice', 'GET', undefined, 403);
  const original = await examiner('/notice');
  const draft = { version: original.version, markdown: '**샘플** 공지' };
  await examiner('/notice', 'PUT', draft, 403);
  await pc('/notice', 'PUT', draft, 403);
  await admin('/notice', 'PUT', { version: draft.version }, 400);
  await admin('/notice', 'PUT', { ...draft, markdown: '가'.repeat(20_001) }, 400);
  const posted = await frontier('/notice', 'PUT', draft);
  assert.equal(posted.version, original.version + 1);
  assert.equal(posted.markdown, draft.markdown);
  assert.ok(Number.isFinite(Date.parse(posted.updatedAt)));
  assert.deepEqual(await examiner('/notice'), posted);
  const published = await admin('/admin/intake');
  assert.equal(published.items[0].noticePublished, true);
  assert.ok(!('markdown' in published.items[0]));
  for (const api of [admin, frontier]) assert.deepEqual(await api('/admin/intake?scope=current'), published);
  await admin('/notice', 'PUT', draft, 409);
  const edited = await admin('/notice', 'PUT', { version: posted.version, markdown: '수정 공지' });
  assert.equal((await examiner('/notice')).markdown, '수정 공지');
  const removed = await frontier('/notice', 'PUT', { version: edited.version, markdown: '' });
  await admin('/notice', 'PUT', edited, 409);
  assert.equal((await examiner('/notice')).markdown, '');
  assert.equal((await frontier('/admin/intake?scope=current')).items[0].noticePublished, false);
  if (original.markdown) await admin('/notice', 'PUT', { version: removed.version, markdown: original.markdown });
  console.log('Passed notice publication, editing, withdrawal, stale saves and role checks.');
}

async function checkRegistration() {
  const loginId = 'qa-' + randomUUID().slice(0, 18);
  const form = { loginId, password: randomUUID(), bureau, division };
  const wrong = { loginId, password: randomUUID() };
  const probe = client();
  await probe('/auth/check-code', 'POST', { sharedCode: 'sample' }, 401);
  await probe('/auth/login', 'POST', wrong, 401);
  await probe('/auth/register', 'POST', form, 401);
  await probe('/admin/users', 'POST', form, 401);
  await admin('/admin/users', 'POST', { ...form, division: '미지정' }, 400);
  const count = async () => (await admin('/admin/users')).items.length;
  const initial = await count();
  const attempts = await Promise.all([loginId, loginId.toUpperCase()].map(name =>
    admin('/admin/users', 'POST', { ...form, loginId: name, division: name === loginId ? division : '예시심사과' }, [...success, 409])));
  const created = attempts.filter(row => row.id);
  users.push(...created.map(row => row.id));
  assert.equal(created.length, 1);
  assert.equal(attempts.filter(row => row.status === 409).length, 1);
  assert.equal(await count(), initial + 1, 'Concurrent signup left an orphaned account');
  await probe('/auth/login', 'POST', wrong, 401);
  await probe('/auth/login', 'POST', { loginId, sharedCode: 'sample' }, 401);
  assert.deepEqual(await probe('/auth/login', 'POST', form), { mustChangePassword: true });
  await probe('/me', 'GET', undefined, 401);
  await admin('/admin/users/' + created[0].id, 'DELETE');
  users.pop();
  await probe('/auth/login', 'POST', form, 401);
  await admin('/admin/users', 'POST', form, 409);
  assert.equal(await count(), initial);
  console.log('Passed provisioned login, concurrent creation, closed registration and disabled ID checks.');
}
const randomNumber = () => '10-2024-' + String(randomInt(1_000_000, 10_000_000));
async function lookup(api = examiner, applicationNumber = randomNumber()) {
  const result = await api('/applications/lookup', 'POST', { applicationNumber });
  assert.equal(result.publicationStatus, 'published');
  const [set] = result.claimSets;
  assert.equal(set.source, 'amendment');
  assert.ok(set.claims.length > 0);
  return { lookupId: result.lookupId, claimSetId: set.claimSetId,
    searchReferenceDate: result.applicationDate, searchNotes: '샘플 검증' };
}

async function checkModelPolicy(policy, previous, pc) {
  for (const api of [examiner, frontier, pc]) await api('/admin/intake', 'GET', undefined, 403);
  for (const api of [examiner, pc]) {
    await api('/admin/intake?scope=current', 'GET', undefined, 403);
    await api(policyPath, 'GET', undefined, 403);
    await api(policyPath, 'PUT', policy, 403);
  }
  assert.deepEqual(await frontier(policyPath), policy);
  const mismatchedPath = '/admin/bureaus/' + encodeURIComponent('가상국') + '/policy';
  for (const api of [frontier, admin]) {
    await api(mismatchedPath, 'GET', undefined, 403);
    await api(mismatchedPath, 'PUT', policy, 403);
  }
  const models = Array.from({ length: 8 }, (_, i) => '테스트 AI-' + (i + 1));
  for (const invalid of [
    { models: [] }, { models: [...models, '초과'] }, { models: ['Demo', 'demo'] },
    { inactiveModels: null }, { inactiveModels: 'Demo' }, { inactiveModels: [false] },
    { inactiveModels: [' AI'] }, { inactiveModels: ['AI/1'] }, { inactiveModels: ['a'.repeat(41)] },
    { inactiveModels: ['Demo', 'demo'] }, { models: ['Demo'], inactiveModels: ['demo'] },
    { bureauLimit: 0 }, { bureauLimit: 1.5 }, { bureauLimit: 1_000_001 }, { bureauLimit: '5' },
    { requestsPaused: 'false' }, { requestsPaused: 1 }, { requestsPaused: null },
  ]) await admin(policyPath, 'PUT', { ...policy, ...invalid }, 400);

  // Deactivate the originals. The eight-model limit applies only to new jobs.
  let current = await frontier(policyPath, 'PUT', { ...policy, models, inactiveModels: policy.models });
  try {
    assert.deepEqual(current.inactiveModels, policy.models);
    assert.deepEqual(await admin(policyPath), current);
    await admin(policyPath, 'PUT', policy, 409);
    const maxCitations = policy.maxCitations === 1 ? 2 : 1;
    current = await frontier(policyPath, 'PUT', { models, maxCitations, limit: policy.limit, version: current.version });
    assert.equal(current.maxCitations, policy.maxCitations, 'Older clients cannot change the citation limit');
    assert.deepEqual(await admin(policyPath), current);
    assert.deepEqual(current.inactiveModels, policy.models, 'Saving limits dropped the inactive catalog');
    const originalJobs = (await examiner('/requests/' + previous.requestId)).jobs;
    assert.deepEqual(originalJobs.map(job => job.jobId), previous.jobs.map(job => job.jobId));
    assert.deepEqual(originalJobs.map(job => job.model), policy.models);
    assert.ok(originalJobs.every(job => job.maxCitations === policy.maxCitations));
    const next = await examiner('/requests', 'POST', await lookup());
    assert.deepEqual(next.jobs.map(job => job.model), models);
    assert.ok(next.jobs.every(job => job.maxCitations === policy.maxCitations));
    await examiner('/requests/' + next.requestId + '/cancel', 'POST', {});
  } finally {
    const restored = await admin(policyPath, 'PUT', {
      ...policy, inactiveModels: policy.inactiveModels ?? [], version: current.version,
    });
    assert.deepEqual(restored, { ...policy, version: current.version + 1 });
    assert.deepEqual(await admin(policyPath), restored);
  }
  console.log('Passed bureau manager catalog, operating limits, duplicate names and unchanged historical jobs.');
}

async function checkLastSlot(limit) {
  // The first request remains in use. Fill the remaining quota except for one slot.
  const pending = [];
  for (let count = 1; count < limit - 1; count++) {
    pending.push(await examiner('/requests', 'POST', await lookup()));
  }
  assert.equal((await examiner('/requests')).used, limit - 1);
  const candidates = await Promise.all([lookup(), lookup()]);
  assert.notEqual(candidates[0].claimSetId, candidates[1].claimSetId);
  const race = await Promise.all(candidates.map(input => examiner('/requests', 'POST', input, [...success, 409])));
  assert.equal(race.filter(row => row.requestId).length, 1);
  assert.equal(race.filter(row => row.status === 409).length, 1);
  assert.equal((await examiner('/requests')).used, limit);
  pending.push(race.find(row => row.requestId));
  for (const row of pending) await examiner('/requests/' + row.requestId + '/cancel', 'POST', {});
  assert.equal((await examiner('/requests')).used, 1);
  console.log('Passed simultaneous requests for the final quota slot.');
}

async function intakeRow({ limit, bureauLimit, requestsPaused, version }, bureauUsed) {
  const overview = await admin('/admin/intake');
  const noticePublished = !!(await admin('/notice')).markdown;
  assert.deepEqual(overview, { items: [{ bureau, limit, bureauLimit, bureauUsed, requestsPaused, version, noticePublished }] });
  assert.deepEqual(await admin('/admin/intake?scope=current'), overview);
  return overview.items[0];
}

async function checkIntake(request, inputs, requestToken, initialUsed) {
  const peer = client();
  await createUser(peer, undefined, '예시심사과');
  const original = await admin(policyPath);
  let policy = original;
  async function save(api, patch, version = policy.version) {
    const expected = { ...policy, ...patch, version: version + 1 };
    policy = await api(policyPath, 'PUT', { ...patch, version });
    assert.deepEqual(policy, expected);
  }
  async function usage(api, used, bureauUsed, path = '/requests') {
    // Neither the visible tab nor pagination should affect the two quotas.
    const data = await api(path);
    assert.equal(data.used, used);
    assert.equal(data.limit, policy.limit);
    assert.equal(data.bureauUsed, bureauUsed);
    assert.equal(data.bureauLimit, policy.bureauLimit);
    assert.equal(data.requestsPaused, policy.requestsPaused);
  }
  const capacity = initialUsed + 1;
  const cancel = (api, row) => api('/requests/' + row.requestId + '/cancel', 'POST', {});
  const replay = () => examiner('/requests', 'POST', inputs, success, requestToken);
  try {
    await usage(examiner, 1, initialUsed);
    // Make a reset to the default catalog or a dropped prompt visible on partial updates.
    const model = original.models.at(-1);
    await save(admin, { ...original, models: [...original.models].reverse(), inactiveModels: ['연습용 AI'],
      prompts: [{ model, modelVersion: 'test-model', version: 'v1', selected: true, effectiveDate: '',
        description: '샘플 설정', content: '기존 프롬프트 보존 확인' }] });
    const row = await intakeRow(policy, initialUsed);
    await save(admin, { limit: 1, bureauLimit: 1_000_000 }, row.version);
    await admin(policyPath, 'PUT', { version: row.version, requestsPaused: true }, 409);
    assert.deepEqual(await admin(policyPath), policy);
    await examiner('/requests', 'POST', await lookup(), 409);
    await usage(examiner, 1, initialUsed);

    await save(frontier, { requestsPaused: true });
    await save(frontier, { limit: original.limit, bureauLimit: capacity });
    // A catalog update from an older client must keep both intake settings.
    const { models, limit, version } = policy;
    const retained = { ...policy, version: version + 1 };
    policy = await admin(policyPath, 'PUT', { models, limit, version });
    assert.deepEqual(policy, retained);
    assert.deepEqual(await frontier(policyPath), policy);
    await usage(peer, 0, initialUsed);
    const pending = await lookup(peer);
    await peer('/requests', 'POST', pending, 409);
    assert.deepEqual(await replay(), request);
    const existing = await examiner('/requests/' + request.requestId);
    assert.equal(existing.state, 'pending');
    assert.deepEqual(existing.jobs.map(job => job.jobId), request.jobs.map(job => job.jobId));

    const paused = await intakeRow(policy, initialUsed);
    await save(admin, { requestsPaused: false }, paused.version);
    const accepted = await peer('/requests', 'POST', pending);
    await intakeRow(policy, capacity);
    await usage(peer, 1, capacity);
    await usage(examiner, 1, capacity, '/requests?overview=1&status=cancelled&limit=1');
    await examiner('/requests', 'POST', await lookup(), 409);
    assert.deepEqual(await replay(), request);
    await cancel(peer, accepted);
    await usage(peer, 0, initialUsed);
    await intakeRow(policy, initialUsed);

    // Both examiners have personal quota left, but only one bureau slot remains.
    const applicants = [examiner, peer];
    const candidates = await Promise.all(applicants.map(api => lookup(api)));
    const race = await Promise.all(applicants.map((api, i) =>
      api('/requests', 'POST', candidates[i], [...success, 409])));
    assert.equal(race.filter(row => row.requestId).length, 1);
    assert.equal(race.filter(row => row.status === 409).length, 1);
    const winner = race.findIndex(row => row.requestId);
    await usage(examiner, winner === 0 ? 2 : 1, capacity);
    await usage(peer, winner === 1 ? 1 : 0, capacity);
    await cancel(applicants[winner], race[winner]);
    await usage(examiner, 1, initialUsed);
  } finally {
    const restored = await admin(policyPath, 'PUT', { ...original, version: policy.version,
      inactiveModels: original.inactiveModels ?? [], prompts: original.prompts ?? [] });
    assert.deepEqual(restored, { ...original, version: policy.version + 1 });
    policy = restored;
  }
  await usage(peer, 0, initialUsed);
  await intakeRow(policy, initialUsed);
  console.log('Passed admin intake overview, partial updates, pause, replay, shared quota, concurrent submissions and cancellation.');
}

async function checkStatisticsFilters(request, examinerLogin, cancelledDivision, otherLogin) {
  const path = '/stats/monthly?detail=filters';
  await examiner(path, 'GET', undefined, 403);
  await frontier(path + '&all=1', 'GET', undefined, 403);
  await admin(path + '&month=2024-13', 'GET', undefined, 400);
  const options = await admin(path);
  assert.deepEqual(await admin(path + '&all=1'), options, 'Sample scope must remain isolated');
  assert.deepEqual(options.months, [...new Set(options.months)].sort().reverse());
  for (const list of Object.values(options)) assert.equal(list.length, new Set(list).size);
  const month = new Date(Date.parse(request.requestedAt) + 9 * 3600_000).toISOString().slice(0, 7);
  assert.ok(options.months.includes(month));
  assert.ok(options.examiners.includes(examinerLogin));
  const cancelled = await admin(path + '&division=' + encodeURIComponent(cancelledDivision));
  assert.ok(!cancelled.examiners.includes(otherLogin), 'Cancelled examiner must not appear in the other division');
  assert.deepEqual(await admin(path + '&month=2000-02'), {
    months: options.months, divisions: [], examiners: [], models: [], cpcs: [],
  });

  const scope = '&' + new URLSearchParams({ month, division: request.division });
  const choices = await admin(path + scope);
  const { examiners, ...publicChoices } = choices;
  assert.deepEqual(choices.divisions, (await admin(path + '&month=' + month)).divisions);
  assert.ok(choices.divisions.includes(request.division));
  assert.ok(examiners.includes(examinerLogin));
  const [cpc] = request.cpc;
  assert.ok(choices.cpcs.includes(cpc));
  for (const job of request.jobs) assert.ok(choices.models.includes(job.model));
  const monthly = await admin('/stats/monthly?' + new URLSearchParams({ month, division: request.division }));
  assert.deepEqual([...choices.models].sort(), monthly.models.map(row => row.model).sort());
  assert.deepEqual(await admin(path + scope + '&model=unknown&cpc=missing&examiner=other'), choices);
  assert.deepEqual(await frontier(path + scope), publicChoices);

  const stats = '/stats/monthly?examiner=' + encodeURIComponent(examinerLogin) + scope + '&cpc=';
  assert.equal((await admin(stats + encodeURIComponent(cpc) + '&cpcExact=1')).requests, 1);
  const prefix = stats + encodeURIComponent(cpc.slice(0, 4));
  assert.equal((await admin(prefix)).requests, 1);
  assert.equal((await admin(prefix + '&cpcExact=1')).requests, 0);
  console.log('Passed scoped statistics choices, cancellation, examiner privacy and exact CPC filtering.');
}

async function checkRecall(pc, job, scope) {
  const path = '/jobs/' + job.jobId;
  const recall = '/admin' + path + '/recall';
  const claim = await pc(path + '/claim', 'POST', {});
  assert.deepEqual(Object.keys(claim).sort(), ['jobId', 'leaseId']);
  const { leaseId } = claim;
  const work = { leaseId, version: 0, revision: null, draft: sampleDraft() };
  await frontier(path + '/draft', 'PUT', work);
  const mine = await pc(path);
  assert.ok(mine.mine && !('expiresAt' in mine) && !('assignmentRevision' in mine));
  const status = await admin(path);
  const version = { assignmentRevision: status.assignmentRevision };
  assert.equal(typeof version.assignmentRevision, 'number');
  assert.equal(status.leaseId, undefined);
  assert.equal((await admin(scope + '&summary=1')).inProgress, 1);
  await pc(path + '/renew', 'POST', { leaseId }, 404);
  await other(path + '/claim', 'POST', {}, 409);
  await other(recall, 'POST', version, 403);
  await pc(recall, 'POST', version, 403);
  await admin(recall, 'POST', {}, 409);
  await admin(recall, 'POST', version);
  assert.equal((await pc(path)).state, 'queued');
  await pc(path + '/publication', 'GET', undefined, 403);
  const staleDelivery = { leaseId, payload: payload(job) };
  await pc(path + '/results', 'POST', staleDelivery, 409);
  const next = await other(path + '/claim', 'POST', {});
  assert.ok(next.leaseId && next.leaseId !== leaseId);
  assert.equal((await other(path + '/draft')).draft, null);
  await frontier(path + '/draft', 'PUT', work, 403);
  await other(path + '/draft', 'PUT', { ...work, leaseId: next.leaseId });
  await admin(recall, 'POST', version, 409);
  await pc(path + '/results', 'POST', staleDelivery, 409);
  await other(path + '/release', 'POST', { leaseId: next.leaseId });
  console.log('Passed persistent assignment, restricted recall and protection against stale changes.');
}
function sampleDraft() {
  return {
    citations: [{ rank: 1, kind: 'patent', documentNumber: 'KR1020200000012A', title: '예시 문헌',
      reportMd: '## 문헌 보고서\n\n  작성 중  \n', relatedClaims: [1] }],
    overall: '  ## 비공개 납품 초안\n\n', source: '{"documents": [',
    drafts: [
      ['KR1020200000012A', { item: { kind: 'patent', rank: 1, title: '문헌 수정', documentNumber: 'KR10' }, claims: '1, ' }],
      ['', { item: { kind: 'npl', rank: 2, title: '', authors: '가상 저자', url: 'https://' }, claims: '' }],
    ],
    rank: 1, importing: false, editing: 'new',
  };
}
async function checkDeliveryDraft(pc, job, leaseId) {
  const path = '/jobs/' + job.jobId;
  const url = path + '/draft';
  const draft = sampleDraft();
  const input = { leaseId, version: 0, revision: null, draft };
  assert.deepEqual(await frontier(url), { ...input, draft: null, updated: null });
  for (const api of [examiner, admin, other, pc]) {
    await api(url, 'GET', undefined, 403);
    await api(url, 'PUT', input, 403);
  }
  await frontier(url, 'PUT', { ...input, leaseId: randomUUID() }, 409);
  await frontier(url, 'PUT', { ...input, draft: { ...draft, rank: 2 } }, 400);
  await frontier(url, 'PUT', { ...input, draft: { ...draft, drafts: [['missing', {}]] } }, 400);
  const key = randomUUID();
  const saved = await frontier(url, 'PUT', input, success, key);
  assert.deepEqual(await frontier(url, 'PUT', input, success, key), saved);
  // Older delivery editors retry the same snapshot with a fresh key.
  assert.equal((await frontier(url, 'PUT', input)).revision, saved.revision);
  await frontier(url, 'PUT', { ...input, draft: { ...draft, overall: '다른 초안' } }, 409, key);
  const loaded = await frontier(url);
  assert.deepEqual(loaded.draft, draft);
  assert.equal(loaded.revision, saved.revision);
  assert.equal(loaded.updated, saved.updated);
  const mine = await frontier('/jobs?limit=80&q=' + encodeURIComponent(job.applicationNumber));
  assert.ok(mine.items.find(item => item.jobId === job.jobId).hasDeliveryDraft);
  assert.ok(!JSON.stringify(mine).includes('비공개 납품 초안'));
  for (const api of [admin, other, pc])
    assert.ok(!JSON.stringify(await api('/jobs')).includes('hasDeliveryDraft'));
  const request = await examiner('/requests/' + job.requestId);
  assert.ok(!request.jobs.some(item => item.resultId || item.hasDeliveryDraft || item.draftAt));
  assert.ok(!JSON.stringify(request).includes('비공개 납품 초안'));
  const concurrent = await Promise.all(['창 A', '창 B'].map(overall =>
    frontier(url, 'PUT', { ...input, revision: saved.revision, draft: { ...draft, overall } }, [...success, 409])));
  assert.equal(concurrent.filter(item => item.status === 409).length, 1);
  const latest = await frontier(url);
  assert.equal(latest.revision, concurrent.find(item => item.revision).revision);
  await frontier(url, 'PUT', input, 409, key);
  await frontier(path + '/results', 'POST', { leaseId, payload: payload(job), draftRevision: saved.revision }, 409);
  assert.deepEqual(await frontier(url), latest);
  const reset = await frontier(url, 'PUT', { ...input, revision: latest.revision, draft: null });
  assert.equal((await frontier(url)).draft, null);
  await frontier(url, 'PUT', input, 409);
  await frontier(url, 'PUT', { ...input, revision: reset.revision });
  console.log('Passed draft recovery, unfinished fields, restricted access, concurrent edits, stale submission and reset.');
}
function payload(job) {
  return { claimSetId: job.claimSetId, model: job.model, modelVersion: 'sample-v1', methodVersion: 'sample-a',
    searchedAt: new Date().toISOString(), overallReportMd: '# 샘플 종합 보고서', shortfallReason: '연습 문헌만 사용',
    citations: [{ rank: 1, kind: 'patent', documentNumber: 'KR1020200000012A', title: '예시 문헌',
      relatedClaims: [1], reportMd: '## 문헌별 검토\n샘플 내용' }] };
}

async function checkJobStates(request) {
  const path = '/jobs?' + new URLSearchParams({ q: request.applicationNumber });
  const { items } = await frontier(path + '&limit=80');
  assert.ok(items.some(job => job.state === 'delivered'));
  assert.deepEqual(defaultJobStates, ['queued', 'in_progress', 'failed']);
  const defaults = await frontier(path + '&state=' + defaultJobStates.join(',') + '&limit=80');
  assert.deepEqual(defaults.items, items.filter(job => job.state !== 'delivered' && job.state !== 'cancelled'));
  const outstanding = items.filter(job => job.state !== 'delivered');
  assert.ok(outstanding.some(job => job.state === 'failed'));
  assert.ok(outstanding.some(job => job.state === 'cancelled'));
  const filtered = path + '&state=queued,in_progress,failed,cancelled';
  assert.deepEqual((await frontier(filtered + '&limit=80')).items, outstanding);
  const first = await frontier(filtered + '&page=1&limit=1');
  assert.equal(first.pages, outstanding.length);
  assert.deepEqual(first.items, outstanding.slice(0, 1));
  const next = await frontier(filtered + '&limit=1&cursor=' + encodeURIComponent(first.nextCursor));
  assert.deepEqual(next.items, outstanding.slice(1, 2));
  const model = request.jobs[0].model;
  const selected = await frontier(path + '&model=' + encodeURIComponent(model) + '&state=delivered&state=cancelled,delivered');
  assert.deepEqual(selected.items, items.filter(job => job.model === model && ['delivered', 'cancelled'].includes(job.state)));
  await frontier(path + '&state=queued,unknown', 'GET', undefined, 400);
  console.log('Passed multiple job states, model and search filters, page counts and cursors.');
}

async function checkOptionalReports(pc) {
  const { jobs: [first, second] } = await examiner('/requests', 'POST', await lookup());
  assert.ok(first.maxCitations >= 2, 'Use the default sample policy for mixed citations');
  const job = '/jobs/' + first.jobId;
  const { leaseId } = await pc(job + '/claim', 'POST', {});
  const patent = { rank: 1, kind: 'patent', documentNumber: 'KR20100001234A' };
  const paper = {
    rank: 2, kind: 'npl', title: '조도 제어', authors: '가상 연구자', publication: '조명학회지',
    publicationPlace: '서울', publisher: '가상 학회', publicationDate: '2020-03',
    volume: '제10권', issue: '제2호', pages: 'pp 101-110', url: 'https://example.com/paper',
  };
  const list = { ...payload(first), citations: [patent, paper] };
  delete list.overallReportMd;
  for (const invalid of [
    { citations: [{ rank: 1, kind: 'patent', title: '번호 없음' }] },
    { citations: [{ rank: 1, kind: 'npl', authors: '제목 없음' }] },
    { citations: [{ ...patent, reportMd: 'x'.repeat(30001) }] },
    { overallReportMd: 'x'.repeat(120001) },
  ]) await pc(job + '/results', 'POST', { leaseId, payload: { ...list, ...invalid } }, 400);

  const delivered = await pc(job + '/results', 'POST', { leaseId, payload: list });
  const result = '/results/' + delivered.resultId;
  const download = result + '/download?';
  const initial = (await examiner(result)).payload;
  assert.equal(initial.overallReportMd, '');
  assert.deepEqual(initial.citations.map(c => c.reportMd), ['', '']);
  assert.equal(initial.citations[0].title, patent.documentNumber);
  for (const [key, value] of Object.entries(paper)) assert.equal(initial.citations[1][key], value, key);
  assert.equal(initial.citations[1].bibliography, '가상 연구자. 조도 제어. 조명학회지. 서울 : 가상 학회. 2020-03, 제10권, 제2호, pp 101-110');
  for (const query of ['part=overall', 'part=citation&rank=1', 'part=combined&format=md', 'part=combined&format=zip']) {
    await examiner(download + query, 'GET', undefined, 404);
  }

  // Removing empty reports from downloads must never renumber a later document.
  const report = '## 두 번째 문헌 분석\n\n가상 근거';
  const originalRatings = initial.citations.map(({ citationId, rank }) => ({ citationId, rank, score: null, cited: false }));
  const originalKey = randomUUID();
  const originalDraft = {
    revision: null, resultVersionId: delivered.resultVersionId, selectedCitationId: originalRatings[1].citationId, ratings: originalRatings,
  };
  const work = result + '/evaluation?draft=1';
  await examiner(work, 'PUT', originalDraft, success, originalKey);
  const beforeRetry = await examiner(work);
  // Without a client timestamp the server sets viewedAt once, including on a lost response.
  assert.equal((await examiner(work, 'PUT', originalDraft, success, originalKey)).revision, beforeRetry.revision);
  assert.deepEqual(await examiner(work), beforeRetry);
  assert.equal((await examiner('/requests/' + first.requestId)).evaluationState, 'reviewing');
  const mixed = { ...list, overallReportMd: null, citations: [{ ...patent, reportMd: '  ' }, { ...paper, reportMd: report }] };
  const edited = await pc(result, 'PUT', { version: delivered.version, payload: mixed });
  await examiner(work + '&version=1', 'PUT', originalDraft, 409, originalKey);
  assert.equal((await examiner('/requests/' + first.requestId)).evaluationState, 'pending');
  await examiner(download + 'part=overall', 'GET', undefined, 404);
  await examiner(download + 'part=citation&rank=1', 'GET', undefined, 404);
  assert.equal(await (await examiner(download + 'part=citation&rank=2')).text(), report);
  assert.equal(await (await examiner(download + 'part=combined')).text(), report);
  const zip = await JSZip.loadAsync(await (await examiner(download + 'part=combined&format=zip')).arrayBuffer());
  assert.deepEqual(Object.keys(zip.files), ['citation-2.md']);
  assert.equal(await zip.file('citation-2.md').async('text'), report);
  await examiner(download + 'part=citation&rank=2&version=1', 'GET', undefined, 404);

  // The active revision has no reports, but both documents still require independent ratings.
  const latest = await frontier(result, 'PUT', { version: edited.version, payload: {
    ...list, overallReportMd: '  ', citations: [{ ...patent, reportMd: null }, { ...paper, reportMd: '' }],
  } });
  await examiner(download + 'part=combined', 'GET', undefined, 404);
  assert.equal(await (await examiner(download + 'part=citation&rank=2&version=' + edited.version)).text(), report);
  const current = await examiner(result);
  assert.equal(current.resultVersionId, latest.resultVersionId);
  assert.equal(current.payload.overallReportMd, '');
  assert.deepEqual(current.payload.citations.map(c => c.reportMd), ['', '']);
  const ratings = current.payload.citations.map(({ citationId, rank }) => ({ citationId, rank, score: rank + 2, cited: rank === 2 }));
  await examiner(result + '/evaluation', 'PUT', { resultVersionId: latest.resultVersionId, ratings: ratings.slice(1) }, 400);
  const evaluation = result + '/evaluation';
  const results = '/requests/' + first.requestId + '/evaluation';
  const progressPath = results + '?progress=1';
  const requestMemo = results + '?memo=1';
  const preview = results + '?preview=1';
  const initialWork = await examiner(work);
  assert.deepEqual(initialWork, { evaluation: null, revision: null, draft: null, memos: {} });
  const overview = '/requests?overview=1&q=' + encodeURIComponent(first.applicationNumber);
  const waiting = await examiner(overview + '&status=waiting');
  assert.equal(waiting.items[0].requestId, first.requestId);
  assert.equal(waiting.counts.reviewing, 0);
  const partial = { resultVersionId: latest.resultVersionId, revision: null, comment: '초안',
    selectedCitationId: ratings[1].citationId, viewedAt: Date.now(),
    ratings: [{ ...ratings[0], score: null, cited: null, memo: '첫 문헌' }, { ...ratings[1], memo: '둘째 문헌' }] };
  await frontier(work, 'GET', undefined, 403);
  await admin(work, 'GET', undefined, 403);
  await other(work, 'PUT', partial, 403);
  await pc(work, 'GET', undefined, 403);
  await examiner(work, 'PUT', { ...partial, resultVersionId: edited.resultVersionId }, 409);
  await examiner(work, 'PUT', { ...partial, selectedCitationId: 'not-in-delivery' }, 400);
  await examiner(work, 'PUT', { ...partial, ratings: [...partial.ratings].reverse() }, 400);
  await examiner(work, 'PUT', { ...partial, ratings: [{...ratings[0], memo: 'a'.repeat(2001)},ratings[1]] }, 400);
  await examiner(evaluation, 'PUT', partial, 400);
  const partialKey = randomUUID();
  const savedPartial = await examiner(work, 'PUT', partial, success, partialKey);
  const { revision } = savedPartial;
  assert.deepEqual(await examiner(work, 'PUT', partial, success, partialKey), savedPartial);
  await examiner(work, 'PUT', { ...partial, comment: '다른 의견' }, 409, partialKey);
  const stored = await examiner(work);
  assert.equal(stored.revision, revision);
  assert.equal(stored.evaluation, null);
  assert.equal(stored.draft.ratings[0].score, null);
  assert.equal(stored.draft.ratings[0].cited, null);
  assert.equal(stored.draft.comment, partial.comment);
  assert.equal(stored.draft.selectedCitationId, ratings[1].citationId);
  assert.deepEqual(stored.memos, { [ratings[0].citationId]: '첫 문헌', [ratings[1].citationId]: '둘째 문헌' });
  assert.equal((await examiner(work + '&version=1')).draft.selectedCitationId, originalRatings[1].citationId);
  assert.deepEqual(await examiner(work + '&version=2'), initialWork);
  assert.deepEqual(await frontier(evaluation), { evaluation: null });
  const progress = await examiner(overview + '&status=reviewing&page=1');
  assert.equal(progress.counts.waiting, 0);
  assert.equal(progress.counts.reviewing, 1);
  assert.equal(progress.pages, 1);
  assert.equal(progress.items[0].evaluationState, 'reviewing');
  assert.equal(progress.items[0].jobs[0].draftAt, partial.viewedAt);
  assert.equal(progress.items[0].evaluation, undefined);
  await examiner(results, 'GET', undefined, 409);
  await examiner(requestMemo, 'GET', undefined, 409);
  await examiner(progressPath, 'GET', undefined, 409);
  await examiner(requestMemo, 'PUT', { memo: '납품 전', revision: null }, 409);
  await examiner(preview, 'GET', undefined, 409);
  await examiner(results, 'POST', { versions: [] }, 409);
  assert.equal((await examiner(overview + '&status=waiting')).items.length, 0);
  assert.equal((await examiner('/requests/' + first.requestId)).evaluationState, 'reviewing');
  await examiner(work, 'PUT', partial, 409);
  await examiner(evaluation, 'PUT', { resultVersionId: latest.resultVersionId, ratings }, 409);
  const complete = { ...partial, revision, ratings: [ratings[0], partial.ratings[1]] };
  const submitted = await examiner(evaluation, 'PUT', complete);
  await examiner(work, 'PUT', partial, 409, partialKey);
  const final = await examiner(work);
  assert.equal(final.draft, null);
  assert.equal(final.revision, submitted.revision);
  assert.deepEqual(final.memos, { [ratings[1].citationId]: '둘째 문헌' });
  assert.deepEqual(final.evaluation.ratings, ratings);
  assert.deepEqual(await frontier(evaluation), { evaluation: final.evaluation });
  await examiner(work, 'PUT', complete, 409);
  const notes = await examiner(work, 'PUT', { ...complete, revision: submitted.revision, ratings });
  assert.equal(notes.hasDraft, false);
  assert.deepEqual(await examiner(work), { evaluation: final.evaluation, draft: null, revision: notes.revision, memos: {} });
  const edit = await examiner(work, 'PUT', { ...complete, revision: notes.revision, comment: '수정 중' });
  assert.equal(edit.hasDraft, true);
  assert.deepEqual((await examiner(evaluation)).evaluation, final.evaluation);
  await examiner(evaluation, 'PUT', { ...complete, revision: edit.revision, comment: '수정 완료' });
  assert.equal((await examiner(evaluation)).evaluation.comment, '수정 완료');
  assert.equal((await examiner(overview)).counts.reviewing, 0);
  console.log('Passed private per-citation memos, versioned drafts, stale writes and explicit finalization.');

  const secondPath = '/jobs/' + second.jobId;
  const assignment = await pc(secondPath + '/claim', 'POST', {});
  const overall = { ...payload(second), citations: [
    { rank: 1, kind: 'npl', title: '제목만 있는 문헌' },
    { rank: 2, kind: 'npl', title: '온라인 자료', acquiredDate: '2020-03-12', dateNote: '발행일 불명' },
  ] };
  const summary = await pc(secondPath + '/results', 'POST', { leaseId: assignment.leaseId, payload: overall });
  const summaryPath = '/results/' + summary.resultId;
  const online = (await examiner(summaryPath)).payload.citations[1];
  assert.equal(online.bibliography, '온라인 자료. 입수일 2020-03-12 (발행일 불명)');
  assert.equal(online.acquiredDate, '2020-03-12');
  assert.equal(online.dateNote, '발행일 불명');
  assert.equal(await (await examiner(summaryPath + '/download?part=combined')).text(), overall.overallReportMd);
  const remaining = await examiner(overview + '&status=reviewing');
  assert.equal(remaining.items[0].evaluationState, 'reviewing');
  assert.equal(remaining.items[0].jobs[0].evaluated, true);
  assert.equal(remaining.items[0].jobs[1].evaluated, false);
  await examiner(results, 'PUT', { memo: '완료 전', revision: null }, 409);
  await examiner(results, 'GET', undefined, 409);
  const lastRatings = (await examiner(summaryPath)).payload.citations.map(({ citationId, rank }) =>
    ({ citationId, rank, score: 4, cited: true }));
  const lastWork = summaryPath + '/evaluation?draft=1';
  const lastForm = { resultVersionId: summary.resultVersionId, ratings: lastRatings };
  const incomplete = await examiner(lastWork, 'PUT', { ...lastForm, revision: null,
    ratings: [lastRatings[0], { ...lastRatings[1], score: null }] });
  assert.deepEqual(await examiner(requestMemo), { memo: '', revision: null, scoredDrafts: [] });
  await examiner(preview, 'GET', undefined, 409);
  await examiner(results, 'POST', { versions: [] }, 409);
  const undecided = await examiner(lastWork, 'PUT', { ...lastForm, revision: incomplete.revision,
    ratings: [lastRatings[0], { ...lastRatings[1], cited: null }] });
  assert.equal((await examiner(lastWork)).draft.ratings[1].cited, null);
  assert.deepEqual(await examiner(progressPath), { completedJobIds: [first.jobId] });
  assert.deepEqual((await examiner(requestMemo)).scoredDrafts, []);
  await examiner(preview, 'GET', undefined, 409);
  await examiner(results, 'POST', { versions: [] }, 409);
  const scored = await examiner(lastWork, 'PUT', { ...lastForm, revision: undecided.revision });
  assert.deepEqual((await examiner(requestMemo)).scoredDrafts, [second.jobId]);
  const draftMemo = '평가 제출 전 작성한 전체 피드백';
  const memoKey = randomUUID();
  const noteInput = { memo: draftMemo, revision: null };
  const firstNote = await examiner(requestMemo, 'PUT', noteInput, success, memoKey);
  assert.deepEqual(await examiner(requestMemo, 'PUT', noteInput, success, memoKey), firstNote);
  await examiner(requestMemo, 'PUT', { ...noteInput, memo: '다른 의견' }, 409, memoKey);
  await examiner(requestMemo, 'PUT', noteInput, 409);
  assert.deepEqual(await examiner(progressPath), { completedJobIds: [first.jobId, second.jobId] });
  assert.deepEqual(await examiner(requestMemo), { ...firstNote, memo: draftMemo, scoredDrafts: [second.jobId] });
  for (const account of [frontier, other, admin]) {
    await account(progressPath, 'GET', undefined, 404);
    await account(requestMemo, 'GET', undefined, 404);
    await account(requestMemo, 'PUT', { memo: '다른 사용자', revision: null }, 404);
  }
  await pc(requestMemo, 'GET', undefined, 403);
  await examiner(results, 'GET', undefined, 409);
  assert.equal((await examiner(overview)).items[0].evaluationState, 'reviewing');
  assert.equal((await examiner(lastWork)).evaluation, null);
  const pending = await examiner(preview);
  assert.equal(pending.memo, draftMemo);
  assert.deepEqual(pending.models.map(model => model.submitted), [true, false]);
  assert.deepEqual(pending.models[1].documents.map(d => [d.score, d.cited]), [[4,true],[4,true]]);
  assert.ok(!JSON.stringify(pending).includes('둘째 문헌'));
  const snapshot = data => ({ versions: data.models.map(({ resultVersionId, revision }) => ({ resultVersionId, revision })) });
  const submission = snapshot(pending);
  for (const account of [frontier, other, admin]) {
    await account(preview, 'GET', undefined, 404);
    await account(results, 'POST', submission, 404);
  }
  await pc(results, 'POST', submission, 403);
  await examiner(results, 'POST', { versions: submission.versions.slice(1) }, 400);
  const previousRevision = (await examiner(work)).revision;
  const lastKey = randomUUID();
  const lastDraft = { ...lastForm, revision: scored.revision, comment: '두 번째 모델 의견' };
  await examiner(lastWork, 'PUT', lastDraft, success, lastKey);
  await examiner(results, 'POST', submission, 409);
  assert.equal((await examiner(lastWork)).evaluation, null);
  const latestSubmission = snapshot(await examiner(preview));
  const submitKey = randomUUID();
  const receipt = await examiner(results, 'POST', latestSubmission, success, submitKey);
  assert.deepEqual(await examiner(results, 'POST', latestSubmission, success, submitKey), receipt);
  await examiner(lastWork, 'PUT', lastDraft, 409, lastKey);
  assert.equal((await examiner(work)).revision, previousRevision);
  assert.equal((await examiner(lastWork)).draft, null);
  assert.equal((await examiner(lastWork)).evaluation.comment, '두 번째 모델 의견');
  const finished = await examiner(overview + '&status=evaluated');
  assert.equal(finished.counts.reviewing, 0);
  assert.equal(finished.counts.evaluated, 1);
  assert.equal(finished.items[0].evaluationState, 'complete');
  const review = await examiner(results);
  assert.equal(review.memo, draftMemo);
  assert.equal(review.revision, firstNote.revision);
  assert.deepEqual(review.models.map(m => m.jobId), [first.jobId, second.jobId]);
  assert.deepEqual(review.models.map(m => m.model), [first.model, second.model]);
  assert.deepEqual(review.models.flatMap(m => m.documents.map(d => d.citationId)),
    [...ratings, ...lastRatings].map(r => r.citationId));
  assert.deepEqual(review.models[0].documents.map(d => [d.kind, d.score, d.cited]), [['patent', 3, false], ['npl', 4, true]]);
  assert.equal(review.models[0].documents[0].documentNumber, patent.documentNumber);
  assert.equal(review.models[1].documents[0].title, '제목만 있는 문헌');
  assert.ok(!JSON.stringify(review).includes('둘째 문헌'));
  for (const account of [frontier, other, admin]) {
    await account(results, 'GET', undefined, 404);
    await account(results, 'PUT', { memo: '다른 사용자', revision: null }, 404);
  }
  await pc(results, 'GET', undefined, 403);
  await examiner(results, 'PUT', { memo: '가'.repeat(4001), revision: null }, 400);
  const memo = '두 모델의 선행기술 비교\n추가 검토 필요';
  const savedNote = await examiner(results, 'PUT', { memo, revision: firstNote.revision });
  await examiner(requestMemo, 'PUT', noteInput, 409, memoKey);
  await examiner(requestMemo, 'PUT', { memo: '이전 창', revision: firstNote.revision }, 409);
  assert.equal((await examiner(requestMemo)).memo, memo);
  await examiner(results, 'PUT', { memo: '이전 창', revision: null }, 409);
  assert.deepEqual(await examiner(results), { ...review, memo, revision: savedNote.revision });
  assert.equal((await examiner(evaluation)).evaluation.comment, '수정 완료');
  assert.equal((await examiner(work)).memos[ratings[1].citationId], '둘째 문헌');
  assert.deepEqual((await examiner(overview)).items[0].evaluation, finished.items[0].evaluation);
  const updatedNote = await examiner(results, 'PUT', { memo: '나'.repeat(4000), revision: savedNote.revision });
  await examiner(results, 'PUT', { memo: '', revision: updatedNote.revision });
  assert.equal((await examiner(results)).memo, '');
  // Review edits on both models together, without publishing either until the request is confirmed.
  const changeBoth = { ...complete, revision: previousRevision, ratings: [{ ...ratings[0], score: 1 }, partial.ratings[1]] };
  const pendingFirst = await examiner(work, 'PUT', changeBoth);
  const editLast = { ...lastForm, revision: (await examiner(lastWork)).revision,
    ratings: [{ ...lastRatings[0], score: 2, cited: null }, lastRatings[1]] };
  const cleared = await examiner(lastWork, 'PUT', editLast);
  assert.deepEqual(await examiner(progressPath), { completedJobIds: [first.jobId] });
  await examiner(preview, 'GET', undefined, 409);
  await examiner(results, 'POST', { versions: [
    { resultVersionId: changeBoth.resultVersionId, revision: pendingFirst.revision },
    { resultVersionId: editLast.resultVersionId, revision: cleared.revision },
  ] }, 409);
  assert.equal((await examiner(results)).models[1].documents[0].cited, true);
  editLast.ratings[0].cited = false;
  const pendingLast = await examiner(lastWork, 'PUT', { ...editLast, revision: cleared.revision });
  assert.deepEqual(await examiner(progressPath), { completedJobIds: [first.jobId, second.jobId] });
  const editing = await examiner(preview);
  assert.deepEqual(editing.models.map(model => model.documents[0].score), [1,2]);
  assert.equal(editing.models[1].documents[0].cited, false);
  assert.deepEqual((await examiner(results)).models.map(model => model.documents[0].score), [3,4]);
  await examiner(lastWork, 'PUT', { ...editLast, revision: pendingLast.revision, comment: '동시 수정' });
  await examiner(results, 'POST', snapshot(editing), 409);
  assert.equal((await examiner(work)).evaluation.ratings[0].score, 3);
  await examiner(results, 'POST', snapshot(await examiner(preview)));
  assert.deepEqual((await examiner(results)).models.map(model => model.documents[0].score), [1,2]);
  assert.equal((await examiner(results)).models[1].documents[0].cited, false);
  console.log('Passed undecided versus uncited progress, preview and resubmission checks.');
  assert.equal((await examiner(work)).memos[ratings[1].citationId], '둘째 문헌');
  console.log('Passed request-wide preview, stale version protection, one-step submission and editing both models.');
  console.log('Passed completed model results, current citation order, overall memo access, isolation, limits and concurrent saves.');
  console.log('Passed review status counts, saved citation identity, partial model submission and completion.');
  console.log('Passed list-only delivery and ratings, structured references, sparse reports, versioned downloads and summary-only delivery.');
}

try {
  await examiner('/requests', 'GET', undefined, 401);
  await admin('/auth/login', 'POST', { sampleRole: 'admin' });
  await checkRegistration();
  const policy = await admin(policyPath);
  assert.ok(!('leaseMinutes' in policy));
  assert.equal(policy.bureauLimit, null);
  assert.equal(policy.requestsPaused, false);
  if (policy.version === 0) assert.equal(policy.limit, 4);
  const before = await admin('/stats/monthly');
  const month = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 7);
  const monthBefore = await admin('/stats/monthly?summary=1&month=' + month);
  await intakeRow(policy, monthBefore.requests);
  await admin(policyPath, 'PUT', { version: policy.version }, 400);
  await admin(policyPath, 'PUT', { requestsPaused: true }, 400);
  const saved = await admin(policyPath, 'PUT', policy);
  assert.deepEqual(saved, { ...policy, version: policy.version + 1 });
  await admin(policyPath, 'PUT', policy, 409);
  assert.ok(policy.models.length >= 2 && policy.limit >= 2 && policy.limit <= 10, 'Use an isolated D1 with the default sample policy');
  const examinerId = await createUser(examiner);
  const { loginId: examinerLogin, sessionScope: examinerScope } = await examiner('/me');
  const staffId = await createUser(frontier);
  const otherId = await createUser(other, undefined, '예시심사과');
  const { loginId: otherLogin, sessionScope: otherScope } = await other('/me');
  assert.notEqual(otherId, examinerId);
  const stale = other.withScope(otherScope);
  const wrongAccount = examiner.withScope(otherScope);
  assert.equal((await wrongAccount('/requests', 'GET', undefined, 403)).code, 'SESSION_CHANGED');
  assert.equal((await wrongAccount('/auth/logout', 'POST', {}, 403)).code, 'SESSION_CHANGED');
  const renewed = await admin.withScope(otherScope)('/auth/login', 'POST', { sampleRole: 'admin' });
  assert.deepEqual(await admin('/me'), renewed);
  await admin('/admin/users/' + otherId + '/frontier', 'PUT', { bureaus: [bureau] });
  assert.equal((await stale('/me', 'GET', undefined, 403)).code, 'SESSION_CHANGED');
  assert.equal((await stale('/me/api-keys', 'POST', {}, 403)).code, 'SESSION_CHANGED');
  const promoted = await other('/me');
  assert.equal(promoted.role, 'frontier');
  assert.notEqual(promoted.sessionScope, otherScope);
  assert.deepEqual(await other.withScope(promoted.sessionScope)('/me'), promoted);
  assert.equal((await examiner('/me')).role, 'examiner');
  assert.equal((await examiner.withScope(examinerScope)('/jobs', 'GET', undefined, 403)).code, 'FORBIDDEN');
  await examiner('/admin/users', 'GET', undefined, 403);
  await examiner('/me/api-keys', 'POST', { label: 'role check', admin: true }, 403);
  const grant = '/admin/users/' + staffId + '/frontier';
  await admin(grant, 'PUT', { bureaus: [bureau] });
  const issued = await frontier('/me/api-keys', 'POST');
  assert.ok(issued.key);
  assert.match(issued.label, /^자동화 키 [0-9A-F]{8}$/);
  const pc = client(issued.key);
  assert.ok(!JSON.stringify(await frontier('/me/api-keys')).includes(issued.key), 'API key leaked on listing');
  await pc('/admin/users', 'GET', undefined, 403);
  await pc('/stats/monthly', 'GET', undefined, 403);
  await pc('/jobs');
  await pc.withScope(otherScope)('/jobs');
  console.log('Passed session roles, single-use key display and API access controls.');
  await checkNotices(pc);
  assert.deepEqual(await admin(policyPath), saved);

  await examiner('/applications/lookup', 'POST', { applicationNumber: 'malformed' }, 400);
  await examiner('/applications/lookup', 'POST', { applicationNumber: '10-1020-2000938' }, 400);
  const example = '10-2020-0093844';
  for (const applicationNumber of [example, '1020200093844', '2020-0093844', '2020-93844']) {
    const result = await examiner('/applications/lookup', 'POST', { applicationNumber });
    assert.equal(result.applicationNumber, example);
  }
  const inputs = await lookup(examiner, example);
  await other('/requests', 'POST', inputs, [403, 410]);
  await examiner('/requests', 'POST', { ...inputs, claimSetId: 'missing' }, 400);
  await examiner('/requests', 'POST', { ...inputs, targetClaimNumbers: [2] }, 400);
  const requestToken = randomUUID();
  const request = await examiner('/requests', 'POST', inputs, success, requestToken);
  assert.equal(request.applicationNumber, example);
  assert.equal((await examiner('/requests', 'POST', inputs, success, requestToken)).requestId, request.requestId);
  assert.equal((await examiner('/requests', 'POST', inputs, 409)).code, 'DUPLICATE_REQUEST');
  assert.deepEqual(request.jobs.map(job => job.model).sort(), [...policy.models].sort());
  await checkModelPolicy(saved, request, pc);
  // The dropdown covers the entire bureau even on a filtered page. Keep the default API response unchanged.
  const firstModel = policy.models[0];
  const jobsPage = await pc('/jobs?includeModels=1&limit=1&model=' + encodeURIComponent(firstModel));
  assert.equal(jobsPage.items.length, 1);
  assert.equal(jobsPage.items[0].model, firstModel);
  for (const model of policy.models) assert.ok(jobsPage.models.includes(model));
  assert.equal(new Set(jobsPage.models).size, jobsPage.models.length);
  assert.equal((await pc('/jobs')).models, undefined);
  const searchJob = jobsPage.items[0];
  const searchJobs = q => pc('/jobs?' + new URLSearchParams({ q, model: firstModel, state: searchJob.state }));
  for (const q of [searchJob.applicationNumber, searchJob.applicationNumber.replace(/-/g,''), searchJob.title.slice(0,12)]) {
    const matches = await searchJobs(q);
    assert.ok(matches.items.some(item => item.jobId === searchJob.jobId));
    assert.ok(matches.items.every(item => item.model === firstModel && item.state === searchJob.state));
  }
  assert.deepEqual((await searchJobs('검색결과없음-' + randomUUID())).items, []);
  await pc('/jobs?q=' + 'a'.repeat(121), 'GET', undefined, 400);
  console.log('Passed search by job application number and title with model and state filters.');
  await examiner('/jobs?includeModels=1', 'GET', undefined, 403);
  const requestPath = '/requests/' + request.requestId;
  await other(requestPath, 'GET', undefined, 404);
  // Different divisions can request the same application independently, with distinct quotas and histories.
  assert.equal((await other('/requests')).used, 0);
  const parallel = await other('/requests', 'POST', await lookup(other, request.applicationNumber));
  assert.notEqual(parallel.requestId, request.requestId);
  assert.equal(parallel.division, '예시심사과');
  assert.equal((await examiner('/requests')).used, 1);
  await examiner('/requests/' + parallel.requestId, 'GET', undefined, 404);
  for (const [name, org] of [[examinerLogin, division], [otherLogin, parallel.division]]) {
    const filtered = await admin('/stats/monthly?examiner=' + encodeURIComponent(name));
    assert.equal(filtered.participants, 1);
    assert.equal(filtered.applications, 1);
    assert.equal(filtered.bureauPerformance[0].applications, 1);
    assert.deepEqual(filtered.divisionPerformance.map(d => d.applications), [1]);
    assert.deepEqual(filtered.accounts.map(row => row.division), [org]);
  }
  const candidates = await admin('/stats/monthly?detail=filters&division=' + encodeURIComponent(parallel.division));
  assert.ok(candidates.divisions.includes(division) && candidates.divisions.includes(parallel.division));
  assert.ok(candidates.examiners.includes(otherLogin));
  assert.ok(!candidates.examiners.includes(examinerLogin));
  await other('/requests/' + parallel.requestId + '/cancel', 'POST', {});
  assert.equal((await other('/requests')).used, 0);
  console.log('Passed portal-wide identity, permissions, request ownership and examiner statistics.');
  await checkStatisticsFilters(request, examinerLogin, parallel.division, otherLogin);
  const versions = await examiner('/applications/lookup', 'POST', { applicationNumber: example });
  const [amendment, publication] = versions.claimSets;
  assert.equal(amendment.claimSetId, request.claimSetId);
  assert.equal(request.versionLabel, amendment.versionLabel);
  assert.equal(publication.source, 'publication');
  assert.notEqual(publication.claimSetId, amendment.claimSetId);
  assert.notEqual(publication.claims[0].text, amendment.claims[0].text);
  assert.deepEqual(amendment.claims.map(c => c.number), [1]);
  assert.deepEqual(publication.claims.map(c => c.number), [1, 2]);
  await examiner('/requests', 'POST', { ...inputs, lookupId: versions.lookupId }, 409);
  const publicationInput = { lookupId: versions.lookupId, claimSetId: publication.claimSetId };
  await examiner('/requests', 'POST', { ...publicationInput, targetClaimNumbers: [2] }, 400);
  const cancelled = await examiner('/requests', 'POST', publicationInput);
  assert.equal(cancelled.applicationNumber, request.applicationNumber);
  const versionsProgress = await admin('/stats/monthly?examiner=' + encodeURIComponent(examinerLogin));
  assert.equal(versionsProgress.requests,2);
  assert.equal(versionsProgress.applications,1);
  assert.ok(versionsProgress.models.every(m=>m.applications===1));
  assert.equal(cancelled.versionLabel, publication.versionLabel);
  const priorClaims = await admin('/jobs/' + cancelled.jobs[0].jobId + '/claims');
  assert.equal(priorClaims.claimSetId, publication.claimSetId);
  assert.deepEqual(priorClaims.claims, publication.claims);
  assert(!('targetClaimNumbers' in priorClaims || 'targetClaimNumbers' in cancelled));
  await examiner('/requests', 'POST', publicationInput, 409);
  await examiner('/requests/' + cancelled.requestId + '/cancel', 'POST', {});
  await pc('/jobs/' + cancelled.jobs[0].jobId + '/claim', 'POST', {}, 409);
  assert.equal((await examiner('/requests')).used, 1);
  console.log('Passed immutable lookup binding, duplicate requests, cancellation and quota restoration.');
  await checkLastSlot(policy.limit);
  await checkIntake(request, inputs, requestToken, monthBefore.requests + 1);

  const [a, b] = request.jobs;
  const job = '/jobs/' + a.jobId, second = '/jobs/' + b.jobId;
  await examiner(job + '/claim', 'POST', { admin: true }, 403);
  await pc(job + '/claim', 'POST', {}, 400, null);
  await pc(job + '/publication', 'GET', undefined, 403);
  const [one, two] = await Promise.all([pc, other].map(api => api(job + '/claim', 'POST', {}, [...success, 409])));
  assert.equal([one, two].filter(value => value.leaseId).length, 1);
  assert.equal([one, two].filter(value => value.status === 409).length, 1);
  const winner = one.leaseId ? pc : other, loser = one.leaseId ? other : pc;
  const oldLease = { leaseId: one.leaseId || two.leaseId };
  assert.equal((await loser(job)).leaseId, undefined);
  await loser(job + '/claims', 'GET', undefined, 403);
  await winner(job + '/renew', 'POST', oldLease, 404);
  assert.equal((await examiner(requestPath)).canCancel, false);
  await winner(job + '/release', 'POST', oldLease);
  assert.equal((await examiner(requestPath)).canCancel, true);
  const claimKey = randomUUID();
  const { leaseId } = await pc(job + '/claim', 'POST', {}, success, claimKey);
  assert.ok((await pc(job + '/claim', 'POST', {}, success, claimKey)).leaseId === leaseId);
  await winner(job + '/results', 'POST', { ...oldLease, payload: payload(a) }, 409);
  const claims = await pc(job + '/claims');
  assert.equal(claims.claimSetId, inputs.claimSetId);
  assert.equal(claims.source, amendment.source);
  assert.equal(claims.sourceDocumentId, amendment.sourceDocumentId);
  assert.equal(claims.sourceDate, amendment.sourceDate);
  assert.equal(claims.versionLabel, amendment.versionLabel);
  assert.deepEqual(claims.claims, amendment.claims);
  assert(!('targetClaimNumbers' in claims || 'targetClaimNumbers' in a));
  const pdf = await pc(job + '/publication');
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await pdf.arrayBuffer()).toString('ascii', 0, 5), '%PDF-');
  await examiner(requestPath + '/cancel', 'POST', {}, 409);
  console.log('Passed competing claims, release, stale delivery denial and approved file access.');

  await checkDeliveryDraft(pc, a, leaseId);
  const delivery = { leaseId, payload: payload(a) };
  await pc(job + '/results', 'POST', delivery, 400, null);
  await pc(job + '/results', 'POST', { leaseId, payload: { ...delivery.payload, model: b.model } }, 400);
  await pc(job + '/results', 'POST', { leaseId, payload: { ...delivery.payload, claimSetId: publication.claimSetId } }, 400);
  const deletedClaim = { ...delivery.payload.citations[0], relatedClaims: [2] };
  await pc(job + '/results', 'POST', { leaseId, payload: { ...delivery.payload, citations: [deletedClaim] } }, 400);
  const bad = { ...delivery.payload, citations: [delivery.payload.citations[0], { ...delivery.payload.citations[0], rank: 2 }] };
  await pc(job + '/results', 'POST', { leaseId, payload: bad }, 400);
  const replay = randomUUID();
  const original = await pc(job + '/results', 'POST', delivery, success, replay);
  assert.deepEqual(await pc(job + '/results', 'POST', delivery, success, replay), original);
  await pc(job + '/results', 'POST', { ...delivery, leaseId: 'other' }, 409, replay);
  assert.equal((await examiner(requestPath)).state, 'partial');
  const result = '/results/' + original.resultId;
  const changed = { version: original.version, payload: { ...delivery.payload, overallReportMd: '# 수정된 보고서' } };
  const correction = { leaseId: null, version: original.version, draft: sampleDraft(), revision: null };
  assert.equal((await frontier(job + '/draft')).revision, null);
  await frontier(job + '/draft', 'PUT', { ...correction, leaseId, version: 0 }, 409);
  const edited = await frontier(job + '/draft', 'PUT', correction);
  assert.equal((await examiner(result)).payload.overallReportMd, delivery.payload.overallReportMd);
  await frontier(result, 'PUT', { ...changed, draftRevision: null }, 409);
  const revision = await frontier(result, 'PUT', { ...changed, draftRevision: edited.revision });
  assert.equal((await frontier(job + '/draft')).draft, null);
  await frontier(job + '/draft', 'PUT', correction, 409);
  assert.equal(revision.version, 2);
  assert.equal((await examiner(result + '?version=1')).payload.overallReportMd, delivery.payload.overallReportMd);
  const current = await examiner(result);
  assert.equal(current.resultVersionId, revision.resultVersionId);
  const file = await examiner(result + '/download?format=md&part=overall');
  assert.match(file.headers.get('content-type'), /^text\/markdown/);
  assert.equal(await file.text(), changed.payload.overallReportMd);
  const bundle = await examiner(result + '/download?format=zip&part=combined');
  const zip = await JSZip.loadAsync(await bundle.arrayBuffer());
  assert.equal(await zip.file('citation-1.md').async('text'), delivery.payload.citations[0].reportMd);
  const rating = { resultVersionId: current.resultVersionId, comment: '연습', ratings: [
    { citationId: current.payload.citations[0].citationId, rank: 1, score: 4, cited: null },
  ] };
  const evaluate = result + '/evaluation';
  assert.equal((await frontier(evaluate)).evaluation, null);
  await pc(evaluate, 'GET', undefined, 403);
  await other(evaluate, 'PUT', rating, 403);
  await examiner(evaluate, 'PUT', { ...rating, resultVersionId: original.resultVersionId }, 409);
  await frontier(job + '/draft', 'PUT', { ...correction, version: revision.version });
  await examiner(evaluate, 'PUT', rating);
  await frontier(job + '/draft', 'GET', undefined, 409);
  await frontier(job + '/draft', 'PUT', { ...correction, version: revision.version }, 409);
  assert.equal((await examiner(evaluate)).evaluation.ratings[0].cited, null);
  const scope = '/stats/monthly?examiner=' + encodeURIComponent(examinerLogin);
  const partial = await admin(scope);
  assert.equal(partial.partial, 1);
  const applications = s => [s.applications, s.deliveredApplications, s.evaluatedApplications];
  for (const group of [partial,partial.bureauPerformance[0],partial.divisionPerformance[0],...partial.models,
    await admin(scope + '&model=' + encodeURIComponent(a.model))]) {
    assert.deepEqual(applications(group),[1,0,0], 'One AI is still missing');
  }
  assert.equal(partial.evaluating, 1);
  assert.equal(partial.documents, 1, 'Only latest delivery counts');
  assert.equal(partial.models.find(row => row.model === a.model).confirmed, 0);
  rating.ratings[0].cited = true;
  await examiner(evaluate, 'PUT', rating);
  assert.equal((await examiner(evaluate)).evaluation.ratings[0].cited, true);
  assert.deepEqual(await frontier(evaluate + '?version=2'), await examiner(evaluate));
  await frontier(evaluate, 'PUT', rating, 403);
  const filters = '?' + new URLSearchParams({ examiner: examinerLogin, division, q: example });
  const records = await frontier('/admin/cases' + filters);
  assert.ok(records.items.some(item => item.requestId === request.requestId));
  const documents = await frontier('/admin/literature' + filters);
  assert.equal(documents.total, 1);
  assert.equal(documents.items[0].score, 4);
  assert.equal(documents.items[0].jobId, a.jobId);
  for (const path of ['/admin/cases', '/admin/literature']) {
    assert.deepEqual(await frontier(path + filters), await admin(path + filters));
    assert.ok((await frontier(path + '?detail=filters')).examiners.includes(examinerLogin));
    await frontier(path + '?all=1', 'GET', undefined, 403);
    await frontier(path + '?includeDemo=1', 'GET', undefined, 403);
  }
  console.log('Passed scoped case, literature, examiner filters and read-only evaluations.');
  await frontier(result, 'PUT', { ...changed, version: 2 }, 409);
  assert.equal((await examiner(requestPath)).evaluationState, 'partial');
  console.log('Passed idempotent delivery, correction history, Markdown/ZIP, rating identity and post-evaluation lock.');

  await checkRecall(pc, b, scope);
  const assignment = await other(second + '/claim', 'POST', {});
  assert.equal((await other(second + '/draft')).revision, null);
  await other(second + '/draft', 'PUT', { leaseId: assignment.leaseId, version: 0, revision: null, draft: sampleDraft() });
  await other(second + '/failure', 'POST', { leaseId: assignment.leaseId, reason: '테스트 재배정' });
  await checkJobStates(request);
  await other('/admin' + second + '/retry', 'POST', {}, 403);
  await admin('/admin' + second + '/retry', 'POST', {});
  const retry = await frontier(second + '/claim', 'POST', {});
  assert.equal((await frontier(second + '/draft')).revision, null);
  const noMatch = await frontier(second + '/results', 'POST', { leaseId: retry.leaseId, payload: {
    ...payload(b), citations: [], shortfallReason: '검색 범위 내 관련 문헌 없음',
  } });
  assert.deepEqual(applications(await admin(scope)),[1,Number(policy.models.length===2),0]);
  await examiner('/results/' + noMatch.resultId + '/evaluation', 'PUT', {
    resultVersionId: noMatch.resultVersionId, ratings: [], comment: '검색 결과 없음 확인',
  });
  if (policy.models.length === 2) {
    const final = await examiner(requestPath);
    assert.equal(final.state, 'complete');
    assert.equal(final.evaluationState, 'complete');
    const results = await examiner(requestPath + '/evaluation');
    assert.deepEqual(results.models.find(m => m.jobId === b.jobId).documents, []);
  }
  await examiner('/stats/monthly', 'GET', undefined, 403);
  await frontier('/stats/monthly?all=1', 'GET', undefined, 403);
  await frontier(scope, 'GET', undefined, 403);
  await frontier('/stats/monthly?detail=applications', 'GET', undefined, 403);
  const aggregate = await frontier('/stats/monthly');
  assert.ok(!('accounts' in aggregate) && !('divisions' in aggregate));
  const mine = await admin(scope);
  const completed = Number(policy.models.length === 2);
  for (const group of [mine,mine.bureauPerformance[0],mine.divisionPerformance[0],...mine.models]) {
    assert.deepEqual(applications(group),[1,completed,completed]);
  }
  // A second active claim version keeps the same number open until all its work is done.
  const again = await examiner('/applications/lookup','POST',{applicationNumber:example});
  const reopened = await examiner('/requests','POST',{lookupId:again.lookupId,claimSetId:publication.claimSetId});
  assert.deepEqual(applications(await admin(scope)),[1,0,0]);
  await examiner('/requests/' + reopened.requestId + '/cancel','POST',{});
  assert.deepEqual(applications(await admin(scope)),[1,completed,completed]);
  assert.equal(mine.accounts.length, 1);
  assert.equal(mine.accounts[0].examiner, examinerLogin);
  assert.equal(mine.divisions.length, 1);
  assert.equal(mine.divisions[0].division, division);
  for (const group of [mine, mine.accounts[0], mine.divisions[0], await admin(scope + '&summary=1')]) {
    assert.equal(group.documents, 1);
    assert.equal(group.requests, 1, 'Cancelled requests excluded');
    assert.equal(group.evaluated, 2, 'Include evaluated deliveries without documents');
    assert.equal(group.utilized, Number(policy.models.length === 2));
  }
  const filtered = await admin(scope + '&model=' + encodeURIComponent(a.model));
  assert.equal(filtered.jobs, 1);
  assert.equal(filtered.complete, 1);
  assert.equal(filtered.utilized, 1);
  const scored = filtered.models[0];
  assert.deepEqual([scored.higher,scored.equal,scored.lower,scored.points], [1,0,0,4]);
  const details = await admin(scope + '&detail=applications');
  assert.equal(details.items.length, policy.models.length);
  assert.equal(details.items.find(row => row.model === a.model).avgScore, 4);
  assert.equal(details.items.find(row => row.model === b.model).documents, 0);
  assert.equal((await admin(scope + '&detail=applications&page=2')).items.length, 0);
  await admin(scope + '&detail=applications&page=-1', 'GET', undefined, 400);
  const empty = await admin(scope + '&month=2000-02');
  assert.equal(empty.documents, 0);
  assert.deepEqual(empty.accounts, []);
  console.log('Passed private admin details, model filtering, completion, document counts and score bands.');
  const stats = await admin('/stats/monthly');
  assert.equal(stats.requests, before.requests + 1);
  assert.equal(stats.participants, before.participants + 1);
  assert.equal(stats.jobs, before.jobs + policy.models.length);
  assert.equal(stats.delivered, before.delivered + 2);
  assert.equal(stats.evaluated, before.evaluated + 2);
  for (const job of [a, b]) {
    const pair = set => set.paired.find(row => row.model === job.model && row.peer === (job === a ? b : a).model);
    assert.equal(pair(stats).matched, (pair(before)?.matched ?? 0) + 1);
    assert.equal(pair(stats).utilized, (pair(before)?.utilized ?? 0) + Number(job === a));
    assert.equal(pair(stats).ratings, (pair(before)?.ratings ?? 0) + Number(job === a));
    const prior = before.models.find(row => row.model === job.model);
    const current = stats.models.find(row => row.model === job.model);
    assert.equal(current.delivered, (prior?.delivered ?? 0) + 1);
    assert.equal(current.evaluated, (prior?.evaluated ?? 0) + 1);
    for (const field of ['ratings', 'confirmed', 'cited', 'utilized']) {
      assert.equal(current[field], (prior?.[field] ?? 0) + Number(job === a), job.model + ' ' + field);
    }
  }
  await checkOptionalReports(pc);
  await admin(grant, 'DELETE');
  await pc('/jobs', 'GET', undefined, 401);
  await frontier('/jobs', 'GET', undefined, 403);
  for (const path of [policyPath, '/admin/users', '/admin/cases', '/admin/literature', evaluate])
    await frontier(path, 'GET', undefined, 403);
  await frontier(policyPath, 'PUT', saved, 403);
  await examiner('/auth/logout', 'POST', {});
  await examiner('/requests', 'GET', undefined, 401);
  console.log('Passed failure and reassignment, no-match delivery, statistics and permission revocation.');
} finally {
  for (const userId of users) await admin('/admin/users/' + userId, 'DELETE');
}
