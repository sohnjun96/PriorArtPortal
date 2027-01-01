// Standalone regression test. Uses an ephemeral local D1 and synthetic sample requests only.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { Miniflare } from 'miniflare';
import { runnerImport } from 'vite';
import { PORTAL_SCHEMA, RESULT_STATS, initPortal } from '../app/lib/portal/schema.ts';

const { module: { monthlyStats, requestPeriod } } = await runnerImport('./app/lib/portal/stats.ts', {
  configFile: false, resolve: { alias: { '@': resolve('.') } },
});
const bureau = '샘플';
const month = '2026-11';
const sandbox = new Miniflare({
  host: '127.0.0.1', modules: true, script: 'export default {}', compatibilityDate: '2026-05-15',
  d1Databases: ['DB'], d1Persist: false, outboundService: () => new Response(null, { status: 503 }),
});

async function seed(db, previous, n) {
  const q = s => db.prepare(s);
  await db.batch([
    q("WITH RECURSIVE seq(i) AS (SELECT CAST(? AS INTEGER) UNION ALL SELECT i+1 FROM seq WHERE i<?) " +
      "INSERT INTO portal_requests SELECT 'R'||i,'examiner-'||(i%100),'샘플','샘플심사과'||(i%5)," +
      "printf('10-2024-%07d',i),'샘플 테스트','[\"H05B 47/10\",\"G06F 1/00\"]','C'||i,'{}','2024-05-01','','[]'," +
      "'{\"models\":[\"chatgpt\",\"claude\"],\"maxCitations\":5}'," +
      "strftime('%Y-%m-%dT%H:%M:%fZ','2026-11-01','+'||(i%25)||' days'),NULL FROM seq").bind(previous+1,n),
    q("INSERT INTO portal_jobs(id,request_id,model,state,assignee,result_id,version) " +
      "SELECT r.id||m.value,r.id,m.value,'delivered','sample-frontier','S'||r.id||m.value,1 " +
      "FROM portal_requests r,json_each(r.policy,'$.models') m WHERE r.rowid>?").bind(previous),
    q("INSERT INTO portal_results SELECT j.result_id,j.id,1,'sample-frontier'," +
      "strftime('%Y-%m-%dT%H:%M:%fZ',r.created,'+12 hours'),r.created,'v1','1','','' " +
      "FROM portal_jobs j JOIN portal_requests r ON j.request_id=r.id WHERE r.rowid>?").bind(previous),
    q("INSERT INTO portal_citations SELECT s.id||p.value,s.id,p.value,'{}','' " +
      "FROM portal_results s,json_each('[1,2,3]') p WHERE s.rowid>?").bind(2*previous),
    q("INSERT INTO portal_evaluations SELECT s.id,'sample-examiner','','2026-11-30T00:00:00.000Z' " +
      "FROM portal_results s WHERE s.rowid>?").bind(2*previous),
    q("INSERT INTO portal_ratings SELECT id,result_id,4,rank=1 FROM portal_citations WHERE rowid>?").bind(6*previous),
  ]);
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
}

async function addAssessments(db) {
  const value = { mode:'after', grade:'partial', novelty:false, requested:'2026-11-01', checked:'2026-12-10T00:00:00.000Z',
    history:[{kind:'notice',date:'2026-12-05',title:'가상 통지',sendNumber:'1111111111'}], selected:['1111111111'],
    models:[{model:'chatgpt',grade:'full',novelty:false},{model:'claude',grade:'none',novelty:false}],
    notices:[{kind:'cited',event:{kind:'notice',date:'2026-12-05',sendNumber:'1111111111'},inventiveStep:true,
      findings:[{kind:'patent',label:'인용발명 1',novelty:false,matches:[{model:'chatgpt',rank:1}]}]}], family:{version:1} };
  await db.prepare("INSERT INTO portal_utilization SELECT id,'after',2,'2026-12-10T00:00:00.000Z',? " +
    "FROM portal_requests WHERE bureau=? AND rowid%2=0").bind(JSON.stringify(value),bureau).run();
}

