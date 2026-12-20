// Start Pages with an isolated local D1, then set PORTAL_TEST_URL to its loopback origin.
// Optional: set PORTAL_TEST_D1 to that Miniflare D1's .sqlite file (Node 22.13+) to simulate expiry.
import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import JSZip from 'jszip';

const base = new URL(process.env.PORTAL_TEST_URL || 'http://invalid');
assert.ok(base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) &&
  base.port && base.origin + '/' === base.href, 'Set PORTAL_TEST_URL to a local, isolated Pages server (http://127.0.0.1:PORT).');
const bureau = '샘플';
const division = '샘플심사과';
const policyPath = '/admin/bureaus/' + encodeURIComponent(bureau) + '/policy';
const success = [200, 201, 204];
const d1File = process.env.PORTAL_TEST_D1;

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
  for (const name of [...navigation, 'pp-guest', 'pp-welcome', 'pp-role', 'notice-markdown']) {
    assert.ok(css.some(text => text.includes('.' + name)), 'Missing portal stylesheet rule .' + name);
  }
  console.log('Passed initial Pages document and portal stylesheet checks.');
}
await verifyPageStyles();

function client(key) {
  let cookie;
  return async function api(path, method = 'GET', body, expected = success, replay = randomUUID()) {
    const url = new URL('/api/v1' + path, base);
    url.searchParams.set('bureau', bureau);
    const headers = { Origin: base.origin };
    if (key) headers.Authorization = 'Bearer ' + key;
    if (cookie) headers.Cookie = cookie;
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      if (replay) headers['Idempotency-Key'] = replay;
    }
    const res = await fetch(url, { method, headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(15000) });
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('application/json') ? await res.json() : null;
    assert.ok([expected].flat().includes(res.status), method + ' ' + path + ' returned ' + res.status + ' ' + (data?.code ?? ''));
    if (data?.needsRegistration || !res.ok) {
      assert.equal(res.headers.has('set-cookie'), false, 'Rejected or incomplete registration must not create a session');
    }
    if (res.headers.has('set-cookie')) {
      const value = res.headers.get('set-cookie');
      assert.ok(value.includes('HttpOnly') && value.includes('SameSite=Strict'), 'Session cookie flags missing');
      cookie = value.split(';')[0];
    }
    if (!res.ok) return { status: res.status };
    return data ?? res;
  };
}

