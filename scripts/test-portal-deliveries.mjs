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
    if (cookie) headers.Cookie = cookie;
    if (key) headers.Authorization = 'Bearer ' + key;
    const res = await sandbox.dispatchFetch(url, { method, headers, body: JSON.stringify(body) });
    const text = await res.text();
    assert.equal(res.status, expected, path + ' returned ' + res.status);
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
  };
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
  const initial = await admin(summary);
  assert.deepEqual([initial.requests,initial.delivered,initial.complete,initial.documents], [10,10,7,30]);
  assert.deepEqual([initial.divisions.length,initial.accounts.length,initial.models.length], [4,5,2]);
  assert.equal((await admin(summary + '?detail=applications')).items.length, 10);
  assert.equal((await admin(summary + '?detail=filters')).examiners.length, 5);
  const result = '/results/' + items[0].jobs[0].resultId;
  for (const role of ['examiner','frontier']) {
    const other = client();
    await other('/auth/login','POST',{sampleRole:role});
    for (const path of [listPath, summary, rootPath + result, rootPath + result + '/download'])
      await other(path,'GET',undefined,403);
    await other(rootPath + result + '/evaluation','PUT',{},403);
  }
  const {key} = await admin('/me/api-keys','POST',undefined,201);
  await client(key)(listPath,'GET',undefined,403);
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
} finally {
  await sandbox.dispose();
}