// Capture the actual batch and D1 counters, without relying on elapsed time.
async function run(db, options = {}, role = 'admin') {
  const query = new URLSearchParams({ bureau, month, ...options });
  assert.deepEqual(query.getAll('bureau'), [bureau]);
  const statements = [];
  let reads = 0;
  const report = await monthlyStats({
    admin: role === 'admin', manager: role !== 'staff', staff: true, bureau, query, allow: allowed => assert.ok(allowed),
    sql: (source, ...args) => ({ source, args }),
    first: (source, ...args) => db.prepare(source).bind(...args).first(),
    all: async (source, ...args) => (await db.prepare(source).bind(...args).all()).results,
    db: { batch: async items => {
      statements.push(...items);
      const results = await db.batch(items.map(({ source, args }) => db.prepare(source).bind(...args)));
      for (const item of results) reads += item.meta.rows_read;
      return results;
    } },
  });
  return { report, statements, reads };
}

async function checkSections(db, options, role) {
  const full = await run(db, options, role);
  const baseline = full.report;
  const results = [{ section: 'full', queries: full.statements.length, reads: full.reads }];
  for (const [section, withDelivery, withNotices] of [
    ['delivery',true,false], ['evaluation',false,false], ['usage',false,true],
    ['summary',false,false], ['model',false,false], ['progress',true,false],
    ['fields',false,true], ['notices',false,true],
  ]) {
    const { report, statements, reads } = await run(db, { ...options, section }, role);
    assert.equal(report.section, section);
    assert.equal('delivery' in report, withDelivery);
    assert.equal('noticeStats' in report, withNotices);
    assert.equal('participation' in report, role !== 'staff' && ['summary','progress'].includes(section));
    for (const key of ['ranks','versions','paired','accounts','divisions']) assert.ok(!(key in report));
    for (const key of ['requests','documents','applications','evaluatedApplications','utilized','jobs','delivery','noticeStats']) {
      if (key in report) assert.deepEqual(report[key], baseline[key], section + ' ' + key);
    }
    for (const key of ['models','bureauPerformance','divisionPerformance','cpcPerformance']) {
      if (!report[key]) continue;
      const expected = baseline[key].map(item => {
        const row = { ...item };
        if (!withDelivery) delete row.delivery;
        if (!withNotices) delete row.notice;
        return row;
      });
      assert.deepEqual(report[key], expected, section + ' ' + key);
    }
    const sources = statements.map(s => s.source).join('\n');
    assert.equal(sources.includes('evidence AS MATERIALIZED'), withNotices);
    assert.equal(sources.includes('delivery_times AS'), withDelivery);
    assert.doesNotMatch(sources, /JOIN portal_ratings |JOIN portal_report_logins |PRAGMA optimize/);
    assert.ok(statements.length < full.statements.length);
    results.push({ section, queries:statements.length, reads });
  }
  return results;
}

async function checkAggregates(db) {
  const diff = await db.batch(['portal_result_stats', 'portal_result_counts'].map((name, i, tables) =>
    db.prepare('SELECT * FROM ' + name + ' EXCEPT SELECT * FROM ' + tables[1-i] + ' LIMIT 1')));
  for (const side of diff) assert.deepEqual(side.results, []);
}

