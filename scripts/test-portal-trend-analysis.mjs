import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';
import { currentOperationMonth } from '../app/lib/evaluation.ts';
import { PORTAL_SCHEMA, UTILIZATION_SCHEMA, MANUAL_UTILIZATION, RESULT_STATS } from '../app/lib/portal/schema.ts';

// Use the real report entry point, request filters, score bands and notice predicates.
// Everything here, including the database, is local to this process.
const modules = {};
for (const file of ['common','store','quota','notice-checks','notice-stats','analysis-period','trend-analysis','usage-analysis','stats']) {
  const fileName = 'app/lib/portal/' + file + '.ts';
  const code = ts.transpileModule(readFileSync(fileName, 'utf8'), {
    fileName, compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText;
  const exports = {};
  runInThisContext('(function(require,exports){' + code + '\n})')(id => modules[id] ?? {},exports);
  modules['./' + file] = exports;
}
const { trendRange } = modules['./trend-analysis'];
const { monthOptions, periodLabel } = modules['./analysis-period'];
const january = currentOperationMonth(new Date('2027-01-31T14:59:59.999Z'));
const february = currentOperationMonth(new Date('2027-01-31T15:00:00Z'));
assert.deepEqual(monthOptions(january,'',[]), ['2027-01']);
assert.deepEqual(monthOptions(january,'2027-01',['2028-01','2026-11','2027-02','2026-12','2027-01']),
  ['2027-01','2026-12','2026-11']);
assert.deepEqual(monthOptions(february,'2027-01',[]), ['2027-02','2027-01']);
assert.deepEqual(monthOptions(february,'2027-04',['2027-03']), ['2027-02']);
assert.equal(periodLabel('',1),'전체 기간');
assert.equal(periodLabel(january,1),'2027-01');
assert.equal(trendRange('2028-01',12,null).label,'2027-02 ~ 2028-01');
assert.equal(trendRange('2027-02',1,null).baseline,'');
assert.equal(trendRange('2027-03',1,null).baseline,'2027-02');
assert.equal(trendRange('2027-04',3,null).baseline,'');
assert.equal(trendRange('2027-07',3,null).baseline,'2027-02 ~ 2027-04');
assert.equal(trendRange('2027-07',3,'year').baseline,'');
assert.equal(trendRange('2028-01',12,null).start,'2027-02');
assert.equal(trendRange('2028-01',12,null).baseline,'');
assert.deepEqual(trendRange('2026-02',3,null), {
  month:'2026-02',current:'2025-12',previous:'2025-09',end:'2025-11',history:'2025-03',start:'2025-03',
  label:'2025-12 ~ 2026-02',baseline:'2025-09 ~ 2025-11',
});
assert.deepEqual(trendRange('2026-02',3,'year'), {
  month:'2026-02',current:'2025-12',previous:'2024-12',end:'2025-02',history:'2025-03',start:'2024-12',
  label:'2025-12 ~ 2026-02',baseline:'2024-12 ~ 2025-02',
});
assert.equal(trendRange('2026-02',12,null).start,'2024-03');
assert.deepEqual(trendRange('',1,null), {
  month:'',current:'',previous:'',end:'',history:'',start:'',label:'전체 기간',baseline:'',
});

const db = new DatabaseSync(':memory:');
for (const statement of [...PORTAL_SCHEMA,...UTILIZATION_SCHEMA,...MANUAL_UTILIZATION,...RESULT_STATS]) db.exec(statement);
const month = '2026-02';
const bureau = '샘플';
const run = (sql,...args) => db.prepare(sql).run(...args);
function read(detail, filters={}) {
  const query = new URLSearchParams({bureau,detail,month,...filters});
  assert.deepEqual(query.getAll('bureau'),[bureau]);
  return modules['./stats'].monthlyStats({
    query,bureau,staff:true,manager:true,admin:false,actor:{via:'session'},
    allow: ok=>assert(ok,'forbidden'),
    all: (sql,...args)=>db.prepare(sql).all(...args).map(row=>({...row})),
  });
}

// Each model has a list of [score,cited] pairs, null for an unreviewed delivery.
function add(id,created,models,grade,options={}) {
  const {division='샘플2과',codes=['H04L'],hits=0,total=2,manual,grant,stale,sameDay,cancelled} = options;
  run(`INSERT INTO portal_requests
    (id,owner,bureau,division,number,title,cpc,claim_id,claims,reference_date,notes,targets,policy,created,cancelled)
    VALUES (?,'sample',?,?,?,'가상 사례',?,?,'{}','','','[]','{}',?,?)`,
    id,bureau,division,id,JSON.stringify(codes),id,created,cancelled ? created : null);
  const at = '2026-04-01';
  for (const [model,scores] of Object.entries(models)) {
    const key = id + '-' + model;
    run("INSERT INTO portal_jobs (id,request_id,model,state,result_id,version) VALUES (?,?,?,'delivered',?,1)",key,id,model,key);
    run("INSERT INTO portal_results VALUES (?,?,1,'sample',?,?,'v1','p1','','')",key,key,at,at);
    if (scores === null) continue;
    run("INSERT INTO portal_evaluations VALUES (?,'sample','',?)",key,at);
    scores.forEach(([score,cited],i)=>{
      const doc = key+'-'+i;
      run("INSERT INTO portal_citations VALUES (?,?,?,'{}','')",doc,key,i+1);
      run('INSERT INTO portal_ratings VALUES (?,?,?,?)',doc,key,score,cited);
    });
  }
  const requested = new Date(Date.parse(created)+9*3600000).toISOString().slice(0,10);
  const history = [{kind:grant ? 'grant':'notice',date:sameDay ? requested : at,sendNumber:'1',title:'샘플'}];
  const assessments = Object.keys(models).map(model => ({
    model,grade:options.grades?.[model] ?? grade,matched:options.matches?.[model] ?? hits,
  }));
  const revision = assessments.length;
  const assessment = {requested,grade,matched:hits,total,history,notices:[],models:assessments};
  run("INSERT INTO portal_utilization VALUES (?,'after',?,?,?)",id,stale ? revision-1 : revision,at,JSON.stringify(assessment));
  if (manual) run("INSERT INTO portal_manual_utilization VALUES (?,?,'m1',?,'sample',?)",
    id,revision,at,JSON.stringify({grade:'partial',models:[{model:'A',grade:'partial'},{model:'B',grade:'none'}]}));
}

const first = {division:'샘플1과'};
add('multi','2026-01-31T15:00:00Z',{A:[[5,1],[4,null]],B:[[3,0]]},'partial',{
  ...first,codes:['?','g 06f 1','G06F 2','H04L'],hits:2,total:4,grades:{A:'none'},matches:{A:0},
});
add('none','2026-02-02',{A:[[3,0]]},'none',first);
add('manual','2026-02-08',{A:[[5,1]],B:[[2,0]]},'none',{...first,codes:['G06F'],manual:true,total:7});
add('grant','2026-02-09',{A:[[2,0]]},'full',{codes:['?'],grant:true,hits:5,total:5});
add('unfinished','2026-02-10',{A:[[1,0]],B:null},'none',{total:3});
add('empty','2026-02-11',{A:[]},'full',{hits:1,total:1});
add('stale','2026-02-12',{A:[[4,1]]},'full',{stale:true,hits:2});
add('same-day','2026-02-13',{A:[[4,null]]},'full',{sameDay:true,hits:2});
add('invalid','2026-02-14',{A:[[2,0]]},'partial',{hits:5,total:3});
add('review','2026-02-15',{A:[[4,null]]},'review');
add('excluded','2026-02-15',{A:[[5,1]]},'full',{cancelled:true,hits:2});
add('previous','2026-01-31T14:59:59Z',{A:[[5,1]]},'none');
add('year','2025-02-12',{A:[[4,1]]},'partial',{hits:1});
add('history','2025-03-01',{A:[[3,0]]},'none');
add('future','2026-03-01',{A:[[1,0]]},'none');

const sample = (points,ratings,confirmed,cited,decided,used) => ({points,ratings,confirmed,cited,decided,used});
const trend = await read('trend-analysis');
assert.deepEqual(trend.current,sample(39,12,9,3,7,5));
assert.deepEqual(trend.previous,sample(5,1,1,1,1,0));
assert.deepEqual(trend.divisions.map(d=>[d.division,d.current]),[
  ['샘플1과',sample(22,6,5,2,3,2)],['샘플2과',sample(17,6,4,1,4,3)],
]);
// Only the first valid subclass contributes. A repeated code and a secondary
// subclass must not multiply documents or verdicts in this additive series.
assert.deepEqual(trend.cpcs.map(c=>[c.cpc,c.current]),[
  ['G06F',sample(19,5,4,2,2,2)],['H04L',sample(18,6,4,1,4,2)],['미분류',sample(2,1,1,0,1,1)],
]);
assert.deepEqual(trend.months.map(p=>p.date),['2025-03','2026-01','2026-02']);
assert.deepEqual(trend.months.at(-1),{date:month,...trend.current});
// Saturday and Sunday belong to different KST months and the same Monday-based week.
assert.deepEqual(trend.weeks.find(p=>p.date==='2026-01-26'),{date:'2026-01-26',...sample(17,4,3,2,2,1)});
const year = await read('trend-analysis',{compare:'year'});
assert.deepEqual(year.previous,sample(4,1,1,1,1,1));
assert.deepEqual(year.current,trend.current);
assert.deepEqual(year.months,trend.months);
const three = await read('trend-analysis',{span:'3',compare:'year'});
assert.deepEqual(three.current,sample(44,13,10,4,8,5));
assert.deepEqual(three.previous,year.previous);
const all = await read('trend-analysis',{month:''});
assert.deepEqual(all.current,sample(52,16,13,5,11,6));
assert.deepEqual(all.previous,sample(0,0,0,0,0,0));
assert.deepEqual((await read('trend-analysis',{division:first.division,model:'A'})).current,sample(17,4,3,2,3,1));
await assert.rejects(read('trend-analysis',{span:'2'}),/기간/);

const {bands} = await read('usage-analysis');
const summary = rows=>rows.map(b=>[b.band,b.delivered,b.started,b.full,b.partial,b.none,b.unresolved,b.matches,b.references]);
assert.deepEqual(summary(bands),[
  ['high',4,3,0,1,0,2,2,4],  // Includes 4.00 and stale/undecided notices, excludes same-day starts.
  ['middle',2,2,0,1,1,0,0,2], // Includes 3.00. A manual decision contributes no match sample.
  ['low',2,2,1,1,0,0,0,0], // Grant and invalid overlap count contribute no references.
  ['pending',2,2,1,0,1,0,1,4], // One incomplete model or no score at all.
]);
assert.equal(bands[2].directGrant,1);
assert.equal(bands.reduce((n,b)=>n+b.full+b.partial+b.none,0),trend.current.decided);
assert.equal(bands.reduce((n,b)=>n+b.full+b.partial,0),trend.current.used);
const single = await read('usage-analysis',{division:first.division,model:'A'});
assert.deepEqual(summary(single.bands),[
  ['high',2,2,0,1,1,0,0,4],['middle',1,1,0,0,1,0,0,2],
]);
for (const band of bands) {
  for (const reason of ['classified','used','full','partial','none']) {
    const {items} = await read('notice-cases',{scoreBand:band.band,reason});
    const used = band.full+band.partial;
    assert.equal(items.length,reason==='classified' ? used+band.none : reason==='used' ? used : band[reason]);
    assert.equal(new Set(items.map(item=>item.applicationNumber)).size,items.length);
  }
}
const {items} = await read('notice-cases',{scoreBand:'middle',reason:'partial'});
assert.equal(items[0].applicationNumber,'manual');
assert.equal(items[0].manual,1);
await assert.rejects(read('notice-cases',{scoreBand:'other'}),/구간/);
db.close();

modules['@/app/lib/portal/analysis-period'] = modules['./analysis-period'];
modules['@/app/lib/evaluation'] = { currentOperationMonth };
for (const file of ['statistics-report','trend-report','participation-report']) {
  const source=readFileSync('app/portal/'+file+'.ts','utf8');
  const output=ts.transpileModule(source,{ compilerOptions:{ module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022 } }).outputText;
  const exports={};
  runInThisContext('(function(require,exports){'+output+'\n})')(id=>modules[id]??{},exports);
  modules['./'+file]=exports;
}
const {groupTable,trendTables}=modules['./trend-report'];
const group = (division,n,y,p,x) => ({
  bureau,division,cpc:'',current:sample(0,0,0,0,n,y),previous:sample(0,0,0,0,p,x),
});
const mix={ label:'2027-03',baseline:'2027-02',divisions:[
  group('샘플1과',50,41,100,80),group('샘플2과',30,0,0,0),group('샘플3과',0,0,40,16),
]};
const table=groupTable(mix,'divisions','usage',false);
assert.deepEqual(table.columns,['심사과','2027-02','2027-03','증감']);
assert.deepEqual(table.rows,[
  ['샘플1과','80.0% (80 / 100건)','82.0% (41 / 50건)','+2.0%p'],
  ['샘플2과','—','0.0% (0 / 30건)','—'],
]);
assert.ok(table.rows.every(r => table.modelGroups.has(r)));
const disjoint=groupTable({...mix,divisions:mix.divisions.slice(1)},'divisions','usage',false);
assert.deepEqual(disjoint.columns,['심사과','2027-03']);
assert.deepEqual(disjoint.rows,[['샘플2과','0.0% (0 / 30건)']]);
assert.deepEqual(groupTable({...mix,baseline:''},'divisions','usage',false).columns,['심사과','2027-03']);
const sheets=trendTables(trend,true);
assert.ok(sheets.every(t=>t.rows.every(r=>r.length===t.columns.length)));
assert.equal(new Set(sheets.map(s=>s.name)).size,sheets.length);
assert.doesNotMatch(JSON.stringify(sheets),/고정|비중|보정|기여도|전년 동기|건\)\*/);
const {participationReport,distributionTable}=modules['./participation-report'];
const stats={month:'2028-01',asOf:'2027-04-30T15:00:00Z',requests:16,participants:3,participation:[
  {month:'2027-02',participants:2,newcomers:2,requests:6,distribution:{1:1,5:1}},
  {month:'2027-04',participants:2,newcomers:1,requests:10,distribution:{5:2}},
]};
const projectReport=participationReport(stats,12);
assert.deepEqual(projectReport.summary.rows, [['참여 심사관(명)',3],['접수 의뢰(건)',16],['참여자 1인당 월평균(건)',4]]);
assert.equal(projectReport.perPerson,4);
assert.doesNotMatch(JSON.stringify(projectReport),/예상|한도|이상|예정|참여율|계획/);
assert.deepEqual(projectReport.monthly.rows[1],['2027-03',0,0,2,0,6,'—']);
assert.deepEqual(projectReport.monthly.rows[2],['2027-04',2,1,3,10,16,5]);
assert.equal(projectReport.monthly.rows[3][1],0);
assert.equal(projectReport.monthly.rows.length,4);
assert.equal(participationReport({...stats,month:''},1).monthly.rows.length,2);
const distribution=distributionTable(stats);
assert.deepEqual(distribution.counts,[1,5]);
assert.deepEqual(distribution.rows,[['1건',1,'25.0%'],['5건',3,'75.0%']]);
assert.deepEqual(distributionTable(stats,'2027-04').rows,[['5건',2,'100.0%']]);
assert.equal(distribution.total[1],4);
assert.ok([distribution,projectReport.summary,projectReport.monthly].every(t=>t.rows.every(r=>r.length===t.columns.length)));
console.log('Passed sample trend periods, KST boundaries, document and request totals, usage bands and notice lists.');
