import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { deliverySql } from './portal-delivery-demo.mjs';

// Exercise the bundled API against an ephemeral sample D1, including the permission checks.
const root = 'dist/pages/_worker.js';
const files = await readdir(root, { recursive: true });
const scripts = ['index.js', ...files.filter(file => file.endsWith('.js') && file !== 'index.js')];
const modules = await Promise.all(scripts.map(async file => ({
  type: 'ESModule', path: join(root, file), contents: await readFile(join(root, file), 'utf8'),
})));
const sandbox = new Miniflare({
  modules, modulesRoot: root, d1Databases: ['DB'],
  compatibilityDate: '2026-05-15', compatibilityFlags: ['nodejs_compat'],
  outboundService: () => new Response(null, { status: 503 }),
});

const rootPath = '/admin/deliveries';
function client(key) {
  let cookie;
  return async (path, method = 'GET', body, expected = 200) => {
    const url = new URL('/api/v1' + path, 'http://localhost');
    url.searchParams.set('bureau', '샘플');
    const headers = { 'Content-Type': 'application/json' };
    if (method !== 'GET') headers['Idempotency-Key'] = crypto.randomUUID();
    if (cookie) headers.Cookie = cookie;
    if (key) headers.Authorization = 'Bearer ' + key;
    const res = await sandbox.dispatchFetch(url, { method, headers, body: JSON.stringify(body) });
    const text = await res.text();
    assert.equal(res.status, expected, path + ' returned ' + res.status);
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
  };
}

async function submitRequest(api, applicationNumber) {
  const lookup = await api('/applications/lookup', 'POST', {applicationNumber});
  return api('/requests', 'POST', {lookupId:lookup.lookupId, claimSetId:lookup.claimSets[0].claimSetId});
}

async function checkCatalog(admin, worker) {
  const policyPath = '/admin/bureaus/' + encodeURIComponent('샘플') + '/policy';
  const policy = await admin(policyPath);
  const [model, second] = policy.models;
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0,10);
  const current = {model,modelVersion:'GPT-test',version:'v2',description:'담당자용 설명',effectiveDate:today};
  const earlier = {...current, version:'v1', modelVersion:'old', effectiveDate:'2020-01-01'};
  const scheduled = {...current, version:'v3', modelVersion:'next', effectiveDate:'2099-01-01'};
  for (const prompts of [
    null, [null], [current, {...earlier, version:'V2'}], [current, {...earlier, effectiveDate:today}],
    [{...current, effectiveDate:'2025-02-29'}], [{...current, model:'unknown'}], [{...current, modelVersion:''}],
  ]) await admin(policyPath,'PUT',{...policy, prompts},400);
  const prompts = [scheduled, current, earlier, {...scheduled,model:second}, {...current,model:'Inactive'}];
  const saved = await admin(policyPath,'PUT',{...policy, prompts, inactiveModels:['Inactive']});
  const limits = await admin(policyPath,'PUT',{...policy, limit:8, version:saved.version});
  assert.deepEqual(limits.prompts, prompts);
  const mine = await submitRequest(admin,'10-2024-8100001');
  const examiner = client();
  await examiner('/auth/login','POST',{sampleRole:'examiner'});
  const other = await submitRequest(examiner,'10-2024-8100002');
  assert.ok(other.jobs.every(j => !j.prompt));
  assert.deepEqual(mine.jobs.map(j => j.prompt),[current, undefined]);
  await admin(policyPath,'PUT',{...limits,prompts:[]});
  const all = await admin('/requests?includeDemo=1');
  assert.deepEqual([all.items.length,all.used,all.limit],[11,1,8]);
  assert.deepEqual(all.items.filter(r => !r.demo).map(r => r.requestId),[mine.requestId]);
  assert.equal((await examiner('/requests')).items.length,1);
  assert.equal((await admin('/stats/monthly')).requests,2);
  const combined = await admin('/stats/monthly?all=1&includeDemo=1');
  assert.deepEqual([combined.requests,combined.jobs,combined.delivered],[12,14,10]);
  assert.equal((await admin('/stats/monthly?includeDemo=1&detail=applications')).items.length,14);
  assert.equal((await admin('/stats/monthly?includeDemo=1&detail=filters')).examiners.length,7);
  assert.equal((await admin('/stats/monthly?includeDemo=1&examiner=' + encodeURIComponent('가상01'))).requests,2);
  assert.equal((await worker('/jobs')).items.length,4);
  for (const job of other.jobs) {
    const path = '/jobs/' + job.jobId;
    const registered = job.model === model;
    assert.deepEqual((await worker(path)).prompt,registered ? current : undefined);
    const {leaseId} = await worker(path + '/claim','POST',{});
    const payload = {model:job.model,claimSetId:job.claimSetId,shortfallReason:'연습',citations:[]};
    const receipt = await worker(path + '/results','POST',{leaseId,payload});
    const result = '/results/' + receipt.resultId;
    const original = (await examiner(result)).payload;
    assert.deepEqual([original.modelVersion,original.methodVersion,original.searchedAt],
      [registered ? 'GPT-test' : '',registered ? 'v2' : '',receipt.deliveredAt]);
    await worker(result,'PUT',{version:1,payload:{...payload,modelVersion:'changed',methodVersion:'new',searchedAt:earlier.effectiveDate + 'T00:00:00Z'}});
    assert.deepEqual((await examiner(result)).payload,original);
    const {resultVersionId} = await examiner(result);
    await examiner(result + '/evaluation','PUT',{resultVersionId,ratings:[]});
  }
  const stats = await admin('/stats/monthly');
  assert.equal(stats.versions.find(v => v.model===model).methodVersion,'v2');
  assert.equal((await admin('/stats/monthly?includeDemo=1')).complete,9);
  console.log('Passed mixed lists, owner isolation, filtered statistics, dated prompt snapshots and automatic delivery metadata.');
}

