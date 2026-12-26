// Run after npm run build:pages. The sample D1 and all records live only in this process.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Miniflare } from 'miniflare';
import { runnerImport } from 'vite';

const { module: { legacyRows } } = await runnerImport('./scripts/portal-legacy-import.ts', {
  configFile: false, resolve: { alias: { '@': resolve('.') } },
});
const hash = value => createHash('sha256').update(value).digest('hex');
const bureau = '샘플';
const report = "## 검토\n\n직접 인용한 '표'와 일치합니다.";
const doc = { kind: 'patent', number: 'KR20240000123A', url: 'https://example.org/1', reportRef: hash(report) };
const zero = { ...doc, number: 'KR20240000124A' };
const paper = { kind: 'non-patent', title: '연습 논문', number: '연습 논문', reportMarkdown: '연습 본문' };
const publishedAt = '2026-11-06T13:00:00Z';
const item = { id: 'first', monthId: '2026-11', status: 'confirmed', applicationNumber: '10-2023-0000001',
  bureau, division: '기존심사과', examinerName: '기존 사용자', groupName: '연습 그룹', cpc: 'H05B 47/10' };
const result = { caseId: item.id, id: 'a', publishedVersion: 1, publishedAt, publishedBy: { name: '담당자' },
  methodId: 'slot', publishedDocuments: [doc.number, zero.number], publishedDocumentDetails: [doc, zero], draftDocuments: ['미공개'] };
const evaluation = { caseId: item.id, methodId: result.methodId, version: 1, updatedAt: publishedAt,
  documents: [{ number: doc.number, score: 4, cited: 'O', note: '문헌 의견' },
    { number: zero.number, score: 0, cited: 'X', note: '' }] };
const workspace = {
  cases: [item, { ...item, id: 'cancelled', status: 'cancelled' }, { ...item, id: 'empty' }],
  months: [{ id: item.monthId, selectionDeadline: '2026-11-01' }],
  methods: [{ id: 'slot', name: '모델 A' }, { id: 'second', name: '모델 B' }, { id: 'absent', name: '모델 C' }],
  results: [result, { ...result, caseId: 'cancelled' }, { ...result, caseId: 'empty', publishedVersion: 0 },
    { ...result, id: 'b', methodId: 'second', publishedDocuments: [paper.number], publishedDocumentDetails: [paper] }],
  evaluations: [evaluation, { ...evaluation, methodId: 'second', documents: [{ number: paper.number, score: null }] }],
  rankings: [{ caseId: item.id, values: { slot: 1 }, overallComment: '종합 검토' }],
};
const number = '1020230000001', open = '1020240000001', date = '2024-02-01';
const claims = [{ number: 1, text: '연습 청구항' }];
const input = {
  sourceId: 'bureau:training-v1:샘플', revision: 1, workspace, reports: new Map([[doc.reportRef, report]]),
  owner: { id: 'sample-examiner', bureau, division: '샘플심사과' },
  publications: { [number]: { title: '샘플 발명', claims: { applicationNumber: number, applicationDate: '2023-01-03',
    source: 'publication', sourceDocumentId: open, publicationNumber: open, publicationDate: date, claims,
    versionLabel: '공개공보 기준', claimSetId: 'cs_' + hash(JSON.stringify([number, open, date, claims])) } } },
};
const rows = legacyRows(input);
assert.equal(rows.portal_requests.length, 1);
assert.equal(rows.portal_requests[0].id, legacyRows(input).portal_requests[0].id);
assert.equal(JSON.parse(rows.portal_events[0].detail).sources[0].references[1].score, 0);
assert(!JSON.stringify(rows).includes('미공개'));
assert.throws(() => legacyRows({ ...input, reports: new Map() }), /report/);
assert.throws(() => legacyRows({ ...input, workspace: { ...workspace, cases: [item, item] } }), /duplicate/);
assert.throws(() => legacyRows({ ...input, workspace: { ...workspace, evaluations: [{ ...evaluation, version: 2 }] } }), /version/);

const root = 'dist/pages/_worker.js';
const files = (await readdir(root, { recursive: true })).filter(f => f.endsWith('.js') && f !== 'index.js');
const modules = await Promise.all(['index.js', ...files].map(async f => ({
  type: 'ESModule', path: join(root, f), contents: await readFile(join(root, f), 'utf8'),
})));
const sandbox = new Miniflare({ modules, modulesRoot: root, d1Databases: ['DB'],
  compatibilityDate: '2026-05-15', compatibilityFlags: ['nodejs_compat'],
  outboundService: () => new Response(null, { status: 503 }) });
let cookie = '';
async function api(path, body) {
  const url = new URL('/api/v1' + path, 'http://localhost');
  url.searchParams.set('bureau', bureau);
  const response = await sandbox.dispatchFetch(url, {
    method: body ? 'POST' : 'GET', body: JSON.stringify(body), headers: { cookie, 'Content-Type': 'application/json' },
  });
  assert.equal(response.status, 200, path);
  if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
  return response.json();
}
try {
  await api('/auth/login', { sampleRole: 'examiner' });
  await api('/requests');
  const db = await sandbox.getD1Database('DB');
  const insert = () => db.batch(Object.entries(rows).flatMap(([table, records]) => records.map(record =>
    db.prepare(`INSERT INTO ${table} (${Object.keys(record)}) VALUES (${Object.keys(record).map(() => '?')})`)
      .bind(...Object.values(record)))));
  await insert();
  await assert.rejects(insert(), /UNIQUE/);
  const page = await api('/requests?overview=1&month=2026-11');
  assert.equal(page.counts.all, 1);
  assert.equal(page.counts.waiting, 0);
  assert.equal(page.counts.reviewing, 1);
  const [request] = page.items;
  assert.equal(request.evaluationState, 'reviewing');
  assert.equal(request.division, input.owner.division);
  assert.match(request.searchNotes, /기존심사과/);
  assert.match(request.searchNotes, /종합 검토/);
  assert.deepEqual(request.jobs.map(j => [j.model, j.state, j.evaluated]),
    [['모델 A', 'delivered', true], ['모델 B', 'delivered', false]]);
  const [a, b] = request.jobs.map(j => '/results/' + j.resultId);
  assert.equal((await api(a)).payload.citations[0].reportMd, report);
  const saved = (await api(a + '/evaluation')).evaluation;
  assert.match(saved.comment, /문헌 의견/);
  assert.equal(saved.ratings[0].score, 4);
  assert.equal(saved.ratings[0].cited, true);
  assert.match(saved.comment, /문헌 2.*기존 평가 0점.*1점/);
  assert.equal(saved.ratings[1].score, 1);
  assert.equal(saved.ratings[1].cited, false);
  assert.equal((await api(b)).payload.citations[0].kind, 'npl');
  assert.equal((await api(b + '/evaluation')).evaluation, null);
  await api('/auth/login', { sampleRole: 'admin' });
  assert.equal((await api('/requests')).items.length, 0);
  assert.equal((await api('/jobs?state=queued')).items.length, 0);
  assert.equal((await api('/admin/cases')).items[0].examiner, input.owner.id);
  const stats = await api('/stats/monthly');
  assert.equal(stats.models.find(model => model.model === '모델 A').avgScore, 2.5);
  assert.ok(stats.models.every(model => model.avgHours === null));
  console.log('Passed isolated sample import, access, delivery, report, rating and duplicate checks.');
} finally {
  await sandbox.dispose();
}
