import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { PORTAL_SCHEMA } from '../app/lib/portal/schema.ts';
import { deliveryAnalysis } from '../app/lib/portal/delivery-analysis.ts';

// All data lives in this process. A fixed clock tests the inclusive boundaries
// without sleeping or relying on the date the suite runs.
const db = new DatabaseSync(':memory:');
for (const sql of PORTAL_SCHEMA) db.exec(sql);
const day = 86400000;
const asOf = '2026-03-01T00:00:00.000Z';
const base = `WITH jobs AS (
  SELECT r.id AS request_id,r.owner,r.number FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id
  WHERE r.bureau=? AND r.cancelled IS NULL AND j.model=?
)`;
const read = model => deliveryAnalysis({first:(sql,...args) => db.prepare(sql).get(...args)}, base, ['샘플',model], asOf);

// Milestones are offsets in days from each request. Model filters can select
// the request but never hide outstanding work on another assigned model.
function request(id, owner, age, models, {number=id, unknown=false, cancelled=false}={}) {
  const at = days => new Date(Date.parse(asOf) + Math.round((days-age)*day)).toISOString();
  db.prepare(`INSERT INTO portal_requests
    (id,owner,bureau,division,number,title,cpc,claim_id,claims,reference_date,notes,targets,policy,created,cancelled)
    VALUES (?,?,'샘플','샘플심사과',?,'테스트','[]',?,'{}','','','[]',?,?,?)`)
    .run(id,owner,number,id,unknown ? '{"createdBasis":"selectionDeadline"}' : '{}',at(0),cancelled ? at(1) : null);
  for (const [model,[delivered,evaluated,revised]] of Object.entries(models)) {
    const job = id + '-' + model;
    const deliveries = [delivered,revised].filter(time => time !== undefined);
    const current = deliveries.length ? job + '-v' + deliveries.length : null;
    db.prepare('INSERT INTO portal_jobs(id,request_id,model,state,result_id,version) VALUES(?,?,?,?,?,?)')
      .run(job,id,model,current ? 'delivered' : 'queued',current,deliveries.length);
    deliveries.forEach((time,i) => db.prepare(`INSERT INTO portal_results
      (id,job_id,version,author,delivered,searched,model_version,method_version,overall_md,shortfall)
      VALUES (?,?,?,'sample',?,?,'1','1','','')`).run(job+'-v'+(i+1),job,i+1,at(time),at(time)));
    if (evaluated !== undefined) db.prepare("INSERT INTO portal_evaluations VALUES(?,?,'',?)").run(current,owner,at(evaluated));
  }
}

request('original','examiner-a',45,{a:[2,12,10],b:[4,6]},{number:'10-2025-0000001'});
request('repeat','examiner-a',41,{a:[3,10]},{number:'10 2025 0000001'});
request('partial','examiner-b',30,{a:[2,3],b:[]});
request('pending','examiner-b',14,{a:[2,3],b:[7]});
request('exact','examiner-c',7,{a:[2,7]});
request('young','examiner-c',7-1/day,{a:[1,1]});
request('late','examiner-c',28,{a:[8,15]});
request('unknown','examiner-c',35,{a:[]},{unknown:true});
request('cancelled','examiner-d',30,{a:[]},{cancelled:true});
const result = await read('a');
assert.equal(result.excluded,1);
assert.deepEqual(result.deadlines,[
  {days:7,eligible:5,delivered:3,evaluated:1},
  {days:14,eligible:4,delivered:3,evaluated:1},
  {days:30,eligible:2,delivered:1,evaluated:1},
]);
assert.deepEqual(result.waiting,[
  {stage:'delivery',count:2,days7:1,days14:1,days30:1,unknown:1,oldestHours:30*24},
  {stage:'evaluation',count:1,days7:1,days14:0,days30:0,unknown:0,oldestHours:7*24},
]);
assert.deepEqual(result.durations,[
  {stage:'delivery',timed:5,medianHours:7*24,p90Hours:8*24},
  {stage:'evaluation',timed:4,medianHours:6*24,p90Hours:7*24},
  {stage:'overall',timed:4,medianHours:10.5*24,p90Hours:15*24},
]);
assert.deepEqual(result.examiners,{one:1,twoToFour:2,fiveToNine:0,tenPlus:0});
assert.doesNotMatch(JSON.stringify(result),/examiner-|0000001/);

for (let i=0;i<10;i++) request('series'+i,'examiner-x',32,{series:[i]});
const series = await read('series');
assert.deepEqual(series.durations[0],{stage:'delivery',timed:10,medianHours:4.5*24,p90Hours:8*24});
assert.equal(series.examiners.tenPlus,1);
assert.deepEqual(series.durations[1],{stage:'evaluation',timed:0,medianHours:null,p90Hours:null});
request('negative','examiner-z',40,{invalid:[2],other:[-1]});
const invalid = await read('invalid');
assert.equal(invalid.excluded,1);
assert.equal(invalid.durations[0].timed,0);
const empty = await read('absent');
assert.ok(empty.deadlines.every(row => row.eligible===0 && row.delivered===0 && row.evaluated===0));
assert.ok(empty.waiting.every(row => row.count===0 && row.oldestHours===null));
assert.ok(empty.durations.every(row => row.timed===0 && row.medianHours===null && row.p90Hours===null));
db.close();
console.log('Passed sample delivery deadlines, durations, pending stages, examiner distribution and filtered multi-model requests.');