async function checkProject(db) {
  const period = { month:'2028-01', span:'12' };
  const read = async (options = {}) => (await run(db, { section:'summary', ...period, ...options })).report;
  assert.deepEqual((await read()).participation, []);
  assert.deepEqual(requestPeriod(period.month, '2027-02').args,
    ['2027-01-31T15:00:00.000Z','2028-01-31T15:00:00.000Z']);
  // Each request uses a different claim version of the same application.
  // Two AI assignments must never double a person's monthly load.
  const records = [
    ['before',1,'2027-01-31T14:59:59.999Z'], ['a',5,'2027-01-31T15:00:00.000Z'],
    ['b',2,'2027-02-28T14:59:59.999Z'], ['a',5,'2027-02-28T15:00:00.000Z'],
    ['c',6,'2027-03-04T00:00:00.000Z'], ['b',3,'2028-01-31T14:59:59.999Z'],
    ['after',1,'2028-01-31T15:00:00.000Z'], ['cancelled',4,'2027-02-10T00:00:00.000Z'],
  ];
  const insert = db.prepare(`INSERT INTO portal_requests
    VALUES (?,?,?,'샘플참여과',?,'샘플','[]',?,'{}','','','[]','{}',?,?)`);
  await db.batch([
    ...records.flatMap(([owner,n,date],i) => Array.from({length:n}, (_,j) => {
      const id = 'test-' + i + '-' + j;
      return insert.bind(id,owner,bureau,owner,id,date,owner==='cancelled' ? date : null);
    })),
    db.prepare(`INSERT INTO portal_jobs(id,request_id,model,state)
      SELECT r.id||m.value,r.id,m.value,'queued' FROM portal_requests r,json_each('["A","B"]') m
      WHERE r.bureau=? AND r.division='샘플참여과'`).bind(bureau),
  ]);
  const report = await read();
  assert.deepEqual([report.requests,report.applications,report.participants,report.jobs], [21,3,3,42]);
  assert.deepEqual(report.participation, [
    {month:'2027-02',participants:2,newcomers:2,requests:7,reached:1,firstReached:1,distribution:{2:1,5:1}},
    {month:'2027-03',participants:2,newcomers:1,requests:11,reached:2,firstReached:1,distribution:{5:1,6:1}},
    {month:'2028-01',participants:1,newcomers:0,requests:3,reached:0,firstReached:0,distribution:{3:1}},
  ]);
  assert.deepEqual((await read({section:'progress',model:'A'})).participation, report.participation);
  assert.deepEqual((await read({examiner:'a'})).participation.map(r => r.firstReached), [1,0]);
  assert.equal((await read({month:'2027-03',span:'1'})).participation[0].firstReached, 2);
  const trend = await read({ detail:'trend-analysis' });
  assert.equal(trend.baseline, '');
  assert.deepEqual(trend.months.map(row => row.date), ['2027-02','2027-03','2028-01']);

  // The benchmark fills every month up to 1,000 × 5.
  const length = process.argv.includes('--benchmark') ? 12 : 1;
  for (let offset = 0; offset < length; offset++) {
    const date = new Date(Date.UTC(2027,1+offset,2)).toISOString();
    await db.batch([
      db.prepare(`WITH RECURSIVE seq(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM seq WHERE i<4999),
        ids AS (SELECT 'sample-'||?||'-'||i AS id,'u'||(i%1000) AS owner FROM seq)
        INSERT INTO portal_requests SELECT id,owner,?,'샘플규모과',id,'샘플','[]',id,'{}','','','[]','{}',?,NULL FROM ids`)
        .bind(offset,bureau,date),
      db.prepare(`INSERT INTO portal_jobs(id,request_id,model,state)
        SELECT r.id,r.id,'A','queued' FROM portal_requests r WHERE r.bureau=? AND r.created=? AND r.division='샘플규모과'`)
        .bind(bureau,date),
    ]);
  }
  const scale = await read({division:'샘플규모과'});
  assert.deepEqual([scale.requests,scale.participants,scale.participation.length], [length * 5000,1000,length]);
  assert.equal(scale.participation.reduce((n,r) => n + r.firstReached,0), 1000);
  assert.ok(scale.participation.every(r => r.requests===5000 && r.participants===1000 && r.distribution[5]===1000));
  console.log('Passed project participation and monthly loads for', scale.requests, 'sample requests.');
}