const admin = client(), examiner = client(), frontier = client(), other = client();
const users = [];
async function createUser(api) {
  const loginId = '연습-' + randomUUID().slice(0, 18);
  const credentials = { sharedCode: 'sample', loginId };
  const firstVisit = await api('/auth/login', 'POST', credentials);
  assert.equal(firstVisit.needsRegistration, true);
  assert.deepEqual(firstVisit.organizations.map(org => org.bureau), [bureau]);
  assert.ok(firstVisit.organizations[0].divisions.includes(division));
  await api('/me', 'GET', undefined, 401);

  const signup = { ...credentials, bureau, division, role: 'admin', frontierBureaus: [bureau] };
  const user = await api('/auth/register', 'POST', signup);
  users.push(user.id);
  assert.equal(user.loginId, loginId);
  assert.equal(user.role, 'examiner');
  assert.deepEqual(user.frontierBureaus, []);
  assert.equal((await api('/me')).id, user.id);
  await api('/auth/logout', 'POST', {});
  const actor = await api('/auth/login', 'POST', { ...credentials, loginId: loginId.toUpperCase() });
  assert.equal(actor.id, user.id);
  assert.equal(actor.loginId, loginId);
  assert.equal(actor.bureau, bureau);
  assert.equal(actor.division, division);
  assert.equal(actor.role, 'examiner');
  return actor.id;
}
async function checkRegistration() {
  const loginId = 'qa-' + randomUUID().slice(0, 18);
  const form = { loginId, sharedCode: 'sample', bureau, division };
  const wrong = { ...form, sharedCode: 'wrong' };
  const probe = client();
  await probe('/auth/login', 'POST', wrong, 401);
  await probe('/auth/register', 'POST', wrong, 401);
  await probe('/auth/register', 'POST', { ...form, division: '미지정' }, 400);
  const count = async () => (await admin('/admin/users')).items.length;
  const initial = await count();
  const attempts = await Promise.all([loginId, loginId.toUpperCase()].map(name =>
    client()('/auth/register', 'POST', { ...form, loginId: name }, [...success, 409])));
  const created = attempts.filter(row => row.id);
  users.push(...created.map(row => row.id));
  assert.equal(created.length, 1);
  assert.equal(attempts.filter(row => row.status === 409).length, 1);
  assert.equal(await count(), initial + 1, 'Concurrent signup left an orphaned account');
  await probe('/auth/login', 'POST', wrong, 401);
  await probe('/me', 'GET', undefined, 401);
  await admin('/admin/users/' + created[0].id, 'DELETE');
  users.pop();
  await probe('/auth/login', 'POST', { loginId, sharedCode: 'sample' }, 401);
  await probe('/auth/register', 'POST', form, 409);
  assert.equal(await count(), initial);
  console.log('Passed first login, concurrent signup, shared-code validation and disabled ID checks.');
}
const randomNumber = () => '10-2024-' + String(randomInt(1_000_000, 10_000_000));
async function lookup() {
  const result = await examiner('/applications/lookup', 'POST', { applicationNumber: randomNumber() });
  assert.equal(result.publicationStatus, 'published');
  const [set] = result.claimSets;
  assert.equal(set.source, 'publication');
  assert.ok(set.claims.length > 0);
  return { lookupId: result.lookupId, claimSetId: set.claimSetId, targetClaimNumbers: [set.claims[0].number],
    searchReferenceDate: result.applicationDate, searchNotes: '샘플 검증' };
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

async function checkExpiredLease(pc, ownerId, staffId, job) {
  if (!d1File || !existsSync(d1File)) {
    console.log('Skipped simulated expiry; set PORTAL_TEST_D1 to the isolated local D1 file to run this check.');
    return;
  }
  assert.match(d1File, /[/\\]miniflare-D1DatabaseObject[/\\][a-f\d]+\.sqlite$/i);
  const { DatabaseSync } = await import('node:sqlite');
  const path = '/jobs/' + job.jobId;
  const { leaseId } = await pc(path + '/claim', 'POST', {});
  // Move only this run's lease clock. Keep policy and all pre-existing sample records untouched.
  const db = new DatabaseSync(d1File);
  try {
    const updated = db.prepare(`UPDATE portal_jobs SET expires = '2000-01-01T00:00:00.000Z'
      WHERE id = ? AND lease = ? AND assignee = ? AND state = 'in_progress'
        AND request_id IN (SELECT id FROM portal_requests WHERE id = ? AND bureau = ? AND owner = ?)`)
      .run(job.jobId, leaseId, staffId, job.requestId, bureau, ownerId);
    assert.equal(updated.changes, 1, 'PORTAL_TEST_D1 must point to the isolated server database');
  } finally { db.close(); }
  assert.equal((await pc(path)).state, 'queued');
  await pc(path + '/renew', 'POST', { leaseId }, 409);
  await pc(path + '/publication', 'GET', undefined, 403);
  const staleDelivery = { leaseId, payload: payload(job) };
  await pc(path + '/results', 'POST', staleDelivery, 409);
  const renewed = await other(path + '/claim', 'POST', {});
  assert.ok(renewed.leaseId && renewed.leaseId !== leaseId);
  await pc(path + '/results', 'POST', staleDelivery, 409);
  await other(path + '/release', 'POST', { leaseId: renewed.leaseId });
  console.log('Passed expired lease denial before and after reassignment.');
}
function payload(job) {
  return { claimSetId: job.claimSetId, model: job.model, modelVersion: 'sample-v1', methodVersion: 'sample-a',
    searchedAt: new Date().toISOString(), overallReportMd: '# 샘플 종합 보고서', shortfallReason: '연습 문헌만 사용',
    citations: [{ rank: 1, kind: 'patent', documentNumber: 'KR1020200000012A', title: '예시 문헌',
      relatedClaims: [1], reportMd: '## 문헌별 검토\n샘플 내용' }] };
}

try {
  await examiner('/requests', 'GET', undefined, 401);
  await admin('/auth/login', 'POST', { sampleRole: 'admin' });
  await checkRegistration();
  const policy = await admin(policyPath);
  const before = await admin('/stats/monthly');
  assert.ok(policy.models.length >= 2 && policy.limit >= 2 && policy.limit <= 10, 'Use an isolated D1 with the default sample policy');
  const examinerId = await createUser(examiner);
  const staffId = await createUser(frontier);
  const otherId = await createUser(other);
  await admin('/admin/users/' + otherId + '/frontier', 'PUT', { bureaus: [bureau] });
  await examiner('/jobs', 'GET', undefined, 403);
  await examiner('/admin/users', 'GET', undefined, 403);
  await examiner('/me/api-keys', 'POST', { label: 'role check', admin: true }, 403);
  const grant = '/admin/users/' + staffId + '/frontier';
  await admin(grant, 'PUT', { bureaus: [bureau] });
  const issued = await frontier('/me/api-keys', 'POST', { label: '연습 PC' });
  assert.ok(issued.key);
  const pc = client(issued.key);
  assert.ok(!JSON.stringify(await frontier('/me/api-keys')).includes(issued.key), 'API key leaked on listing');
  await pc('/admin/users', 'GET', undefined, 403);
  await pc('/jobs');
  console.log('Passed session roles, single-use key display and API access controls.');

  await examiner('/applications/lookup', 'POST', { applicationNumber: 'malformed' }, 400);
  const inputs = await lookup();
  await other('/requests', 'POST', inputs, [403, 410]);
  await examiner('/requests', 'POST', { ...inputs, claimSetId: 'missing' }, 400);
  const requestToken = randomUUID();
  const request = await examiner('/requests', 'POST', inputs, success, requestToken);
  assert.equal((await examiner('/requests', 'POST', inputs, success, requestToken)).requestId, request.requestId);
  await examiner('/requests', 'POST', inputs, 409);
  assert.deepEqual(request.jobs.map(job => job.model).sort(), [...policy.models].sort());
  const requestPath = '/requests/' + request.requestId;
  await other(requestPath, 'GET', undefined, 404);
  const cancelled = await examiner('/requests', 'POST', await lookup());
  await examiner('/requests/' + cancelled.requestId + '/cancel', 'POST', {});
  await pc('/jobs/' + cancelled.jobs[0].jobId + '/claim', 'POST', {}, 409);
  assert.equal((await examiner('/requests')).used, 1);
  console.log('Passed immutable lookup binding, duplicate requests, cancellation and quota restoration.');
  await checkLastSlot(policy.limit);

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
  await winner(job + '/renew', 'POST', oldLease);
  await winner(job + '/release', 'POST', oldLease);
  const claimKey = randomUUID();
  const { leaseId } = await pc(job + '/claim', 'POST', {}, success, claimKey);
  assert.ok((await pc(job + '/claim', 'POST', {}, success, claimKey)).leaseId === leaseId);
  await winner(job + '/results', 'POST', { ...oldLease, payload: payload(a) }, 409);
  const claims = await pc(job + '/claims');
  assert.equal(claims.claimSetId, inputs.claimSetId);
  assert.deepEqual(claims.targetClaimNumbers, inputs.targetClaimNumbers);
  const pdf = await pc(job + '/publication');
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await pdf.arrayBuffer()).toString('ascii', 0, 5), '%PDF-');
  await examiner(requestPath + '/cancel', 'POST', {}, 409);
  console.log('Passed competing claims, renew, release, stale delivery denial and approved file access.');

  const delivery = { leaseId, payload: payload(a) };
  await pc(job + '/results', 'POST', delivery, 400, null);
  await pc(job + '/results', 'POST', { leaseId, payload: { ...delivery.payload, model: b.model } }, 400);
  const bad = { ...delivery.payload, citations: [delivery.payload.citations[0], { ...delivery.payload.citations[0], rank: 2 }] };
  await pc(job + '/results', 'POST', { leaseId, payload: bad }, 400);
  const replay = randomUUID();
  const original = await pc(job + '/results', 'POST', delivery, success, replay);
  assert.deepEqual(await pc(job + '/results', 'POST', delivery, success, replay), original);
  await pc(job + '/results', 'POST', { ...delivery, leaseId: 'other' }, 409, replay);
  assert.equal((await examiner(requestPath)).state, 'partial');
  const result = '/results/' + original.resultId;
  const changed = { version: original.version, payload: { ...delivery.payload, overallReportMd: '# 수정된 보고서' } };
  const revision = await frontier(result, 'PUT', changed);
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
  await other(evaluate, 'PUT', rating, 403);
  await examiner(evaluate, 'PUT', { ...rating, resultVersionId: original.resultVersionId }, 409);
  await examiner(evaluate, 'PUT', rating);
  assert.equal((await examiner(evaluate)).evaluation.ratings[0].cited, null);
  rating.ratings[0].cited = true;
  await examiner(evaluate, 'PUT', rating);
  assert.equal((await examiner(evaluate)).evaluation.ratings[0].cited, true);
  await frontier(result, 'PUT', { ...changed, version: 2 }, 409);
  assert.equal((await examiner(requestPath)).evaluationState, 'partial');
  console.log('Passed idempotent delivery, correction history, Markdown/ZIP, rating identity and post-evaluation lock.');

  await checkExpiredLease(pc, examinerId, staffId, b);
  const assignment = await other(second + '/claim', 'POST', {});
  await other(second + '/failure', 'POST', { leaseId: assignment.leaseId, reason: '테스트 재배정' });
  await other('/admin' + second + '/retry', 'POST', {}, 403);
  await admin('/admin' + second + '/retry', 'POST', {});
  const retry = await frontier(second + '/claim', 'POST', {});
  const noMatch = await frontier(second + '/results', 'POST', { leaseId: retry.leaseId, payload: {
    ...payload(b), citations: [], shortfallReason: '검색 범위 내 관련 문헌 없음',
  } });
  await examiner('/results/' + noMatch.resultId + '/evaluation', 'PUT', {
    resultVersionId: noMatch.resultVersionId, ratings: [], comment: '검색 결과 없음 확인',
  });
  if (policy.models.length === 2) {
    const final = await examiner(requestPath);
    assert.equal(final.state, 'complete');
    assert.equal(final.evaluationState, 'complete');
  }
  await examiner('/stats/monthly', 'GET', undefined, 403);
  await frontier('/stats/monthly?all=1', 'GET', undefined, 403);
  const stats = await admin('/stats/monthly');
  assert.equal(stats.requests, before.requests + 1);
  assert.equal(stats.participants, before.participants + 1);
  assert.equal(stats.jobs, before.jobs + policy.models.length);
  assert.equal(stats.delivered, before.delivered + 2);
  assert.equal(stats.evaluated, before.evaluated + 2);
  for (const job of [a, b]) {
    const pair = set => set.paired.find(row => row.model === job.model && row.peer === (job === a ? b : a).model);
    assert.equal(pair(stats).matched, (pair(before)?.matched ?? 0) + 1);
    assert.equal(pair(stats).ratings, (pair(before)?.ratings ?? 0) + Number(job === a));
    const prior = before.models.find(row => row.model === job.model);
    const current = stats.models.find(row => row.model === job.model);
    assert.equal(current.delivered, (prior?.delivered ?? 0) + 1);
    assert.equal(current.evaluated, (prior?.evaluated ?? 0) + 1);
    for (const field of ['ratings', 'confirmed', 'cited', 'utilized']) {
      assert.equal(current[field], (prior?.[field] ?? 0) + Number(job === a), job.model + ' ' + field);
    }
  }
  await admin(grant, 'DELETE');
  await pc('/jobs', 'GET', undefined, 401);
  await frontier('/jobs', 'GET', undefined, 403);
  await examiner('/auth/logout', 'POST', {});
  await examiner('/requests', 'GET', undefined, 401);
  console.log('Passed failure and reassignment, no-match delivery, statistics and permission revocation.');
} finally {
  for (const userId of users) await admin('/admin/users/' + userId, 'DELETE');
}
