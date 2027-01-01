import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runInThisContext } from 'node:vm';
import * as react from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { PORTAL_SCHEMA, RESULT_STATS } from '../app/lib/portal/schema.ts';
import * as evaluation from '../app/lib/evaluation.ts';

function load(fileName, imports) {
  const code = ts.transpileModule(readFileSync(fileName, 'utf8'), { fileName, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const exports = {};
  runInThisContext('(function(require,exports){' + code + '\n})')(name => imports[name] ?? {}, exports);
  return exports;
}

const backend = { '@/app/lib/evaluation': evaluation };
for (const file of ['common', 'store', 'quota', 'citations', 'analysis-period', 'model-analysis', 'stats']) {
  backend['./' + file] = load('app/lib/portal/' + file + '.ts', backend);
}
const db = new DatabaseSync(':memory:');
for (const sql of [...PORTAL_SCHEMA,...RESULT_STATS]) db.exec(sql);
const bureau = '샘플';
function request(filters = {}, manager = true) {
  return backend['./stats'].monthlyStats({
    query: new URLSearchParams({ bureau, detail: 'model-analysis', ...filters }), bureau, staff: true, manager,
    allow: valid => assert(valid, 'forbidden'), all: (sql, ...args) => db.prepare(sql).all(...args),
  });
}

function seed(id, models, { cancelled = false, legacy = false, division = '샘플심사과' } = {}) {
  const at = hour => new Date(Date.UTC(2026, 11, 10, hour)).toISOString();
  db.prepare('INSERT INTO portal_requests VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, 'owner', bureau, division, id, '샘플', '["G06F"]', id, '{}', '', '', '[]',
      legacy ? '{"createdBasis":"selectionDeadline"}' : '{}', at(0), cancelled ? at(1) : null);
  for (const [model, papers] of Object.entries(models)) {
    const job = id + model;
    const version = id === 'first' ? 2 : 1;
    const result = job + version;
    db.prepare("INSERT INTO portal_jobs(id,request_id,model,state,result_id,version) VALUES(?,?,?,'delivered',?,?)")
      .run(job, id, model, result, version);
    for (let v = 1; v <= version; v++) {
      db.prepare('INSERT INTO portal_results VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(job + v, job, v, 'operator', at(v === 2 ? 10 : 1), at(1), 'v1', 'p' + version, '', '');
    }
    if (!papers) continue;
    db.prepare('INSERT INTO portal_evaluations VALUES(?,?,?,?)').run(result, 'owner', '', at(12));
    papers.forEach(([doc, cited], index) => {
      const citation = typeof doc === 'string' ? { kind: 'patent', documentNumber: doc } : doc;
      const citationId = result + '-' + index;
      db.prepare('INSERT INTO portal_citations VALUES(?,?,?,?,?)').run(citationId, result, index + 1, JSON.stringify(citation), '');
      db.prepare('INSERT INTO portal_ratings VALUES(?,?,?,?)').run(citationId, result, 5 - index, cited);
    });
  }
}

seed('first', {
  a: [['KR-123', 1], [{ kind: 'npl', title: '회로 A', authors: 'Kim' }, 0]],
  b: [['kr 123', 0], [{ kind: 'npl', title: '회로Ａ', authors: 'kim' }, 0]],
});
seed('second', { a: [['KR-2', 0]], b: [['KR-3', 1]] });
seed('third', { a: [['KR-123', 1]], b: [['kr.123', 1]], c: [['KR-8', 1]] });
seed('empty', { a: [], b: [] }, { legacy: true });
seed('unresolved', { a: [['KR-4', null]], b: [['KR-5', null]] });
seed('pending', { a: [['KR-7', 1]], b: null });
seed('cancelled', { a: [], b: [] }, { cancelled: true });
await assert.rejects(request({}, false), /forbidden/);
const data = await request({ month: '2026-12', subclass: 'G06F' });
assert.equal(data.pairs.length, 3);
const [p] = data.pairs;
assert.deepEqual([p.a.model, p.b.model, p.eligible, p.matched, p.unresolved], ['a', 'b', 6, 5, 1]);
assert.deepEqual([p.onlyA, p.both, p.onlyB, p.neither], [1, 1, 1, 1]);
assert.deepEqual([p.shared, p.distinct, p.sharedCited], [3, 7, 1]);
assert.deepEqual([p.a.decided, p.a.used, p.a.ratings, p.a.confirmed, p.a.points], [4, 2, 5, 4, 24]);
assert.deepEqual([p.a.hours, p.a.timed], [4, 4], 'Use original delivery and exclude unknown start times');
assert.equal(data.models[0].used, 3);
assert.ok(!JSON.stringify(data).includes('KR-123'), 'No document or request detail in statistics');
const single = await request({ model: 'a', promptVersion: 'p2' });
assert.equal(single.pairs.length, 0);
assert.deepEqual(single.ranks.map(r => [r.rank, r.cited]), [[1, 1], [2, 0]]);
assert.equal(single.versions[0].jobs, 1);
assert.equal((await request({ month: '2026-11' })).models.length, 0);

let response = data;
const imports = {
  react, 'react/jsx-runtime': jsx,
  '@/app/components/app-icon': { default: () => null },
  './common': {
    modelText: String, usePortal: () => ({ bureau, revision: 0 }), useData: () => ({ data: response }),
  },
  './statistics-grid': { Grid: ({ table }) => table.name },
};
imports['./statistics-report'] = load('app/portal/statistics-report.ts', imports);
const { ModelAnalysis, modelAnalysisTables } = load('app/portal/model-analysis.tsx', imports);
const sheets = modelAnalysisTables(data);
assert.deepEqual(sheets[0].rows[0].slice(10, 13), ['75.0%', '+25.0%p', 1]);
for (const sheet of sheets) for (const row of sheet.rows) assert.equal(row.length, sheet.columns.length);
const render = () => renderToStaticMarkup(jsx.jsx(ModelAnalysis, {
  stats: { models: [], noticeStats: { models: [], total: {} } }, filter: '', all: false,
}));
assert.doesNotMatch(render(), /표본 10건 미만|인용 여부가 확정된 의뢰 중/);
assert.match(render(), /양쪽 평가 완료.*5건.*공동 배정 6건/);
assert.match(render(), /75\.0%.*3 \/ 4건/);
assert.match(render(), /미확정 1건/);
response = single;
assert.doesNotMatch(render(), /동일 의뢰 비교/);
assert.match(render(), /프롬프트 버전/);
assert.match(render(), /문헌 순위/);

for (let i = 0; i < 301; i++) seed('page-' + i, { a: [], b: [] }, { division: '예시심사과' });
assert.equal((await request({ division: '예시심사과' })).pairs[0].matched, 301);
db.exec(`UPDATE portal_requests SET created='2026-11-30T15:00:00.000Z' WHERE division='예시심사과';
  UPDATE portal_requests SET created='2026-11-30T14:59:59.999Z' WHERE id='page-1';
  UPDATE portal_requests SET created='2026-12-31T15:00:00.000Z' WHERE id='page-2';`);
assert.equal((await request({ month:'2026-12', division:'예시심사과' })).pairs[0].matched, 299);
assert.equal((await request({ month:'2027-01', span:'3', division:'예시심사과' })).pairs[0].matched, 301);
db.close();
console.log('Passed sample model comparison, citation identity, undecided results, filters, paging and export checks.');
