import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runInThisContext } from 'node:vm';
import { renderToStaticMarkup } from 'react-dom/server';
import * as react from 'react';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';
import { RESULT_STATS } from '../app/lib/portal/schema.ts';

// Exercise the actual monthly filters and SQL with a private sample database.
function load(path, modules) {
  const code = ts.transpileModule(readFileSync(path, 'utf8'), {
    fileName:path,
    compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  runInThisContext('(function(require,exports){' + code + '\n})')(id => modules[id] ?? {}, exports);
  return exports;
}
const backend = {};
for (const file of ['common','store','quota','notice-checks','notice-stats','field-analysis','analysis-period','stats']) {
  backend['./' + file] = load('app/lib/portal/' + file + '.ts',backend);
}
const db = new DatabaseSync(':memory:');
const bureau = '샘플';
function request(filters, admin = false, manager = true) {
  return backend['./stats'].monthlyStats({
    query:new URLSearchParams({bureau, detail:'field-analysis',...filters}), bureau, admin, manager, staff:true,
    allow:valid => assert(valid,'forbidden'),
    all:(sql,...args) => db.prepare(sql).all(...args).map(row=>({...row})),
  });
}
db.exec(`
  CREATE TABLE portal_requests(id PRIMARY KEY,owner,bureau,division,number,created,policy,cancelled,cpc);
  CREATE TABLE portal_jobs(id PRIMARY KEY,request_id,model,state,result_id,version);
  CREATE TABLE portal_results(id PRIMARY KEY,delivered,model_version,method_version);
  CREATE TABLE portal_evaluations(result_id PRIMARY KEY);
  CREATE TABLE portal_ratings(result_id,score,cited);
  CREATE TABLE portal_citations(result_id,citation);
  CREATE TABLE portal_utilization(request_id,mode,delivery_revision,checked,assessment);
  CREATE TABLE portal_manual_utilization(request_id,delivery_revision,decision);
  INSERT INTO portal_requests VALUES
    ('a','u','샘플','가상1과','1','2026-02-01','{}',NULL,'["G06F 1", "g06f 2", "H04L"]'),
    ('b','u','샘플','가상2과','2','2026-01-01','{}',NULL,'["G06F"]'),
    ('c','u','샘플','가상2과','3','2026-01-02','{}','2026-01-03','["H04L"]'),
    ('d','u','샘플','가상2과','4','2026-02-02','{}',NULL,'["?"]');
  INSERT INTO portal_jobs VALUES
    ('1','a','chatgpt','delivered','1',1),('2','a','claude','delivered','2',1),
    ('3','b','chatgpt','delivered','3',1),('4','c','chatgpt','delivered','4',1),
    ('5','d','chatgpt','delivered','5',1);
  INSERT INTO portal_results SELECT result_id,'2026-02-02','v1','p1' FROM portal_jobs;
  INSERT INTO portal_evaluations VALUES ('1'),('2'),('3'),('4');
  INSERT INTO portal_ratings VALUES ('1',5,1),('1',3,NULL),('2',2,0),('3',1,0),('4',5,1);
`);
for (const statement of RESULT_STATS) db.exec(statement);
function notice(id, revision, models) {
  const assessment = { history:[{kind:'notice',date:'2026-04-01'}], grade:'full',
    models:Object.entries(models).map(([model,grade])=>({model,grade})) };
  db.prepare("INSERT INTO portal_utilization VALUES (?,'after',?,'2026-04-01',?)").run(id,revision,JSON.stringify(assessment));
}
notice('a',2,{chatgpt:'full',claude:'none'});
notice('b',0,{chatgpt:'full'}); // Superseded result, no current grade.
notice('d',1,{chatgpt:'none'}); // Classified notice without an evaluation.
db.prepare("INSERT INTO portal_manual_utilization VALUES ('a',2,?)").run(JSON.stringify({
  grade:'partial',models:[{model:'chatgpt',grade:'partial'},{model:'claude',grade:'none'}],
}));
const data = await request({});
assert.deepEqual(data,await request({all:'1'},true));
await assert.rejects(request({},false,false),/forbidden/);
assert.equal(data.cells.length,7);
const g06 = data.cells.find(r=>r.cpc4==='G06F' && r.model==='chatgpt');
assert.deepEqual(g06, {bureau:null,division:null,cpc4:'G06F',model:'chatgpt',points:9,ratings:3,
  cited:1,confirmed:2,full:0,partial:1,none:0});
assert.equal(data.cells.find(r=>r.division==='가상2과').none,1);
assert(!data.cells.some(r=>r.cpc4==='미분류'));
const filtered = await request({month:'2026-02',division:'가상1과',model:'chatgpt',modelVersion:'v1'});
assert.equal(filtered.cells.length,3);
assert(filtered.cells.every(row=>row.points===8 && row.ratings===2 && row.confirmed===1 && row.partial===1));
assert.deepEqual((await request({month:'2026-03'})).cells,[]);
db.close();

const frontend = {
  react, 'react/jsx-runtime':jsx, '@/app/components/app-icon':{default:()=>null},
  './common': {
    modelText:String, usePortal:()=>({bureau,revision:1}),
    useData:(_,url)=>{
      assert(url.startsWith('/stats/monthly?detail=field-analysis&'));
      return {data:url.includes('division=') ? filtered : data};
    },
  },
};
frontend['./statistics-report'] = load('app/portal/statistics-report.ts',frontend);
const { fieldAnalysisTables,FieldAnalysis } = load('app/portal/field-analysis.tsx',frontend);
const tables = fieldAnalysisTables(data,true);
assert.equal(tables.length,2);
assert.deepEqual(tables[1].rows.find(r=>r[0]==='G06F' && r[1]==='chatgpt'),
  ['G06F','chatgpt','3.00점',3,'50.0%',1,2,'100.0%',1,0,1,0]);
assert.deepEqual(tables[0].rows.find(r=>r[0]==='샘플 · 가상1과' && r[1]==='claude').slice(4,8),['0.0%',0,1,'0.0%']);
const render = filter => renderToStaticMarkup(jsx.jsx(FieldAnalysis,{filter,all:false,options:{metric:'score',view:'map'}}));
const markup = render('');
assert.doesNotMatch(markup,/표본 10|5점 만점|<sup|상세 필터에서/);
assert.match(markup,/가상1과 AI 모델별 통계 보기/);
assert.match(markup,/4.00점.*최고.*2개 문헌.*2.00점.*최저/);
const subclass = render('division=가상1과');
assert.match(subclass,/G06F AI 모델별 통계 보기/);
assert.doesNotMatch(subclass,/최고<|최저</);
console.log('Passed sample field analysis, grouping, filtered notices, model comparison and spreadsheet totals.');