try {
  const db = await sandbox.getD1Database('DB');
  const batch = sql => db.batch(sql.map(s => db.prepare(s)));
  await batch([...PORTAL_SCHEMA, 'CREATE TABLE portal_report_logins(user_id TEXT PRIMARY KEY,login_id TEXT)']);
  await seed(db, 0, 100);
  await initPortal(db);
  await checkAggregates(db);
  const n = process.argv.includes('--benchmark') ? 3000 : 500;
  await seed(db, 100, n);
  await checkAggregates(db);
  const before = await run(db);
  assert.equal(before.report.requests, n);
  assert.equal(before.report.documents, n * 6);
  assert.equal(before.report.noticeStats.total.delivered, n);
  const summary = before.statements[0];
  const plan = await db.prepare('EXPLAIN QUERY PLAN ' + summary.source).bind(...summary.args).all();
  assert.ok(plan.results.some(row => /portal_request_(bureau|report) \(bureau=\? AND created>\? AND created<\?\)/.test(row.detail)));
  // A nested scan of all requests per job exceeds this budget even at 500 requests.
  assert.ok(before.reads < 750*n, 'Excess reads in the unassessed report: ' + before.reads);
  await addAssessments(db);
  console.table(await checkSections(db, {}, 'admin'));
  await checkSections(db, { division:'샘플심사과1', model:'claude' }, 'manager');
  await checkSections(db, { model:'chatgpt', cpc:'H05B' }, 'staff');
  const workbook = { section:'progress', export:'1' };
  assert.equal((await run(db, workbook)).report.accounts.length, 100);
  assert.ok(!('accounts' in (await run(db, workbook, 'manager')).report));
  await assert.rejects(run(db, { section:'bad' }), /통계 항목/);
  await assert.rejects(run(db, { examiner:'x', section:'delivery' }, 'manager'));
  await assert.rejects(run(db, { all:'1', section:'usage' }, 'staff'));

  // A rejected submission must roll back trigger writes in the same batch.
  await assert.rejects(batch([
    "UPDATE portal_ratings SET score=1 WHERE citation_id='SR1chatgpt1'",
    'INSERT INTO portal_guard VALUES(0)',
  ]), /portal_stale|CHECK constraint/);
  assert.equal(await db.prepare("SELECT points FROM portal_result_stats WHERE result_id='SR1chatgpt'").first('points'), 12);

  await batch([
    "UPDATE portal_ratings SET score=2,cited=NULL WHERE citation_id='SR1chatgpt1'",
    "UPDATE portal_ratings SET score=3,cited=1 WHERE citation_id='SR1chatgpt2'",
    "DELETE FROM portal_ratings WHERE citation_id='SR1chatgpt3'",
    "DELETE FROM portal_citations WHERE id='SR1chatgpt3'",
    "UPDATE portal_requests SET cancelled=created WHERE id='R2'",
    "UPDATE portal_requests SET created='2026-10-31T14:59:59.999Z' WHERE id='R3'",
    "UPDATE portal_requests SET created='2026-10-31T15:00:00.000Z' WHERE id='R4'",
    "UPDATE portal_requests SET created='2026-11-30T14:59:59.999Z' WHERE id='R5'",
    "UPDATE portal_requests SET created='2026-11-30T15:00:00.000Z' WHERE id='R6'",
  ]);
  await checkAggregates(db);
  const { report } = await run(db);
  assert.equal(report.requests, n-3);
  assert.equal(report.documents, 6*(n-3)-1);
  const model = report.models.find(m => m.model === 'chatgpt');
  assert.deepEqual([model.lower,model.equal,model.higher,model.confirmed,model.cited], [1,1,3*(n-4),3*(n-4)+1,n-3]);
  const single = (await run(db, { month:'2026-10', summary:'1' })).report;
  assert.equal(single.requests, 1);
  assert.equal((await run(db, { month:'2026-12', summary:'1' })).report.requests, 1);
  assert.deepEqual(requestPeriod('2024-02').args, ['2024-01-31T15:00:00.000Z','2024-02-29T15:00:00.000Z']);
  assert.deepEqual(requestPeriod('2027-01','2026-12').args, ['2026-11-30T15:00:00.000Z','2027-01-31T15:00:00.000Z']);
  await batch(RESULT_STATS);
  await checkAggregates(db);
  const rerun = (await run(db)).report;
  assert.deepEqual({ ...rerun, asOf:report.asOf }, report);
  await checkProject(db);
  console.log('Passed D1 backfill, triggers, plan, role filters, sections and KST month boundaries for', n, 'sample requests.');
} finally {
  await sandbox.dispose();
}