try {
  const admin = client();
  const listPath = rootPath + '/requests';
  await admin(listPath, 'GET', undefined, 401);
  await admin('/auth/login', 'POST', {sampleRole:'admin'});
  const before = await admin('/requests');
  const db = await sandbox.getD1Database('DB');
  const seed = () => db.batch(deliverySql('sample').map(sql => db.prepare(sql)));
  await seed();
  await seed();
  const {items} = await admin(listPath);
  assert.equal(items.length, 10);
  assert.equal(new Set(items.map(r => r.applicationNumber)).size, 10);
  assert.ok(items.every(r => !r.canCancel && r.state==='complete' && r.jobs.length===1 && r.jobs[0].resultId));
  const summary = rootPath + '/stats/monthly';
  const combined = '/requests?includeDemo=1';
  const mixedStats = '/stats/monthly?includeDemo=1';
  const page1 = await admin(combined + '&limit=4');
  const page2 = await admin(combined + '&cursor=' + encodeURIComponent(page1.nextCursor));
  assert.deepEqual([...page1.items,...page2.items],items);
  assert.ok(items.every(item => item.demo));
  assert.equal(page1.used,before.used);
  await admin('/jobs?includeDemo=1','GET',undefined,403);
  await admin(combined,'POST',{},403);
  assert.equal((await admin(mixedStats)).requests,10);
  const initial = await admin(summary);
  assert.deepEqual([initial.requests,initial.delivered,initial.complete,initial.documents], [10,10,7,30]);
  assert.deepEqual([initial.divisions.length,initial.accounts.length,initial.models.length], [4,5,2]);
  assert.equal((await admin(summary + '?detail=applications')).items.length, 10);
  assert.equal((await admin(summary + '?detail=filters')).examiners.length, 5);
  const result = '/results/' + items[0].jobs[0].resultId;
  for (const role of ['examiner','frontier']) {
    const other = client();
    await other('/auth/login','POST',{sampleRole:role});
    for (const path of [listPath, summary, combined, mixedStats, rootPath + result, rootPath + result + '/download'])
      await other(path,'GET',undefined,403);
    await other(rootPath + result + '/evaluation','PUT',{},403);
  }
  const {key} = await admin('/me/api-keys','POST',undefined,201);
  const worker = client(key);
  for (const path of [listPath,combined,mixedStats]) await worker(path,'GET',undefined,403);
  await admin(result,'GET',undefined,404);
  await admin(result + '/evaluation','PUT',{},404);
  await admin(rootPath + result,'PUT',{},404);
  await admin(rootPath + '/jobs','GET',undefined,404);
  const variants = new Set();
  for (const item of items) {
    const {payload,canEvaluate,canEdit} = await admin(rootPath + '/results/' + item.jobs[0].resultId);
    assert.ok(canEvaluate && !canEdit);
    assert.deepEqual(payload.citations.map(c => c.kind), ['patent','patent','npl']);
    variants.add([!!payload.overallReportMd, payload.citations.some(c => c.reportMd)].join('/'));
  }
  assert.equal(variants.size, 4);
  assert.match(await admin(rootPath + result + '/download?part=combined'), /납품 데모/);
  const {payload,resultVersionId} = await admin(rootPath + result);
  const ratings = payload.citations.map(({citationId,rank}) => ({citationId,rank,score:4,cited:rank===1}));
  await admin(rootPath + result + '/evaluation','PUT',{resultVersionId,ratings,comment:'데모 평가'});
  await seed();
  assert.equal((await admin(summary + '?all=1')).complete, 8);
  assert.equal((await admin(rootPath + result + '/evaluation')).evaluation.comment, '데모 평가');
  assert.deepEqual(await admin('/requests'), before);
  assert.equal((await admin('/jobs')).items.length, 0);
  assert.equal((await admin('/stats/monthly?all=1')).requests, 0);
  assert.equal((await admin('/stats/monthly?detail=filters')).examiners.length, 0);
  console.log('Passed administrator-only deliveries, independent evaluation and report visibility, isolation and repeat import.');
  await checkCatalog(admin,worker);
} finally {
  await sandbox.dispose();
}
