import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import * as tanstack from '@tanstack/react-table';
import { Miniflare } from 'miniflare';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsxRuntime from 'react/jsx-runtime';
import ts from 'typescript';
import { deliverySql } from './portal-delivery-demo.mjs';

// Run the same prompt controls and report formatter as the portal, without a browser.
async function loadModule(file, resolve) {
  const compiled = ts.transpileModule(await readFile(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  runInThisContext('(function(require,exports){' + compiled + '\n})')(resolve, exports);
  return exports;
}
const { setPromptActive } = await loadModule('app/lib/portal/prompts.ts');
const { statsQuery } = await loadModule('app/portal/statistics-filters.tsx', () => ({}));
const { quotaPeriod } = await loadModule('app/lib/portal/quota.ts');
assert.deepEqual(quotaPeriod(Date.parse('2024-02-29T14:59:59.999Z')), {
  start:'2024-01-31T15:00:00.000Z', end:'2024-02-29T15:00:00.000Z',
});
assert.deepEqual(quotaPeriod(Date.parse('2024-12-31T15:00:00.000Z')), {
  start:'2024-12-31T15:00:00.000Z', end:'2025-01-31T15:00:00.000Z',
});
const tableSorting = await loadModule('app/portal/table-sorting.ts', id => {
  assert.equal(id, '@tanstack/react-table');
  return tanstack;
});
const report = await loadModule('app/portal/statistics-report.ts', id => {
  if (id === './table-sorting') return tableSorting;
  assert.equal(id, './common');
  return { modelText: String, numberText: String, timeText: String };
});

function sortedGrid(options, id, desc) {
  let sorted;
  function Probe() {
    const grid = tanstack.useTable({
      ...options, initialState: { sorting: [{ id, desc }] },
    });
    sorted = grid.getRowModel().rows;
    return null;
  }
  renderToStaticMarkup(jsxRuntime.jsx(Probe, {}));
  return sorted;
}

function sortRows(rows, { index, direction }) {
  const options = report.gridOptions({ rows, columns: rows[0].map((_, i) => String(i)) });
  return sortedGrid(options, String(index), direction === 'descending').map(row => row.original);
}

// Numbered navigation is shared by the work lists, admin records and report details.
{
  const { Pager, detailPages } = await loadModule('app/portal/pager.tsx', id => {
    assert.equal(id, 'react/jsx-runtime');
    return jsxRuntime;
  });
  const render = (page, pages) => renderToStaticMarkup(jsxRuntime.jsx(Pager, { label: '의뢰 목록', page, pages }));
  const labels = (page, pages) => render(page, pages).replace(/<[^>]*>/g, ' ').trim().replace(/\s+/g, ' ');
  assert.equal(render(1, 0), '');
  assert.equal(render(1, 1), '');
  assert.equal(labels(1, 10), '1 2 3 4 5 6 7 8 9 10');
  assert.equal(labels(10, 23), '1 2 3 4 5 6 7 8 9 10 다음');
  assert.equal(labels(11, 23), '이전 11 12 13 14 15 16 17 18 19 20 다음');
  assert.equal(labels(23, 23), '이전 21 22 23');
  assert.match(render(17, 23), /aria-current="page"[^>]*>17<\/button>/);
  assert.equal(detailPages(643, {page:1, items:Array(30), hasMore:true}), 22);
  assert.equal(detailPages(643, {page:22, items:Array(13), hasMore:false}), 22);
  console.log('Passed ten-page groups, current page, last partial group and report page counts.');
}

// Switching the overview must replace all rows even when visible labels collide.
{
  const key = report.performanceRowKey;
  const ids = [
    key('model', { model: 'chatgpt', name: 'ChatGPT' }),
    key('model', { model: 'ChatGPT', name: 'ChatGPT' }),
    key('bureau', { bureau: 'ChatGPT', name: 'ChatGPT' }),
    ...['A', 'B'].map(bureau => key('division', {
      bureau, name: '샘플심사과', modelGroup: { kind: 'division', bureau, division: '샘플심사과' },
    })),
  ];
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(key('model', { model: 'chatgpt', name: 'chatgpt' }), ids[0]);
}

// Sort overview percentages by their original denominators and keep unknowns last.
{
  const rows = [
    { model: 'chatgpt', name: 'ChatGPT', ratings: 10, higher: 0, cited: 0, confirmed: 0, avgScore: 2,
      notice: { started: 10, full: 4, partial: 2, none: 4 } },
    { model: 'ChatGPT', name: 'ChatGPT', ratings: 2, higher: 1, cited: 0, confirmed: 2, avgScore: 3,
      notice: { started: 3, full: 1, partial: 0, none: 0 } },
    { model: 'C', name: 'C', ratings: 0, higher: 0, cited: 0, confirmed: 0, avgScore: null },
  ];
  const order = (section, id, desc = true) => {
    const sorted = sortedGrid(report.performanceGridOptions(rows, 'model', section), id, desc);
    assert.equal(new Set(sorted.map(row => row.id)).size, rows.length);
    return sorted.map(row => row.original.model);
  };
  assert.deepEqual(order('evaluation', 'higher'), ['ChatGPT', 'chatgpt', 'C']);
  assert.deepEqual(order('evaluation', 'score', false), ['chatgpt', 'ChatGPT', 'C']);
  assert.equal(order('evaluation', 'citation')[0], 'ChatGPT');
  assert.equal(report.qualityMetric({row:rows[0], metric:'citation'}).sample, '미확정 10건');
  assert.equal(report.qualityMetric({row:rows[1], metric:'score'}).value, '3.00점');
  const scope = report.performanceScope(rows[0], 'month=2026-09&modelVersion=v2&promptVersion=v3');
  assert.match(scope.caption, /2026년 9월 · 모델 v2 · 프롬프트 v3/);
  assert.deepEqual([[4,5], [3], [2,1], [5], [2,4]].map(report.scoreSelectionLabel),
    ['우수', '보통', '미흡', '5점 문헌', '선택 문헌']);
  assert.deepEqual(order('usage', 'full'), ['ChatGPT', 'chatgpt', 'C']);
  assert.deepEqual(order('usage', 'partial', false), ['ChatGPT', 'chatgpt', 'C']);
  assert.deepEqual(order('usage', 'started'), ['chatgpt', 'ChatGPT', 'C']);
}

// Check the dashboard with tied, missing and zero values as well as different sample sizes.
{
  const rows = [['V2','—'],['V10','9.8%'],['V1','90.0%'],['V3','10.2%'],['V4','0.0%']];
  const sort = (index, direction) => sortRows(rows, {index,direction}).map(row=>row[0]);
  assert.deepEqual(sort(1,'descending'), ['V1','V3','V10','V4','V2']);
  assert.deepEqual(sort(1,'ascending'), ['V4','V10','V3','V1','V2']);
  assert.deepEqual(sort(0,'ascending'), ['V1','V2','V3','V4','V10']);
  assert.equal(rows[0][0], 'V2');
  const models = [
    {model:'A',evaluated:0,points:0,cited:0,confirmed:0,avgScore:null,ratings:0,delivered:1,jobs:2,higher:0,equal:0,lower:0},
    {model:'B',evaluated:3,points:8,cited:0,confirmed:2,avgScore:2,ratings:4,delivered:3,jobs:3,higher:0,equal:1,lower:3},
    {model:'C',evaluated:3,points:20,cited:3,confirmed:4,avgScore:4,ratings:5,delivered:3,jobs:5,higher:5,equal:0,lower:0},
  ];
  const table = report.performanceTable({models,noticeStats:{models:[]}},false,'model');
  assert.deepEqual(table.rows.map(row=>row.slice(6,9)), [['—',0,'—'],['0.0%',4,'2.00점'],['75.0%',5,'4.00점']]);
  assert.deepEqual(table.total.slice(6,9), ['50.0%',9,'3.11점']);
  assert.deepEqual(table.rows[0].slice(9,12), ['—','—','—']);
  assert.deepEqual(table.rows[1].slice(9,12), ['0 (0.0%)','1 (25.0%)','3 (75.0%)']);
  assert.deepEqual(table.total.slice(9,12), ['5 (55.6%)','1 (11.1%)','3 (33.3%)']);
  assert.deepEqual(table.rows[0].slice(17,20), ['—','—','—']);
  const {evaluation, distribution, usage} = report.detailTables({models,noticeStats:{models:[]}},false,'model');
  assert.equal(evaluation.name, 'AI 모델별 납품 현황');
  assert.deepEqual(evaluation.columns, ['AI 모델','조사 의뢰','납품 완료','납품 대기','납품률','최근 중앙값','평균 기간','1인당 의뢰','평가 완료','평가율']);
  assert.deepEqual(distribution.columns.slice(1,4), ['평가 문헌','인용률','인용 / 확정 문헌']);
  assert.deepEqual(distribution.rows[0], ['A',0,'—','—','—','—','—','—']);
  assert.deepEqual(distribution.rows[1], ['B',4,'0.0%','0 / 2','0.0% (0건)','25.0% (1건)','75.0% (3건)','2.00점']);
  assert.deepEqual(distribution.total, ['전체',9,'50.0%','3 / 6','55.6% (5건)','11.1% (1건)','33.3% (3건)','3.11점']);
  assert.deepEqual(usage.rows[0].slice(2,5), ['—','—','—']);
  const shares = [['A','—'],['B','10.2% (1,020건)'],['C','60.0% (3건)'],['D','10.2% (5건)']];
  assert.deepEqual(report.rateParts(shares[1][1]), {value:'10.2%', sample:'1,020건'});
  assert.equal(report.rateParts('—'), undefined);
  assert.deepEqual(sortRows(shares,{index:1,direction:'descending'}).map(row=>row[0]), ['C','B','D','A']);
  assert.deepEqual(sortRows(shares,{index:1,direction:'ascending'}).map(row=>row[0]), ['B','D','C','A']);
  assert.equal(report.classified({full:0,partial:0,none:0,unresolved:3,started:3}),0);

  // Each series and its table cover the same subclasses, including measured zeros.
  const cpcPerformance = [
    {...models[0], cpc4:'A01B', notice:{full:0,partial:0,none:0,unresolved:1}},
    {...models[1], cpc4:'B02C', notice:{full:0,partial:0,none:2}},
    {...models[2], cpc4:'C03D', notice:{full:1,partial:1,none:1,unresolved:4}},
    {...models[1], cpc4:'D04E', confirmed:0},
    {...models[2], cpc4:'미분류'},
  ];
  const [scores, citations, used] = report.cpcMetrics({models, cpcPerformance, noticeStats:{}});
  assert.deepEqual(scores.points.map(b=>[b.cpc4,b.value]), [['C03D','4.00점'],['B02C','2.00점'],['D04E','2.00점']]);
  assert.deepEqual(citations.points.map(b=>[b.cpc4,b.value]), [['C03D','75.0%'],['B02C','0.0%']]);
  assert.deepEqual(used.points.map(b=>[b.cpc4,b.value]), [['C03D','66.7%'],['B02C','0.0%']]);
  assert.equal(used.table.rows[0][1], '66.7% (2건)');
  for (const metric of [scores,citations,used]) {
    assert.deepEqual(metric.table.rows.map(row=>row[0]),metric.points.map(b=>b.cpc4));
    assert.ok(metric.points.every(b=>b.fraction>=0 && b.fraction<=1));
  }
  const grouped = report.cpcChartGroups([scores,citations,used]);
  assert.deepEqual(grouped.map(g=>g.cpc4), ['B02C','C03D','D04E']);
  assert.deepEqual(grouped[0].points.map(b=>b.value), ['2.00점','0.0%','0.0%']);
  assert.deepEqual(grouped[1].points.map(b=>b.fraction), [4/5,3/4,2/3]);
  assert.deepEqual(grouped[2].points.map(b=>b.key), ['score']);
  assert.deepEqual(report.cpcChartGroups([]), []);
  // Zero is a point on the baseline, and an absent metric breaks the line.
  assert.deepEqual(report.cpcSeries(grouped,'score'), [2,4,2]);
  assert.deepEqual(report.cpcSeries([grouped[0],grouped[2],grouped[1]],'citation'), [0,null,75]);
  assert.deepEqual(report.cpcSeries(grouped,'usage'), [0,2/3*100,null]);
}

function checkReport(stats) {
  const screen = report.reportTables(stats, false, 'screen');
  const full = report.reportTables(stats, false);
  assert.deepEqual(screen.groups.total, ['전체', 10, 10, 3, 7, '70.0%']);
  assert.deepEqual(screen.accounts.total, ['전체', '5명', 10, 10, 3, 7, '70.0%']);
  assert.deepEqual(screen.performance.total, ['전체', '85.7%', '55.6%', '3.43점', '6 / 7', '10 / 18', 21]);
  assert.deepEqual(full.performance.total, ['전체', 30, 10, '55.6%', '85.7%']);
  assert.equal(full.models.columns.length, 11);
  for (const [index,row] of screen.versions.rows.entries()) {
    const model = screen.performance.rows.find(m => m[0] === row[0]);
    assert.deepEqual(row.slice(3,6), model.slice(1,4));
    assert.deepEqual(full.versions.rows[index].slice(-2), row.slice(3,5));
  }
  assert.deepEqual(full.ranks.rows[0].slice(-2), screen.ranks.rows[0].slice(1,3));
  assert.equal(stats.versions.reduce((sum, v) => sum + v.utilized, 0), 6);
  const empty = report.reportTables({...stats, complete:0, utilized:0, models:[]},false,'screen');
  assert.deepEqual(empty.performance.total, ['전체','—','—','—','—','—',0]);
  assert.deepEqual(screen.distribution.total, ['전체', '47.6% (10건)', '33.3% (7건)', '19.0% (4건)', '3.43점']);
  assert.deepEqual(screen.notices.total,['AI 전체',0,...Array(8).fill('—'),0]);
  assert.equal(full.distribution.total[1], '10 (47.6%)');
  assert.deepEqual(full.accounts.total.slice(2),[10,10,3,7,'70.0%',10,10,7]);
  const exported = report.exportTables(stats, false);
  for (const name of ['일별 의뢰·납품','AI 모델별 납품 현황','심사과별 납품 현황','CPC 서브클래스별 납품 현황','심사국별 납품 현황','AI 종류별 성과','심사과별 성과','CPC 서브클래스별 성과','심사국별 성과']) {
    assert.ok(exported.some(table => table.name===name));
  }
  assert.ok(exported.every(table => !table.columns.includes('출원번호')));
  const detailed = ['model','division'].flatMap(key => Object.values(report.detailTables(stats,false,key)));
  detailed.push(...report.cpcMetrics(stats).map(metric=>metric.table));
  for (const table of [...Object.values(screen), ...exported, ...detailed]) {
    for (const row of report.tableRows(table)) assert.equal(row.length, table.columns.length, table.name);
  }
  console.log('Passed compact statistics, weighted scores, citation denominators and full export columns.');
}

async function checkNoticeStats(admin, items, db) {
  const path = rootPath + '/stats/monthly';
  const scenarios = {
    chatgpt: ['sequence','grant','none','before','pending'],
    claude: ['defect','refusal','latestOnly','sameDay'],
  };
  for (const [model,examples] of Object.entries(scenarios)) {
    const jobs = items.filter(item=>item.jobs[0].model===model);
    for (const [index,example] of examples.entries()) {
      const url=rootPath + '/requests/' + jobs[index].requestId + '/utilization?mode=';
      if (example==='latestOnly') await admin(url+'latest','POST',{example:'grant'});
      else await admin(url+'after','POST',{example});
      if (example==='sequence') await admin(url+'latest','POST',{example});
    }
  }
  const byUsage = async query => (await admin(cases + '?includeDemo=1&utilization=' + query)).items.map(r => r.requestId);
  const ids = (...indices) => indices.map(i => items[i].requestId);
  assert.deepEqual(await byUsage('full'),ids(3,4,7)); // Includes the latest-only grant.
  assert.deepEqual(await byUsage('review,none,pending'),ids(5,6,8));
  assert.deepEqual(await byUsage('pending&utilization=none&utilization=pending'),ids(5,8));
  assert.deepEqual(await byUsage('unchecked'),ids(9));
  assert.deepEqual(await byUsage('&sort=utilization&order=asc'),ids(3,4,7,5,8,6,9,0,1,2));
  assert.deepEqual(await byUsage('full,none,pending&sort=utilization&order=desc'),ids(8,5,3,4,7));
  assert.deepEqual(await byUsage('partial,full&state=waiting'),[]);
  assert.deepEqual(await byUsage('full,none&state=evaluated&model=claude'),ids(4));
  assert.deepEqual(await byUsage('full,none&q=' + items[5].applicationNumber),ids(5));
  assert.equal((await admin(cases + '?utilization=full')).total,0);
  for (const invalid of ['constructor','full,unknown']) await admin(cases + '?utilization=' + invalid,'GET',undefined,400);
  const stats = await admin(path);
  const {total,models} = stats.noticeStats;
  const divisions = stats.divisionPerformance;
  assert.equal(divisions.length,4);
  for (const key of ['requests','delivered','evaluated']) {
    assert.equal(divisions.reduce((sum,row)=>sum+row[key],0),stats[key]);
  }
  for (const key of ['ratings','confirmed','cited','higher','equal','lower','points']) {
    assert.equal(divisions.reduce((sum,row)=>sum+row[key],0),report.scoreTotals(stats.models)[key]);
  }
  for (const row of divisions) {
    const single = await admin(path+'?division='+encodeURIComponent(row.division));
    assert.deepEqual(row.notice,single.noticeStats.total);
    const ratings = report.scoreTotals(single.models);
    assert.equal(row.higher + row.equal + row.lower, row.ratings);
    for (const {key} of report.scoreBands) assert.equal(row[key],ratings[key]);
    assert.equal(row.avgScore,ratings.ratings ? Number((ratings.points/ratings.ratings).toFixed(2)) : null);
  }
  const sheet = report.performanceTable(stats,false,'division');
  assert.equal(sheet.rows.length,4);
  const divisionTables = report.detailTables(stats,true,'division');
  assert.equal(divisionTables.usage.name,'심사과별 통지서 활용률');
  assert.equal(report.detailTables(stats,true,'model').usage.name,'AI 모델별 통지서 활용률');
  for (const table of Object.values(divisionTables)) {
    assert.equal(table.modelGroups.has(table.total),false);
    for (const row of sortRows(table.rows,{index:1,direction:'descending'})) {
      const group=table.modelGroups.get(row);
      assert.equal(group.kind,'division');
      assert.equal(row[0],'데모 · '+group.division);
      const found=divisions.find(d=>d.bureau===group.bureau && d.division===group.division);
      if (table===divisionTables.usage) {
        const subject=table.usage.subjects.get(row);
        const {params}=report.performanceScope(subject,'includeDemo=1&all=1');
        assert.equal(params.get('drillBureau'),group.bureau);
        assert.equal(params.get('division'),group.division);
        assert.equal(report.performanceScope(subject,'').params.has('drillBureau'),false);
        assert.equal(subject.notice,found.notice);
      }
      assert.equal(row[1],table===divisionTables.evaluation ? found.applications :
        table===divisionTables.distribution ? found.ratings : found.notice.started);
    }
  }
  assert.deepEqual(sheet.total,['전체',10,10,7,10,18,'55.6%',21,'3.43점','10 (47.6%)','7 (33.3%)','4 (19.0%)',
    7,3,1,1,2,'60.0%','20.0%','20.0%',1,1]);
  assert.deepEqual(report.breakdowns(stats),['model','bureau']);
  const bureauSheet = report.performanceTable(stats,false,'bureau');
  assert.equal(bureauSheet.name,'심사국별 성과');
  // Four divisions with different numbers of rated documents must yield one weighted result.
  assert.deepEqual(bureauSheet.rows,[['데모',...sheet.total.slice(1)]]);
  assert.deepEqual(stats.bureauPerformance[0].notice,total);
  const targets = path+'?detail=notice-targets';
  const {items:candidates} = await admin(targets);
  assert.equal(stats.noticeStats.waiting,2);
  assert.equal(candidates.length,3);
  assert.equal(candidates.filter(item=>!item.lastChecked).length,1);
  assert.ok(candidates.every(item=>item.bureau==='샘플' && item.demo));
  assert.deepEqual((await admin('/stats/monthly?detail=notice-targets&includeDemo=1')).items,candidates);
  assert.equal((await admin('/stats/monthly?detail=notice-targets')).items.length,0);
  assert.equal((await admin(targets+'&model=chatgpt')).items.length,1);
  assert.equal((await admin(targets+'&model=claude')).items.length,2);
  for (const item of items.filter(row=>!candidates.some(c=>c.requestId===row.requestId))) {
    const url=rootPath+'/requests/'+item.requestId+'/utilization?mode=after';
    const old=await admin(url);
    assert.deepEqual(await admin(url+'&batch=1','POST',{lastChecked:old.assessment?.checked || '',example:'pending'}),
      {outcome:'skipped'});
    assert.deepEqual(await admin(url),old);
  }
  assert.deepEqual(total,{model:null,delivered:10,checked:9,started:7,full:3,partial:1,none:1,unresolved:2,
    directGrant:2,noInventive:1,fullMatch:0,novelty:1,primaryMatch:1});
  assert.deepEqual(models,[
    {model:'chatgpt',delivered:5,checked:5,started:4,full:2,partial:1,none:1,unresolved:0,
      directGrant:2,noInventive:0,fullMatch:0,novelty:1,primaryMatch:1},
    {model:'claude',delivered:5,checked:4,started:3,full:1,partial:0,none:0,unresolved:2,
      directGrant:0,noInventive:1,fullMatch:0,novelty:0,primaryMatch:0},
  ]);
  const details=path+'?detail=notice-cases';
  for (const grade of ['started','classified','used','full','directGrant','noInventive','fullMatch','partial','none','novelty','primaryMatch']) {
    const list=await admin(details+'&reason='+grade);
    const expected = counts => grade==='classified' ? report.classified(counts) :
      grade==='used' ? counts.full+counts.partial : counts[grade];
    assert.equal(list.items.length,expected(total));
    if (grade==='used') assert.ok(list.items.every(item=>!['none','unresolved'].includes(item.category)));
    assert.equal(report.noticeCount(total,grade),list.items.length);
    assert.ok(list.items.every(item=>item.reason && item.demo && item.dispatch && item.title && item.division));
    if (['directGrant','noInventive','fullMatch','partial','none'].includes(grade)) {
      assert.ok(list.items.every(item=>item.category===grade));
    }
    for (const m of models) {
      const perModel=await admin(details+'&reason='+grade+'&noticeModel='+m.model);
      assert.equal(perModel.items.length,expected(m));
      assert.deepEqual(perModel,await admin(details+'&reason='+grade+'&model='+m.model));
    }
  }
  assert.deepEqual((await admin(details+'&reason=full')).items.map(item=>item.category).sort(),
    ['directGrant','directGrant','noInventive']);
  const modelUsage=report.detailTables(stats,true,'model').usage;
  assert.equal(modelUsage.usage.subjects.get(modelUsage.total).notice,total);
  for (const row of sortRows(modelUsage.rows,{index:2,direction:'descending'})) {
    const subject=modelUsage.usage.subjects.get(row);
    assert.equal(subject.notice,models.find(item=>item.model===subject.model));
    assert.deepEqual(modelUsage.usage.reasons.map(key=>report.noticeLabels[key]),modelUsage.columns.slice(1));
  }
  assert.equal((await admin(details+'&reason=started')).items.filter(item=>item.category==='unresolved').length,total.unresolved);
  await admin(details+'&reason=constructor','GET',undefined,400);
  const scopedCases='/stats/monthly?includeDemo=1&detail=notice-cases&reason=full&drillBureau=';
  const scopedDemo=scopedCases+encodeURIComponent('샘플 납품 데모');
  assert.equal((await admin(scopedCases+encodeURIComponent('샘플'))).items.length,0);
  for (const row of divisions) {
    const list=await admin(scopedDemo+'&division='+encodeURIComponent(row.division));
    assert.equal(list.items.length,row.notice.full);
    assert.ok(list.items.every(item=>item.demo && item.division===row.division));
  }
  const [partial]=(await admin(details+'&reason=partial')).items;
  assert.match(partial.reason,/일치/);
  assert.ok(partial.requestId);
  assert.equal((await admin(details+'&reason=full')).items.filter(item=>item.reason.includes('등록결정')).length,2);
  assert.equal((await admin('/stats/monthly?detail=notice-cases&reason=partial')).items.length,0);

  // One application can have several codes in the same subclass and several different subclasses.
  const original=await db.prepare('SELECT cpc FROM portal_requests WHERE id=?').bind(partial.requestId).first();
  const setCpc=cpc=>db.prepare('UPDATE portal_requests SET cpc=? WHERE id=?').bind(cpc,partial.requestId).run();
  try {
    await setCpc(JSON.stringify(['X99Z 1/00',' x99z 1/02',' y 99x 2/03','invalid']));
    const changed=await admin(path);
    const single=await admin(path+'?cpc=X99Z');
    assert.equal(single.applications,1);
    const scores=report.scoreTotals(single.models);
    for (const prefix of ['X99Z','Y99X']) {
      const r=changed.cpcPerformance.find(row=>row.cpc4===prefix);
      assert.equal(r.applications,1);
      assert.equal(r.ratings,scores.ratings);
      for (const {key} of report.scoreBands) assert.equal(r[key],scores[key]);
      assert.deepEqual(r.notice,single.noticeStats.total);
      assert.equal(r.notice.partial,1);
      const scoped=await admin(path+'?cpc4='+prefix);
      assert.equal(scoped.applications,r.applications);
      assert.deepEqual(scoped.models,single.models);
      assert.deepEqual(scoped.noticeStats,single.noticeStats);
    }
    assert.deepEqual((await admin(path+'?cpc4=y99x&cpcExact=1&cpc=X99Z%201%2F00')).models,single.models);
    assert.equal((await admin(path+'?cpc4=Y99X&cpc=H05B')).applications,0);
    assert.equal((await admin(path+'?cpc4=Y99X&detail=filters')).models.length,1);
    await admin(path+'?cpc4=H05','GET',undefined,400);
    const cpc=report.performanceTable(changed,false,'cpc');
    assert.deepEqual(cpc.total,sheet.total);
    const [scoresTable,citations,usage]=report.cpcMetrics(changed).map(metric=>metric.table);
    assert.equal(usage.name,'CPC 서브클래스별 통지서 활용률');
    for (const table of [scoresTable,citations,usage]) {
      for (const row of sortRows(table.rows,{index:0,direction:'descending'})) {
        assert.deepEqual(table.modelGroups.get(row),{kind:'cpc',cpc4:row[0]});
      }
    }
    assert.deepEqual(scoresTable.total,['전체','3.43점',21,'47.6% (10건)','33.3% (7건)','19.0% (4건)']);
    assert.deepEqual(citations.total,['전체','55.6%','10 / 18',21]);
    assert.deepEqual(usage.total,['전체','80.0% (4건)','60.0% (3건)','20.0% (1건)','20.0% (1건)',7,2,1,1]);
    assert.equal(usage.rows.find(row=>row[0]==='X99Z')[3],'100.0% (1건)');
    assert.deepEqual(usage.usage.reasons.map(key=>report.noticeLabels[key]),usage.columns.slice(1));
    for (const row of [...usage.rows,usage.total]) {
      const subject=usage.usage.subjects.get(row);
      const {params,caption}=report.performanceScope(subject,'includeDemo=1');
      if (row===usage.total) assert.equal(params.has('cpc4'),false);
      else {
        assert.equal(params.get('cpc4'),row[0]);
        assert.ok(caption.includes('CPC '+row[0]));
      }
      const list=await admin('/stats/monthly?detail=notice-cases&reason=used&'+params);
      assert.equal(list.items.length,subject.notice.full+subject.notice.partial);
      if (row[0]==='X99Z') assert.deepEqual(list.items.map(item=>item.requestId),[partial.requestId]);
    }
    await setCpc('[]');
    const missing=(await admin(path)).cpcPerformance.find(row=>row.cpc4==='미분류');
    assert.ok(missing.notice.partial);
    const bySubclass=report.cpcMetrics(await admin(path));
    assert.ok(bySubclass.every(metric=>metric.points.every(b=>b.cpc4!=='미분류')));
    assert.equal(bySubclass.find(m=>m.key==='usage').table.total[0], '전체 (미분류 포함)');
    const unclassified=await admin(path+'?cpc4='+encodeURIComponent('미분류'));
    assert.equal(unclassified.applications,missing.applications);
    assert.deepEqual(unclassified.noticeStats.total,missing.notice);
  } finally { await setCpc(original.cpc); }
  const unresolved=await admin(details);
  assert.equal(unresolved.items.length,total.unresolved);
  assert.ok(unresolved.items.some(item=>item.reason.includes('마지막 결정만')));
  assert.ok(unresolved.items.some(item=>item.dispatch.includes('거절결정서')));
  assert.equal((await admin(details+'&noticeModel=claude')).items.length,2);
  assert.equal((await admin(details+'&model=chatgpt')).items.length,0);
  assert.equal((await admin(details+'&reason=basis')).items.length,0);
  assert.equal((await admin(details+'&month=1999-03')).items.length,0);
  assert.equal((await admin('/stats/monthly?detail=notice-cases')).items.length,0);
  assert.deepEqual((await admin(path+'?model=chatgpt')).noticeStats.total,{...models[0],model:null});
  const empty = (await admin(path+'?month=1999-03')).noticeStats.total;
  assert.deepEqual([empty.started,empty.primaryMatch],[0,0]);
  assert.equal((await admin(path+'?cpc=H05B')).noticeStats.total.delivered,2);
  assert.equal((await admin(path+'?examiner='+encodeURIComponent('가상04'))).noticeStats.total.delivered,2);
  const screen = report.reportTables(stats,false,'screen').notices;
  assert.equal(screen.name,'통지서 활용률');
  assert.equal(report.reportTables(stats,false).notices.name,screen.name);
  assert.deepEqual(screen.columns.slice(-3),['신규성 부정','주인용발명','미판정']);
  assert.deepEqual(screen.total,['AI 전체',7,'60.0% (3건)','40.0% (2건)','20.0% (1건)','0.0% (0건)',
    '20.0% (1건)','20.0% (1건)','14.3% (1건)','14.3% (1건)',2]);
  assert.deepEqual(screen.rows[0],['chatgpt',4,'50.0% (2건)','50.0% (2건)','0.0% (0건)','0.0% (0건)',
    '25.0% (1건)','25.0% (1건)','25.0% (1건)','25.0% (1건)',0]);
  assert.deepEqual(report.reportTables(stats,false).notices.total,
    ['AI 전체',10,9,7,3,1,1,2,'60.0%','20.0%','20.0%',2,1,0,0,1,1,'40.0%','20.0%','0.0%','14.3%','14.3%']);
  assert.equal((await admin('/stats/monthly')).noticeStats.total.started,0);
  assert.deepEqual((await admin('/stats/monthly?includeDemo=1')).noticeStats,stats.noticeStats);
  // Recheck a saved review with a real notice only when explicitly selected. A refusal
  // without a notice and confirmed grades in either mode must never join this batch.
  const retryTargets=targets+'&retry=review';
  assert.equal(stats.noticeStats.retryable,0);
  assert.equal((await admin(retryTargets)).items.length,0);
  const requestId=items.filter(item=>item.jobs[0].model==='chatgpt')[3].requestId;
  const url=rootPath+'/requests/'+requestId+'/utilization?mode=after';
  const retry=url+'&batch=1&retry=review';
  const summary=async()=> (await admin(rootPath+'/cases')).items.find(r=>r.requestId===requestId).assessments[0];
  const {assessment:grant}=await admin(url);
  assert.deepEqual(grant.history.map(h=>h.kind),['notice','grant']);
  assert.deepEqual([grant.grade,grant.selected,grant.novelty],['full',[grant.history[1].sendNumber],false]);
  // Recreate the earlier verdict in the temporary sample database. Reading the same
  // history must fix the list, details and statistics without changing its timestamp.
  const legacy={...grant,selected:[],grade:'review',novelty:null,
    reason:'이전 통지나 거절결정이 있어 착수등록으로 볼 수 없고, 의뢰 후 비교할 의견제출통지서가 없습니다.',
    models:grant.models.map(m=>({...m,grade:'review',novelty:null}))};
  const saveHistory=history=>db.prepare("UPDATE portal_utilization SET assessment=? WHERE request_id=? AND mode='after'")
    .bind(JSON.stringify({...legacy,history}),requestId).run();
  await saveHistory(legacy.history);
  assert.deepEqual((await admin(url)).assessment,grant);
  assert.deepEqual(await summary(),{mode:'after',grade:'full',novelty:false,stale:false});
  assert.deepEqual(await byUsage('full'),ids(3,4,7));
  await db.prepare("UPDATE portal_utilization SET delivery_revision=0 WHERE request_id=? AND mode='after'").bind(requestId).run();
  assert.deepEqual(await byUsage('stale'),[requestId]);
  assert.deepEqual(await byUsage('full'),ids(3,4));
  await db.prepare("UPDATE portal_utilization SET delivery_revision=1 WHERE request_id=? AND mode='after'").bind(requestId).run();
  assert.deepEqual((await admin(path)).noticeStats,stats.noticeStats);
  assert.deepEqual((await admin(path+'?model=chatgpt')).noticeStats.total,{...models[0],model:null});
  assert.equal((await admin(details+'&model=chatgpt')).items.length,0);
  assert.equal((await admin(details+'&reason=basis')).items.length,0);
  assert.deepEqual(await admin(retry,'POST',{lastChecked:grant.checked}),{outcome:'skipped'});
  await admin(url,'POST',{example:'unconfirmed'},502);
  assert.deepEqual((await admin(url)).assessment,grant);
  const [old,decision]=grant.history;
  for (const event of [{...old,date:grant.requested},{...old,date:decision.date,kind:'refusal'},{...old,date:decision.date}]) {
    await saveHistory([event,decision]);
    assert.equal((await admin(url)).assessment.grade,'review');
    assert.equal((await summary()).grade,'review');
    assert.equal((await admin(path)).noticeStats.total.directGrant,total.directGrant-1);
  }
  console.log('Passed grant-only histories after earlier notices, saved verdict recovery and no automatic recheck.');
  await admin(url,'POST',{example:'refusal'});
  const review=await admin(url,'POST',{example:'unconfirmed'});
  assert.equal(review.assessment.grade,'awaiting');
  assert.match(review.assessment.reason,/거절이유 본문/);
  assert.equal((await summary()).reason,review.assessment.reason);
  assert.deepEqual(await byUsage('awaiting'),[requestId]);
  assert.deepEqual(await byUsage('error'),ids(6,7));
  assert.deepEqual(await byUsage('error,pending'),ids(6,7,8));
  const replaceReview = data => db.prepare("UPDATE portal_utilization SET assessment=? WHERE request_id=? AND mode='after'")
    .bind(JSON.stringify(data),requestId).run();
  await replaceReview({...review.assessment,grade:'review',reason:'거절이유 본문이 없어 원문 확인이 필요합니다.'});
  assert.equal((await summary()).grade,'awaiting');
  assert.deepEqual(await byUsage('awaiting'),[requestId]);
  assert.deepEqual(await byUsage('review'),ids(6));
  await replaceReview(review.assessment);
  const body={example:'inventive',lastChecked:review.assessment.checked};
  assert.equal((await admin(path)).noticeStats.retryable,1);
  assert.equal((await admin(path)).noticeStats.awaiting,1);
  assert.equal((await admin(path)).noticeStats.total.started,total.started);
  assert.equal((await admin(path)).noticeStats.total.unresolved,total.unresolved+1);
  assert.ok((await admin(details)).items.some(r=>r.reason.includes('본문과 PDF')));
  assert.deepEqual((await admin(retryTargets)).items.map(r=>r.requestId),[requestId]);
  assert.equal((await admin(retryTargets+'&model=claude')).items.length,0);
  assert.equal((await admin(retryTargets+'&month=1999-03')).items.length,0);
  assert.deepEqual((await admin(targets)).items,candidates);
  await admin(url+'&retry=review','POST',body,400);
  assert.deepEqual(await admin(url+'&batch=1','POST',body),{outcome:'skipped'});
  assert.deepEqual(await admin(retry,'POST',{...body,lastChecked:''}),{outcome:'skipped'});
  await admin(retry,'POST',{...body,example:'pending'},502);
  assert.deepEqual((await admin(url)).assessment,review.assessment);
  assert.deepEqual(await admin(retry,'POST',body),{outcome:'full'});
  const fixed=(await admin(url)).assessment;
  assert.equal((await summary()).reason,undefined);
  assert.deepEqual(await admin(retry,'POST',{...body,lastChecked:fixed.checked}),{outcome:'skipped'});
  const refreshed=(await admin(path)).noticeStats;
  assert.equal(refreshed.retryable,0);
  assert.equal(refreshed.awaiting,0);
  assert.deepEqual([refreshed.total.unresolved,refreshed.total.full],[total.unresolved,total.full]);
  await admin(url,'POST',{example:'unconfirmed'},502);
  assert.deepEqual((await admin(url)).assessment,fixed);
  await admin(url,'POST',{example:'refusal'});
  await admin(url,'POST',{example:'unconfirmed'});
  const latest=(await admin(url.replace('mode=after','mode=latest'),'POST',{example:'grant'})).assessment;
  assert.equal((await admin(retryTargets)).items.length,0);
  assert.deepEqual(await admin(retry,'POST',{...body,lastChecked:latest.checked}),{outcome:'skipped'});
  console.log('Passed review-only rechecks, exclusion of resolved grades, stale claims and safe history failure.');
  console.log('Passed post-request notice statistics, decision-only cases, pending cases, rates, export and demo scope.');
}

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

const cases = '/admin/cases', references = '/admin/literature';
const ratingsPath = '/stats/monthly?detail=ratings';
const managerPaths = [cases, references, cases + '?detail=filters', references + '?detail=filters', ratingsPath];
const restricted = ['/admin/activity', '/admin/activity?all=1', rootPath + '/cases', rootPath + '/literature', cases + '?all=1', references + '?all=1',
  cases + '?includeDemo=1', references + '?includeDemo=1'];
async function checkAdminRecords(admin) {
  const demos = await admin(cases + '?includeDemo=1');
  assert.equal(demos.total,10);
  assert.equal((await admin(cases)).total,0);
  assert.equal((await admin(references)).total,0);
  assert.equal((await admin(rootPath + '/cases?state=evaluated')).total,7);
  const overview = await admin('/requests?overview=1&includeDemo=1');
  const evaluations = rows => rows.map(({requestId,evaluation}) => [requestId,evaluation]);
  assert.deepEqual(evaluations(overview.items),evaluations(demos.items));
  const first = demos.items[0];
  assert.ok(first.demo && first.jobs[0].documents===3 && first.jobs[0].author);
  const endpoint = rootPath + '/requests/' + first.requestId + '/utilization?mode=';
  const after = (await admin(endpoint + 'after','POST',{})).assessment;
  assert.deepEqual([after.grade,after.sample,after.novelty,after.notices.length],['partial',true,true,2]);
  const latest = (await admin(endpoint + 'latest','POST',{})).assessment;
  assert.equal(latest.grade,'full');
  assert.equal(latest.selected[0],after.notices[1].event.sendNumber);
  assert.deepEqual((await admin(endpoint + 'after')).assessment,after);
  // Saved assessments are only visible in the admin list after all models are rated.
  assert.equal(first.state,'waiting');
  assert.ok(!('assessments' in (await admin(rootPath + '/cases')).items[0]));
  assert.equal((await admin(rootPath + '/cases?utilization=partial,full')).total,0);
  assert.equal((await admin(rootPath + '/cases?utilization=unchecked')).total,7);
  const summaries = (await admin(rootPath + '/requests')).items[0].assessments;
  assert.deepEqual(summaries.map(s => [s.mode,s.grade,s.novelty]),[['after','partial',true],['latest','full',true]]);
  for (const path of ['/requests?overview=1&includeDemo=1',rootPath + '/requests?overview=1']) {
    const personal = (await admin(path)).items;
    assert.deepEqual(evaluations(personal),evaluations(demos.items));
    assert.ok(personal.every(item => !('assessments' in item)));
  }
  await admin(endpoint + 'invalid','POST',{},400);
  await admin('/requests/' + first.requestId + '/utilization?mode=after','GET',undefined,404);
  assert.equal((await admin(cases + '?includeDemo=1&q=' + first.applicationNumber.replaceAll('-',''))).total,1);
  assert.equal((await admin(rootPath + '/cases?q=' + encodeURIComponent('H05B 47/10'))).total,2);
  const choices = await admin(rootPath + '/literature?detail=filters');
  assert.equal(choices.examiners.length,5);
  assert.equal(choices.divisions.length,4);
  const page1 = await admin(references + '?includeDemo=1&all=1');
  const page2 = await admin(references + '?includeDemo=1&page=2');
  assert.deepEqual([page1.total,page1.pages,page1.items.length,page2.items.length],[30,2,25,5]);
  const docs = [...page1.items,...page2.items];
  assert.equal(new Set(docs.map(r=>r.citationId)).size,30);
  assert.ok(docs.every(r=>r.demo && r.author && r.version===1 && !r.reportMd));
  const rated = docs.filter(r=>r.score!=null);
  const numericOrder = (items, value, order) => [...items].sort((a,b) => {
    const x=value(a), y=value(b);
    if (x==null || y==null) return Number(x==null)-Number(y==null);
    return order==='desc' ? y-x : x-y;
  });
  for (const order of ['asc','desc']) {
    const query=references+'?includeDemo=1&sort=score&order='+order;
    const sorted=[...(await admin(query)).items,...(await admin(query+'&page=2')).items];
    assert.deepEqual(sorted.map(r=>r.citationId),numericOrder(docs,r=>r.score,order).map(r=>r.citationId));
    const filtered=await admin(query+'&score=4,5');
    assert.deepEqual(filtered.items.map(r=>r.citationId),sorted.filter(r=>r.score>=4).map(r=>r.citationId));
    for (const [sort, value] of [
      ['cited',r=>r.evaluation?.documents ? r.evaluation.cited/r.evaluation.documents : null],
      ['score',r=>r.evaluation?.avgScore],
    ]) {
      const result=await admin(cases+'?includeDemo=1&sort='+sort+'&order='+order);
      assert.deepEqual(result.items.map(value),numericOrder(demos.items,value,order).map(value));
    }
  }
  for (const [endpoint, keys, total] of [
    [cases,['applicationNumber','title','examiner','requestedAt','state','utilization'],10],
    [references,['applicationNumber','referenceTitle','examiner','model','cited'],30],
  ]) {
    for (const key of keys) assert.equal((await admin(endpoint+'?includeDemo=1&sort='+key)).total,total);
    for (const query of ['sort=constructor','sort=score&order=unknown',endpoint===cases?'sort=model':'sort=title']) {
      await admin(endpoint+'?'+query,'GET',undefined,400);
    }
  }
  console.log('Passed admin list sorting across pages, filters, missing evaluations and allowed sort keys.');
  const path = ratingsPath+'&includeDemo=1';
  assert.equal((await admin(ratingsPath)).total,0);
  assert.equal((await admin(path+'&month=1999-01')).total,0);
  assert.equal((await admin(path+'&drillBureau='+encodeURIComponent('샘플'))).total,0);
  for (const [citation, matches] of [
    ['all',()=>true], ['confirmed',r=>r.cited!=null], ['cited',r=>r.cited===1],
    ['uncited',r=>r.cited===0], ['undecided',r=>r.cited===null],
  ]) {
    const query=path+'&citation='+citation;
    const expected=rated.filter(matches);
    const result=await admin(query);
    assert.equal(result.total,expected.length);
    assert.deepEqual(result.items.map(r=>r.citationId),expected.map(r=>r.citationId));
    for (const [i, r] of result.items.entries()) {
      const doc=expected[i];
      assert.deepEqual([r.applicationNumber,r.model,r.kind,r.title,r.documentNumber,r.score,r.cited],
        [doc.applicationNumber,doc.model,doc.kind,doc.referenceTitle,doc.documentNumber,doc.score,doc.cited]);
      assert.ok(!('examiner' in r || 'author' in r || 'comment' in r || 'memo' in r));
    }
    for (let score=1;score<=5;score++) {
      const subset=expected.filter(r=>r.score===score);
      const filtered=await admin(query+'&score='+score);
      assert.equal(result.scores[score],subset.length);
      assert.deepEqual(filtered.scores,result.scores);
      assert.deepEqual(filtered.items.map(r=>r.citationId),subset.map(r=>r.citationId));
    }
    for (const {scores} of report.scoreBands) {
      const subset=expected.filter(r=>scores.includes(r.score));
      const filtered=await admin(query+'&score='+scores.join(','));
      assert.equal(filtered.total,subset.length);
      assert.deepEqual(filtered.scores,result.scores);
      assert.deepEqual(filtered.items.map(r=>r.citationId),subset.map(r=>r.citationId));
    }
  }
  const scoped=await admin(path+'&drillBureau='+encodeURIComponent('샘플 납품 데모')+
    '&division='+encodeURIComponent(rated[0].division)+'&model='+rated[0].model);
  assert.deepEqual(scoped.items.map(r=>r.citationId),rated.filter(r=>r.division===rated[0].division && r.model===rated[0].model).map(r=>r.citationId));
  for (const bad of ['score=6','score=0','score=2.5','score=4,6','score=1&score=0','citation=bad','page=0']) await admin(path+'&'+bad,'GET',undefined,400);
  console.log('Passed quality details, per-score counts, citation status and scoped reference lists.');
  assert.equal((await admin(rootPath + '/literature?kind=npl')).total,10);
  assert.equal((await admin(rootPath + '/literature?state=waiting')).total,9);
  assert.equal((await admin(rootPath + '/literature?state=cited')).total,docs.filter(r=>r.cited===1).length);
  const checkLiterature = async (query, matches) => {
    const result = await admin(rootPath + '/literature?' + query);
    const expected = docs.filter(matches);
    assert.equal(result.total, expected.length, query);
    assert.deepEqual(result.items.map(r=>r.citationId), expected.map(r=>r.citationId), query);
  };
  await checkLiterature('citation=cited',r=>r.cited===1);
  await checkLiterature('citation=uncited',r=>r.cited===0);
  await checkLiterature('citation=undecided',r=>r.score!==null && r.cited===null);
  for (let score=1; score<=5; score++) await checkLiterature('score='+score,r=>r.score===score);
  await checkLiterature('score=5,4',r=>r.score===5 || r.score===4);
  await checkLiterature('score=1&score=4&score=1',r=>r.score===1 || r.score===4);
  await checkLiterature('score=5,4,3,2,1',r=>r.score!==null);
  await checkLiterature('score=5,3&citation=uncited',r=>[5,3].includes(r.score) && r.cited===0);
  await checkLiterature('citation=uncited&score=3&kind=patent',r=>r.cited===0 && r.score===3 && r.kind==='patent');
  await checkLiterature('citation=cited&score=1',()=>false);
  for (const query of ['citation=waiting','score=0','score=6','score=3.5','score=bad','score=5,0','score=4,,2','score=3&score=6']) {
    await admin(references + '?' + query,'GET',undefined,400);
  }
  assert.equal((await admin(rootPath + '/literature?model=chatgpt&kind=patent')).total,10);
  assert.equal((await admin(rootPath + '/literature?q=' + docs[0].documentNumber)).total,1);
  assert.equal((await admin(rootPath + '/literature?q=' + encodeURIComponent('가상기술연구회'))).total,10);
  assert.equal((await admin(rootPath + '/literature?month=2000-01')).total,0);
  await admin(cases + '?state=missing','GET',undefined,400);
  await admin(references + '?kind=invalid','GET',undefined,400);
  await admin(cases + '?page=0','GET',undefined,400);
  const options = await admin(rootPath + '/stats/monthly?detail=versions&model=chatgpt');
  assert.deepEqual(options.items,[{modelVersion:'데모 v1',promptVersion:'청구항 요소별 검색'}]);
  const version = new URLSearchParams({model:'chatgpt',...options.items[0]});
  assert.equal((await admin(rootPath + '/stats/monthly?' + version)).requests,5);
  assert.equal((await admin('/stats/monthly?' + version)).requests,0);
  await admin('/stats/monthly?promptVersion=v2','GET',undefined,400);
  console.log('Passed admin case details, paginated literature, evaluation filters and historical demo versions.');
}

async function checkRequestOrder(admin, chronological, searching) {
  // Start the newer of two pending evaluations so the older one must move ahead of it.
  const [reviewing, waiting] = chronological.filter(item => item.evaluationState === 'pending');
  const result = rootPath + '/results/' + reviewing.jobs[0].resultId;
  const { payload, resultVersionId } = await admin(result);
  await admin(result + '/evaluation?draft=1','PUT',{
    resultVersionId, revision:null,
    ratings:payload.citations.map(({citationId,rank}) => ({citationId,rank,score:null,cited:null})),
  });
  const path = '/requests?includeDemo=1&overview=1';
  const overview = await admin(path);
  const completed = chronological.filter(item => item.evaluationState === 'complete');
  const ids = rows => rows.map(item => item.requestId);
  assert.deepEqual(ids(overview.items), ids([waiting, reviewing, searching, ...completed]));
  const first = await admin(path + '&limit=2&page=1');
  const second = await admin(path + '&limit=2&page=2');
  assert.deepEqual(ids(first.items), ids([waiting, reviewing]));
  assert.deepEqual(ids(second.items), ids([searching, completed[0]]));
  const rest = await admin(path + '&cursor=' + encodeURIComponent(first.nextCursor));
  assert.deepEqual([...first.items, ...rest.items], overview.items);
  assert.deepEqual(ids((await admin(path + '&status=evaluated')).items), ids(completed));
  console.log('Passed personal request status priority, newest-first ties, numbered pages and cursors.');
}

async function checkDeliveryMetrics(admin, db) {
  const stats = query => admin('/stats/monthly?month=2024-' + query);
  const metrics = (participants, timed, averageHours, expectedHours) => ({participants, timed, averageHours, expectedHours});
  const lighting = '조명심사과', optics = '광학심사과';
  const both = ['H05B 47/10', 'H05B 47/115', 'G06F 1/00'];
  // Fixed KST cohorts in this disposable sample D1. Each model supplies hours
  // after request for version 1, then any revisions. Null means still waiting.
  function request(id, owner, number, kst, models, {division=lighting, cpc=[both[0]], createdBasis, cancelled=false}={}) {
    const requestId = 'delivery-metric-' + id;
    const at = hours => new Date(Date.parse('2024-' + kst + '+09:00') + hours * 3600000).toISOString();
    const rows = [db.prepare(`INSERT INTO portal_requests
      (id,owner,bureau,division,number,title,cpc,claim_id,claims,reference_date,notes,targets,policy,created,cancelled)
      VALUES (?,?,'샘플',?,?,'납품 시간 검증',?,?,'{}','2023-12-01','','[]',?,?,?)`)
      .bind(requestId,owner,division,number,JSON.stringify(cpc),requestId,
        JSON.stringify({models:Object.keys(models),createdBasis}),at(0),cancelled ? at(1) : null)];
    for (const [model, hours] of Object.entries(models)) {
      const job = requestId + '-' + model;
      const versions = hours === null ? [] : [hours].flat();
      const current = versions.length ? job + '-v' + versions.length : null;
      rows.push(db.prepare(`INSERT INTO portal_jobs(id,request_id,model,state,result_id,version)
        VALUES (?,?,?,?,?,?)`).bind(job,requestId,model,current ? 'delivered' : cancelled ? 'cancelled' : 'queued',current,versions.length));
      versions.forEach((delay,i) => rows.push(db.prepare(`INSERT INTO portal_results
        (id,job_id,version,author,delivered,searched,model_version,method_version,overall_md,shortfall)
        VALUES (?,?,?,'sample',?,?,'v1','v1','','')`).bind(job+'-v'+(i+1),job,i+1,at(delay),at(delay))));
    }
    return rows;
  }
  await db.batch([
    ...request('first','a','10-2024-8100001','02-01T00:00',{chatgpt:1,claude:2},{cpc:both}),
    ...request('again','b','1020248100001','02-02T00:00',{chatgpt:[5,240],claude:6},{cpc:both}),
    ...request('boundary','a','10-2024-8100002','02-29T23:00',{chatgpt:0.25,claude:2}),
    ...request('partial','a','10-2024-8100003','02-29T23:00',{chatgpt:0.5,claude:null}),
    ...request('single','c','10-2024-8100004','02-02T16:00',{chatgpt:4},{division:optics,cpc:[both[2]]}),
    ...request('zero','c','10-2024-8100005','02-05T10:00',{chatgpt:0},{division:optics,cpc:[]}),
    ...request('cancel','d','10-2024-8100006','02-03T00:00',{chatgpt:null},{cancelled:true}),
  ]);
  const february = await stats('02');
  // Four complete applications took 30, 2, 4 and 0 hours. The February 12
  // redelivery changes neither completion nor duration for the first number.
  const total = metrics(3,4,9,3);
  assert.deepEqual([february.requests,february.applications,february.deliveredApplications],[6,5,4]);
  assert.deepEqual(february.delivery, {...total,daily:[
    {date:'2024-02-01',requested:1,delivered:0},
    {date:'2024-02-02',requested:1,delivered:2},
    {date:'2024-02-05',requested:1,delivered:1},
    {date:'2024-02-29',requested:2,delivered:0},
    {date:'2024-03-01',requested:0,delivered:1},
  ]});
  assert.deepEqual((await stats('03')).delivery,{...metrics(0,0,null,null),daily:[]});
  const table = report.deliveryTable(february, false, 'division', 'detail');
  assert.deepEqual(table.total.slice(0,8), ['전체',5,4,1,'80.0%','3시간','9시간','1.7건']);
  const sorted = sortedGrid(report.gridOptions(table), '5', false).map(row => row.original[0]);
  assert.deepEqual(sorted, [optics,lighting]);
  assert.equal(report.durationText(null),'—');
  assert.equal(report.durationText(0),'1분 미만');
  assert.equal(report.durationText(48),'2일');
  const by = (rows,key) => Object.fromEntries(rows.map(row => [row[key],row.delivery]));
  const shared = metrics(2,2,16,16);
  assert.deepEqual(by(february.bureauPerformance,'bureau'),{'샘플':total});
  assert.deepEqual(by(february.models,'model'),{chatgpt:total,claude:shared});
  assert.deepEqual(by(february.divisionPerformance,'division'),{[lighting]:shared,[optics]:metrics(1,2,2,2)});
  assert.deepEqual(by(february.cpcPerformance,'cpc4'),{H05B:shared,G06F:metrics(3,2,17,17),'미분류':metrics(1,1,0,0)});
  const filtered = await stats('02&cpc4=H05B&model=chatgpt');
  assert.deepEqual([filtered.applications,filtered.deliveredApplications],[3,2]);
  assert.deepEqual(filtered.delivery,{...shared,daily:[
    {date:'2024-02-01',requested:1,delivered:0},
    {date:'2024-02-02',requested:0,delivered:1},
    {date:'2024-02-29',requested:2,delivered:0},
    {date:'2024-03-01',requested:0,delivered:1},
  ]});

  // A single unknown request instant or negative job duration excludes the
  // entire application from timing, even if another model delivered later.
  await db.batch([
    ...request('known','a','10-2024-8200001','04-01T01:00',{chatgpt:1}),
    ...request('unknown','b','10-2024-8200001','04-02T01:00',{chatgpt:3},{createdBasis:'selectionDeadline'}),
    ...request('negative','a','10-2024-8200002','04-03T02:00',{chatgpt:4,claude:-1}),
  ]);
  const invalid = await stats('04&model=chatgpt');
  assert.deepEqual([invalid.applications,invalid.deliveredApplications],[2,2]);
  assert.deepEqual(invalid.models[0].delivery,metrics(2,0,null,null));
  assert.deepEqual([invalid.delivery.timed,invalid.delivery.averageHours,invalid.delivery.expectedHours],[0,null,null]);

  // Durations 1..31 average 16. The earliest request finishes last, so the
  // latest 30 completions are 2..31, with median (16 + 17) / 2.
  await db.batch(Array.from({length:31},(_,i) => request('series'+i,'a','10-2024-'+(8300000+i),
    i===30 ? '06-01T00:00' : '06-01T00:30',{chatgpt:i+1})).flat());
  const series = await stats('06');
  assert.deepEqual(series.models[0].delivery,metrics(1,31,16,16.5));
  assert.deepEqual(series.delivery,{...metrics(1,31,16,16.5),daily:[
    {date:'2024-06-01',requested:31,delivered:23},
    {date:'2024-06-02',requested:0,delivered:8},
  ]});
  console.log('Passed application-level delivery counts, KST dates, revisions, group timing and latest 30 completions.');
}

async function checkMonthlyQuotas(admin, db) {
  const policyPath = '/admin/bureaus/' + encodeURIComponent('샘플') + '/policy';
  const initial = await admin('/requests');
  const policy = await admin(policyPath);
  const limit = initial.used + 1, bureauLimit = initial.bureauUsed + 1;
  const personal = await admin(policyPath, 'PUT', {version:policy.version, limit, bureauLimit:null, requestsPaused:false});
  const { start, end } = quotaPeriod();
  const previous = new Date(Date.parse(start)-1).toISOString();
  const setDate = (row, date) => db.prepare("UPDATE portal_requests SET created=? WHERE bureau='샘플' AND id=?")
    .bind(date,row.requestId).run();
  async function checkUsage(extra) {
    const data = await admin('/requests?overview=1&month=1999-01&includeDemo=1');
    assert.deepEqual([data.used,data.bureauUsed],[initial.used+extra,initial.bureauUsed+extra]);
    for (const suffix of ['', '?scope=current']) {
      const {items:[row]} = await admin('/admin/intake'+suffix);
      assert.equal(row.bureauUsed,data.bureauUsed);
    }
  }
  const old = await submitRequest(admin,'10-2024-8800001');
  await setDate(old,previous);
  await checkUsage(0);
  await setDate(old,start);
  await checkUsage(1);
  const lookup = await admin('/applications/lookup','POST',{applicationNumber:'10-2024-8800002'});
  const submit = expected => admin('/requests','POST',{lookupId:lookup.lookupId,claimSetId:lookup.claimSets[0].claimSetId},expected);
  await submit(409);
  await setDate(old,end);
  await checkUsage(0);
  await setDate(old,previous);
  const current = await submit(200);
  await checkUsage(1);
  await admin(policyPath,'PUT',{version:personal.version,limit:limit+1,bureauLimit});
  const other = await admin('/applications/lookup','POST',{applicationNumber:'10-2024-8800003'});
  const shared = expected => admin('/requests','POST',{lookupId:other.lookupId,claimSetId:other.claimSets[0].claimSetId},expected);
  await shared(409);
  await setDate(current,previous);
  const accepted = await shared(200);
  await checkUsage(1);
  await admin('/requests/'+old.requestId+'/cancel','POST',{});
  await checkUsage(1);
  await admin('/requests/'+accepted.requestId+'/cancel','POST',{});
  await checkUsage(0);
  console.log('Passed Korean calendar boundaries, monthly personal and bureau quotas, and cancellation by request month.');
}

async function checkManualUsage({admin,frontier,examiner,worker,request,readCase,model,second}) {
  const path='/requests/'+request.requestId+'/utilization';
  const manual=path+'/manual', auto=path+'?mode=after';
  const stats=async()=> (await frontier('/stats/monthly')).noticeStats;
  const detail=async(reason,filter='')=>(await frontier('/stats/monthly?detail=notice-cases&reason='+reason+filter))
    .items.find(item=>item.applicationNumber===request.applicationNumber);
  const matches=async grade=>(await frontier(cases+'?q='+request.applicationNumber+'&utilization='+grade)).total;
  const original=await stats();
  let current=await frontier(manual);
  assert.equal(current.decision,null);
  assert.equal(current.started,false);
  assert.equal(current.documents.length,8);
  const [a,b]=[model,second].map(name=>current.documents.find(d=>d.sources[0].model===name).citationId);
  const version=()=>({revision:current.revision,deliveryRevision:current.deliveryRevision});
  const save=async choice=>{current=await frontier(manual,'PUT',{...version(),...choice});};
  for (const actor of [examiner,worker]) {
    await actor(manual,'GET',undefined,403);
    await actor(manual,'PUT',{...version(),grade:'none'},403);
    await actor(manual,'DELETE',version(),403);
  }
  for (const choice of [{grade:'full'},{grade:'full',basis:'constructor'},{grade:'review'},
    {grade:'none',basis:'directGrant'},{grade:'none',citationIds:[a]},{grade:'partial'},
    {grade:'partial',citationIds:[a,a]},{grade:'partial',citationIds:['foreign-id']}])
    await frontier(manual,'PUT',{...version(),...choice},400);
  const prior=version();
  await save({grade:'full',basis:'fullMatch'});
  assert.equal((await admin(manual)).decision.grade,'full');
  assert.ok(current.decision.models.every(m=>m.grade==='full'));
  await admin(manual,'PUT',{...prior,grade:'none'},409);
  await frontier(manual,'DELETE',prior,409);
  assert.equal((await readCase()).manualGrade,'full');
  assert.equal(await matches('full'),1);
  assert.equal(await matches('unchecked'),0);
  // No simulated dispatch or history check is created by an override.
  const before=await stats();
  assert.deepEqual(before.total,original.total);
  assert.equal(before.targets,original.targets-1);
  assert.deepEqual(await frontier(auto+'&batch=1','POST',{lastChecked:''}),{outcome:'skipped'});
  await frontier(auto,'POST',{example:'pending'});
  assert.equal((await stats()).total.started,original.total.started);
  assert.equal((await readCase()).manualGrade,'full');
  const saved=await frontier(auto,'POST',{example:'unconfirmed'});
  assert.equal(saved.assessment.grade,'awaiting');
  assert.equal(await matches('error'),0);
  assert.equal((await stats()).retryable,original.retryable);
  assert.deepEqual(await frontier(auto+'&batch=1&retry=review','POST',{lastChecked:saved.assessment.checked}),{outcome:'skipped'});
  for (const basis of ['fullMatch','directGrant','noInventive']) {
    await save({grade:'full',basis});
    const counts=await stats();
    assert.equal(counts.total.started,original.total.started+1);
    assert.equal(counts.total[basis],original.total[basis]+1);
    assert.equal(counts.total.full,original.total.full+1);
    for (const m of counts.models) assert.equal(m.full,original.models.find(prev=>prev.model===m.model).full+1);
    const item=await detail('full');
    assert.equal(item.category,basis);
    assert.match(item.reason,/직권 판정/);
    assert.equal(item.requestId,null); // The saved notice has no findings to compare.
    assert.ok(item.dispatch);
  }
  await save({grade:'partial',citationIds:[b,a]});
  assert.deepEqual((await frontier(manual)).decision.citationIds,[b,a]);
  assert.deepEqual(current.decision.primaryModels,[second]);
  assert.equal((await detail('primaryMatch')).requestId,request.requestId);
  assert.equal((await detail('primaryMatch','&model='+second)).requestId,request.requestId);
  assert.equal(await detail('primaryMatch','&noticeModel='+model),undefined);
  assert.equal((await stats()).total.primaryMatch,original.total.primaryMatch+1);
  await save({grade:'partial',citationIds:[a]});
  assert.equal(await matches('partial'),1);
  assert.equal((await detail('primaryMatch','&noticeModel='+model)).requestId,request.requestId);
  assert.equal(await detail('primaryMatch','&model='+second),undefined);
  const notUsed=await detail('none','&model='+second);
  assert.equal(notUsed.category,'none');
  assert.equal(notUsed.requestId,null);
  await save({grade:'none'});
  assert.equal(await matches('none'),1);
  assert.equal((await stats()).total.primaryMatch,original.total.primaryMatch);
  assert.equal((await stats()).total.none,original.total.none+1);
  assert.equal((await frontier(manual,'DELETE',version())).decision,null);
  assert.deepEqual(await frontier(auto),saved);
  assert.equal(await matches('error'),1);
  assert.equal((await stats()).retryable,original.retryable+1);
  assert.equal((await readCase()).manualGrade,undefined);
  // Only the selected reference, not every hit from the same model, can be credited for novelty.
  const hit=await frontier(auto,'POST',{example:'novelty'});
  assert.equal(hit.assessment.novelty,true);
  current=await frontier(manual);
  await save({grade:'full',basis:'fullMatch'});
  assert.equal((await detail('fullMatch')).requestId,request.requestId);
  assert.equal((await detail('full')).requestId,request.requestId);
  await save({grade:'full',basis:'noInventive'});
  assert.equal((await detail('full')).requestId,null);
  const other=current.documents.find(d=>d.sources.some(s=>s.model===model && s.rank===2)).citationId;
  await save({grade:'partial',citationIds:[other]});
  assert.equal((await stats()).total.novelty,original.total.novelty);
  assert.equal(await detail('novelty','&model='+model),undefined);
  await save({grade:'partial',citationIds:[b,a]});
  assert.equal((await stats()).total.novelty,original.total.novelty+1);
  assert.equal((await detail('novelty','&model='+model)).requestId,request.requestId);
  assert.equal(await detail('primaryMatch','&model='+model),undefined);
  assert.equal((await detail('primaryMatch','&model='+second)).requestId,request.requestId);
  await save({grade:'none'});
  assert.equal((await stats()).total.novelty,original.total.novelty);
  await frontier(manual,'DELETE',version());
  console.log('Passed scoped manual decisions, ordered references, real dispatch gating, model totals, batch protection and restore.');
}

async function checkFamilyUsage({db,frontier,examiner,request,second}) {
  const {requestId:id}=request;
  const base='/requests/'+id+'/utilization';
  const targets='/stats/monthly?detail=notice-targets&retry=family';
  const items=async()=> (await frontier(targets)).items;
  const stats=async()=> (await frontier('/stats/monthly')).noticeStats;
  const post=(item,actor=frontier,status=200)=>actor(base+'?mode='+item.mode+'&batch=1&retry=family','POST',
    {lastChecked:item.lastChecked,example:'grant'},status);
  const {evaluate,selectHistory}=await loadModule('app/lib/portal/utilization.ts');
  await db.prepare(`UPDATE portal_citations SET citation=json_set(citation,'$.documentNumber','WO2015999991A1')
    WHERE result_id IN (SELECT result_id FROM portal_jobs WHERE request_id=? AND model=?)`).bind(id,second).run();
  const seed=async (mode,example,expected)=>{
    const {assessment:fresh}=await frontier(base+'?mode='+mode,'POST',{example});
    assert.equal(fresh.grade,'full');
    assert.equal(fresh.family.before,expected);
    const match=fresh.notices[0].findings.at(-1);
    assert.equal(match.links[0].basis,'simple');
    assert.equal(match.matches[0].model,second);
    const deliveries=fresh.models.map(m=>({...m,citations:[{kind:'patent',rank:1,name:m.model===second?'WO2015999991A1':'KR20190001234A'}]}));
    for (const n of fresh.notices) for (const f of n.findings) delete f.links;
    const old={...fresh,...evaluate(selectHistory(fresh.history,mode,fresh.requested),fresh.notices,deliveries)};
    delete old.family;
    assert.equal(old.grade,expected);
    await db.prepare('UPDATE portal_utilization SET assessment=? WHERE request_id=? AND mode=?')
      .bind(JSON.stringify(old),id,mode).run();
    return old;
  };
  const legacy=await seed('after','sequence','partial');
  const before=await stats();
  const [target]=await items();
  assert.equal(target.requestId,id);
  assert.equal(target.mode,'after');
  assert.equal(before.familyTargets,1);
  assert.equal((await frontier(targets+'&model=nonexistent')).items.length,0);
  assert.equal((await items()).length,1);
  await examiner(targets,'GET',undefined,403);
  await post(target,examiner,404); // Another examiner cannot see the underlying request.
  assert.deepEqual(await post({...target,lastChecked:''}),{outcome:'skipped'});
  assert.deepEqual(await post({...target,mode:'latest'}),{outcome:'skipped'});
  // Finish the examiner's ratings so a Frontier decision can race with a stale target list.
  for (const job of request.jobs) {
    const result=await db.prepare('SELECT result_id AS id FROM portal_jobs WHERE id=?').bind(job.jobId).first();
    await db.prepare(`INSERT INTO portal_evaluations(result_id,owner,comment,updated)
      SELECT ?,owner,'',created FROM portal_requests WHERE id=?`).bind(result.id,id).run();
  }
  const state=await frontier(base+'/manual');
  const saved=await frontier(base+'/manual','PUT',{deliveryRevision:state.deliveryRevision,revision:null,grade:'none'});
  assert.equal((await stats()).familyTargets,0);
  assert.deepEqual(await items(),[]);
  assert.deepEqual(await post(target),{outcome:'skipped'});
  assert.deepEqual((await frontier(base+'?mode=after')).assessment,legacy);
  await frontier(base+'/manual','DELETE',{deliveryRevision:saved.deliveryRevision,revision:saved.revision});
  const results=await Promise.all([post(target),post(target)]);
  assert.deepEqual(results.map(v=>v.outcome).sort(),['full','skipped']);
  assert.ok(results.some(v=>v.changed));
  const next=(await frontier(base+'?mode=after')).assessment;
  assert.equal(next.checked,legacy.checked);
  assert.deepEqual(next.history,legacy.history);
  assert.deepEqual(next.selected,legacy.selected);
  assert.equal(next.family.before,'partial');
  assert.equal(next.grade,'full');
  assert.equal(next.models.find(m=>m.model===second).novelty,true);
  const after=await stats();
  assert.equal(after.total.started,before.total.started);
  assert.equal(after.total.full,before.total.full+1);
  assert.equal(after.total.partial,before.total.partial-1);
  assert.equal(after.familyTargets,0);
  assert.deepEqual(await post(target),{outcome:'skipped'});
  await db.prepare("DELETE FROM portal_utilization WHERE request_id=? AND mode='after'").bind(id).run();
  await seed('latest','none','none');
  const [recent]=await items();
  assert.equal(recent.mode,'latest');
  assert.equal((await post(recent)).outcome,'full');
  assert.equal((await frontier(base+'?mode=after')).assessment,null);
  assert.equal((await stats()).familyTargets,0);
  console.log('Passed saved partial/none family reassessment, role, scope, manual exclusions, concurrency and timestamps.');
}

async function checkCatalog(admin, worker) {
  const policyPath = '/admin/bureaus/' + encodeURIComponent('샘플') + '/policy';
  const frontier = client();
  await frontier('/auth/login','POST',{sampleRole:'frontier'});
  const policy = await admin(policyPath);
  assert.equal(policy.bureauLimit, null);
  assert.equal(policy.requestsPaused, false);
  assert.equal(policy.maxCitations, 7);
  const [model, second] = policy.models;
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0,10);
  const current = {model,modelVersion:'GPT-test',version:'v2',description:'담당자용 설명',effectiveDate:today,content:'  샘플 검색 지시문\n두 번째 줄\n'};
  const earlier = {...current, version:'v1', modelVersion:'old', effectiveDate:'2020-01-01'};
  const scheduled = {...current, version:'v3', modelVersion:'next', effectiveDate:'2099-01-01'};
  for (const prompts of [
    null, [null], [current, {...earlier, version:'V2'}], [current, {...earlier, effectiveDate:today}],
    [{...current, effectiveDate:'2025-02-29'}], [{...current, model:'unknown'}], [{...current, modelVersion:''}],
    [{...current,selected:true}, {...earlier,selected:true}], [{...current, selected:'false'}], [{...current, content:'a'.repeat(16001)}],
    [{...current, selected:true, disabled:true}], [{...current, disabled:'false'}],
  ]) await admin(policyPath,'PUT',{...policy, prompts},400);
  const prompts = [scheduled, current, earlier, {...scheduled,model:second}, {...current,model:'Inactive'}];
  const saved = await frontier(policyPath,'PUT',{...policy, prompts, inactiveModels:['Inactive'], bureauLimit:2});
  assert.deepEqual(await admin(policyPath), saved);
  const limits = await admin(policyPath,'PUT',{models:policy.models, limit:8, version:saved.version});
  assert.equal(limits.bureauLimit, 2);
  assert.equal(limits.maxCitations, 7);
  assert.deepEqual(await frontier(policyPath), limits);
  await frontier(policyPath,'PUT',saved,409);
  assert.deepEqual(limits.prompts, prompts);
  const mine = await submitRequest(admin,'10-2024-8100001');
  const examiner = client();
  await examiner('/auth/login','POST',{sampleRole:'examiner'});
  await examiner(policyPath,'GET',undefined,403);
  await examiner(policyPath,'PUT',limits,403);
  const other = await submitRequest(examiner,'10-2024-8100002');
  const filteredJobs = '/jobs?includeModels=1&state=queued&model=' + encodeURIComponent(model) + '&limit=1';
  const firstJob = await frontier(filteredJobs);
  assert.equal((await frontier(filteredJobs + '&page=1')).pages,2);
  const secondJob = await frontier(filteredJobs + '&page=2');
  assert.equal(secondJob.pages,2);
  assert.deepEqual(secondJob.items,(await frontier(filteredJobs + '&cursor=' + encodeURIComponent(firstJob.nextCursor))).items);
  assert.deepEqual(secondJob.models,firstJob.models);
  assert.equal((await frontier(filteredJobs + '&q=8100002&page=1')).pages,1);
  assert.equal((await frontier(filteredJobs + '&q=8100003&page=1')).pages,0);
  await frontier(filteredJobs + '&page=0','GET',undefined,400);
  const utilize = '/requests/' + mine.requestId + '/utilization?mode=after';
  await examiner(utilize,'GET',undefined,404);
  await examiner(utilize,'POST',{},404);
  await admin(utilize,'POST',{},400);
  assert.ok(other.jobs.every(j => !j.prompt));
  assert.deepEqual(mine.jobs.map(j => j.prompt),[current, undefined]);
  for (const path of ['/requests?includeDemo=1&overview=1', '/admin/deliveries/requests?overview=1']) {
    const overview = await admin(path);
    assert.deepEqual([overview.used, overview.bureauUsed, overview.bureauLimit], [1, 2, 2]);
  }
  const paused = await frontier(policyPath,'PUT',{...limits,requestsPaused:true,prompts:[]});
  assert.equal((await admin('/admin/deliveries/requests?overview=1')).requestsPaused, true);
  assert.equal((await admin('/requests?includeDemo=1')).requestsPaused, true);
  const all = await admin('/requests?includeDemo=1');
  assert.deepEqual([all.items.length,all.used,all.limit],[11,1,8]);
  assert.deepEqual(all.items.filter(r => !r.demo).map(r => r.requestId),[mine.requestId]);
  const mixedOverview = await admin('/requests?includeDemo=1&overview=1&status=searching');
  assert.deepEqual(mixedOverview.items.map(r => r.requestId),[mine.requestId]);
  assert.equal(mixedOverview.counts.all,11);
  await checkRequestOrder(admin, all.items, mine);
  assert.equal((await examiner('/requests?overview=1')).counts.all,1);
  const listed = all.items.find(r => !r.demo).jobs.find(j => j.model === model).prompt;
  assert.equal(listed.version,'v2');
  assert.ok(!('content' in listed));
  assert.ok((await examiner('/requests')).items[0].jobs.every(j => !j.prompt));
  assert.equal((await examiner('/requests')).items.length,1);
  assert.equal((await admin('/stats/monthly')).requests,2);
  const combined = await admin('/stats/monthly?all=1&includeDemo=1');
  assert.deepEqual([combined.requests,combined.jobs,combined.delivered],[12,14,10]);
  const bureauSheet = report.performanceTable(combined,true,'bureau');
  assert.deepEqual(bureauSheet.rows.map(row=>row.slice(0,4)),[['샘플',2,0,0],['데모',10,10,8]]);
  assert.equal(bureauSheet.rows[0][6],'—');
  assert.equal(bureauSheet.rows[0][8],'—');
  assert.equal(bureauSheet.total[1],12);
  for (const b of combined.bureauPerformance) {
    const scope = '/stats/monthly?all=1&includeDemo=1&drillBureau='+encodeURIComponent(b.bureau);
    const single = await admin(scope);
    assert.deepEqual(report.breakdowns(single,'division'),['division']);
    assert.equal(single.applications,b.applications);
    assert.equal(single.deliveredApplications,b.deliveredApplications);
    assert.equal(single.evaluatedApplications,b.evaluatedApplications);
    const totals=report.scoreTotals(single.models);
    for (const {key} of report.scoreBands) assert.equal(b[key],totals[key]);
    assert.ok(single.divisionPerformance.every(d=>d.bureau===b.bureau));
    for (const row of single.divisionPerformance) {
      const byDivision=await admin(scope+'&division='+encodeURIComponent(row.division));
      assert.deepEqual(report.breakdowns(byDivision,'model'),['model']);
      const {rows:models,total}=report.performanceRows(byDivision,false,'model');
      assert.deepEqual(models.map(m=>m.model),byDivision.models.map(m=>m.model));
      assert.equal(total.ratings,row.ratings);
      assert.equal(total.notice.started,row.notice?.started??0);
      assert.deepEqual(byDivision.divisionPerformance,[row]);
      assert.equal(byDivision.models.reduce((n,m)=>n+m.ratings,0),row.ratings);
      assert.equal(byDivision.noticeStats.total.started,row.notice?.started??0);
    }
    assert.deepEqual((await admin(scope+'&detail=filters')).divisions, single.divisionPerformance.map(d=>d.division));
    assert.ok((await admin(scope+'&detail=applications')).items.every(r=>r.bureau===b.bureau));
    await frontier('/stats/monthly?drillBureau='+encodeURIComponent(b.bureau),'GET',undefined,403);
  }
  assert.equal((await admin('/stats/monthly?drillBureau='+encodeURIComponent('샘플 납품 데모'))).requests,0);
  assert.equal((await admin('/stats/monthly?includeDemo=1&detail=applications')).items.length,14);
  assert.equal((await admin('/stats/monthly?includeDemo=1&detail=filters')).examiners.length,7);
  assert.equal((await admin('/stats/monthly?includeDemo=1&examiner=' + encodeURIComponent('가상01'))).requests,2);
  assert.equal((await worker('/jobs')).items.length,4);
  const version = '/stats/monthly?model=' + model;
  assert.deepEqual((await admin(version + '&detail=versions')).items,[{modelVersion:'GPT-test',promptVersion:'v2'}]);
  assert.equal((await admin(version + '&modelVersion=GPT-test')).requests,2);
  assert.equal((await admin(version + '&promptVersion=v3')).requests,0);
  const records = await admin(cases + '?state=pending&model=' + model);
  assert.equal(records.total,2);
  assert.ok(records.items.every(r => !r.demo && r.jobs.length === 2 && r.jobs.some(j => j.promptVersion === 'v2')));
  assert.equal((await admin(cases + '?includeDemo=1')).total,12);
  for (const job of other.jobs) {
    const path = '/jobs/' + job.jobId;
    const registered = job.model === model;
    assert.deepEqual((await frontier(path)).prompt,registered ? current : undefined);
    assert(!('prompt' in await worker(path)));
    const {leaseId} = await worker(path + '/claim','POST',{});
    const payload = {model:job.model,claimSetId:job.claimSetId,citations:[],
      overallReportMd:registered ? '## 종합 보고서' : ''};
    const receipt = await worker(path + '/results','POST',{leaseId,payload});
    const result = '/results/' + receipt.resultId;
    const original = (await examiner(result)).payload;
    assert.equal(original.shortfallReason,'');
    assert.equal(original.overallReportMd,payload.overallReportMd);
    assert.deepEqual([original.modelVersion,original.methodVersion,original.searchedAt],
      [registered ? 'GPT-test' : '',registered ? 'v2' : '',receipt.deliveredAt]);
    await worker(result,'PUT',{version:1,payload:{...payload,modelVersion:'changed',methodVersion:'new',searchedAt:earlier.effectiveDate + 'T00:00:00Z'}});
    assert.deepEqual((await examiner(result)).payload,original);
    const {resultVersionId} = await examiner(result);
    await examiner(result + '/evaluation','PUT',{resultVersionId,ratings:[]});
  }
  const stats = await admin('/stats/monthly');
  assert.equal(stats.versions.find(v => v.model===model).methodVersion,'v2');
  // The examiner completed both jobs for one request. Count that request only once.
  const progress = report.reportTables(stats, false, 'screen');
  assert.deepEqual(progress.groups.total, ['전체', 2, 1, 0, 1, '50.0%']);
  assert.deepEqual(progress.accounts.total.slice(2), [2, 1, 0, 1, '50.0%']);
  assert.deepEqual(progress.performance.total, ['전체', '0.0%', '—', '—', '0 / 1', '—', 0]);
  assert.equal(progress.paired.rows.length, 2);
  assert.ok(progress.paired.rows.every(row => row[2] === '0.0%' && row[3] === '—'));
  const query = version + '&includeDemo=1&modelVersion=GPT-test&promptVersion=v2';
  const summary = await admin(query);
  assert.deepEqual([summary.requests,summary.jobs,summary.delivered,summary.complete],[2,2,1,1]);
  assert.equal((await admin(query + '&detail=applications')).items.filter(r => r.promptVersion==='v2').length,2);
  assert.equal((await admin(query + '&summary=1')).requests,2);
  assert.equal((await admin(version + '&modelVersion=GPT-test&promptVersion=v1')).requests,0);
  const evaluated = await admin(cases + '?state=evaluated');
  assert.equal(evaluated.total,1);
  assert.deepEqual(evaluated.items[0].evaluation,{documents:0,cited:0,avgScore:null});
  const completedByExaminer = await examiner('/requests?overview=1&status=evaluated');
  assert.deepEqual(completedByExaminer.items[0].evaluation,evaluated.items[0].evaluation);
  assert.equal((await admin('/requests?overview=1&status=evaluated')).items.length,0);
  assert.equal((await admin(references + '?includeDemo=1')).total,30);
  assert.equal((await admin('/stats/monthly?includeDemo=1')).complete,9);
  const job = mine.jobs[0];
  const path = '/jobs/' + job.jobId;
  const {leaseId} = await worker(path + '/claim','POST',{});
  const inProgress = cases + '?state=in_progress';
  assert.deepEqual((await admin(inProgress)).items.map(item => item.requestId), [mine.requestId]);
  assert.equal((await admin(cases + '?state=partial')).total,0);
  const payload = {model:job.model,claimSetId:job.claimSetId,
    citations:[{rank:1,kind:'npl',title:'이전 문헌'}]};
  const receipt = await worker(path + '/results','POST',{leaseId,payload});
  assert.equal((await admin(references)).items[0].referenceTitle,'이전 문헌');
  // Keep the work visible even when the requester or the PC key owner is the administrator.
  for (const list of [cases, references]) {
    const visible = await frontier(list);
    const full = await admin(list);
    assert.equal(visible.total, full.total);
    assert.ok(full.items.some(row => row.examiner === 'sample-admin'));
    assert.equal(visible.items.find(row => row.requestId === mine.requestId).examiner, '');
    assert.ok(!JSON.stringify(visible).includes('sample-admin'));
    assert.deepEqual((await frontier(list + '?detail=filters')).examiners, list === cases ? ['sample-examiner'] : []);
    assert.equal((await frontier(list + '?examiner=sample-admin')).total, 0);
    assert.equal((await frontier(list + '?q=sample-admin')).total, 0);
  }
  assert.equal((await frontier(references)).items[0].author, '');
  assert.equal((await admin(references)).items[0].author, 'sample-admin');
  const assessed = (await frontier(utilize,'POST',{example:'sequence'})).assessment;
  assert.equal(assessed.grade,'partial');
  assert.equal(assessed.outstanding,1);
  const active = (await frontier('/stats/monthly')).noticeStats;
  assert.equal(active.total.partial,1);
  assert.equal(active.models.find(m=>m.model===second).started,0);
  assert.deepEqual((await admin(utilize)).assessment,assessed);
  await worker('/results/' + receipt.resultId,'PUT',{version:1,payload:{...payload,
    citations:[{rank:1,kind:'npl',title:'수정 문헌'}]}});
  assert.deepEqual(await frontier(utilize),{stale:true,assessment:null});
  const stale = (await frontier('/stats/monthly')).noticeStats.total;
  assert.deepEqual([stale.started,stale.unresolved,stale.none,stale.partial],[1,1,0,0]);
  assert.deepEqual([stale.novelty,stale.primaryMatch],[0,0]);
  assert.match((await frontier('/stats/monthly?detail=notice-cases')).items[0].reason,/납품본이 변경/);
  assert.deepEqual(await frontier(utilize+'&batch=1','POST',{lastChecked:assessed.checked,example:'defect'}),{outcome:'skipped'});
  assert.equal((await admin('/requests')).items[0].assessments[0].stale,true);
  assert.equal('assessments' in (await admin('/requests?overview=1')).items[0],false);
  assert.equal((await admin(utilize,'POST',{example:'defect'})).assessment.grade,'full');
  assert.equal((await admin('/results/' + receipt.resultId + '/evaluation')).evaluation,null);
  const latest = await admin(references + '?state=waiting');
  assert.equal(latest.total,1);
  assert.equal(latest.items[0].version,2);
  assert.equal(latest.items[0].referenceTitle,'수정 문헌');
  assert.equal((await admin(references + '?q=' + encodeURIComponent('이전 문헌'))).total,0);
  // Partially delivered requests share the in-progress filter, but keep their delivery details.
  const partial = await admin(cases + '?state=partial');
  assert.equal(partial.total,1);
  assert.equal(partial.items[0].delivered,1);
  assert.deepEqual(await admin(inProgress),partial);
  assert.deepEqual((await frontier(inProgress)).items.map(item => item.requestId), [mine.requestId]);
  // Claiming, delivering, revising and evaluating pre-existing jobs all work during a pause.
  const open = await admin(policyPath,'PUT',{...paused,bureauLimit:null,requestsPaused:false});
  assert.equal(open.bureauLimit, null);
  const withdrawn = await submitRequest(examiner,'10-2024-8100003');
  await examiner('/requests/' + withdrawn.requestId + '/cancel','POST',{});
  for (const path of ['/requests?limit=1', '/requests?overview=1&limit=1']) {
    const remaining = await examiner(path);
    assert.deepEqual(remaining.items.map(r => r.requestId), [other.requestId]);
    assert.equal(remaining.nextCursor, undefined);
    assert.equal(remaining.used, 1);
  }
  const search = await examiner('/requests?overview=1&q=' + withdrawn.applicationNumber);
  assert.deepEqual(search.items, []);
  assert.equal(search.counts.all, 0);
  const cancelled = await examiner('/requests?overview=1&status=cancelled');
  assert.deepEqual(cancelled.items, []);
  assert.deepEqual(cancelled.counts, {all:1,searching:0,waiting:0,reviewing:0,evaluated:1,cancelled:0});
  assert.equal((await admin(cases + '?state=cancelled')).items[0].requestId,withdrawn.requestId);
  assert.equal((await admin('/stats/monthly')).requests,2);
  console.log('Passed current-revision literature, partial delivery and cancelled case checks.');
  console.log('Passed mixed lists, owner isolation, filtered statistics, dated prompt snapshots and automatic delivery metadata.');

  const manual = {...earlier, effectiveDate:'', content:'별도 버전'};
  const draft = {...scheduled, effectiveDate:''};
  const secondPrompt = {...current, model:second};
  const reset = await admin(policyPath);
  const catalog = [{...earlier, version:'v0'}, current, {...manual, effectiveDate:undefined},
    draft, {...scheduled, version:'v4'}, {...secondPrompt, selected:true}];
  const toggle = (policy, target, active) => frontier(policyPath,'PUT',{
    version:policy.version, prompts:setPromptActive(policy.prompts, target, active),
  });
  const pinned = await toggle({...reset, prompts:catalog}, manual, true);
  assert.deepEqual(await admin(policyPath), pinned);
  assert.equal(pinned.prompts.find(p => p.version === manual.version).effectiveDate, '');
  await admin(policyPath,'PUT',reset,409);
  const pinnedRequest = await submitRequest(admin,'10-2024-8100004');
  assert.deepEqual(pinnedRequest.jobs.map(j => j.prompt), [manual,secondPrompt]);
  const replaced = await toggle(pinned, current, true);
  assert.deepEqual(replaced.prompts.filter(p => p.selected), [{...current, selected:true}, {...secondPrompt, selected:true}]);
  const switched = await submitRequest(admin,'10-2024-8100006');
  assert.deepEqual(switched.jobs.map(j => j.prompt), [current,secondPrompt]);
  const disabled = await toggle(replaced, current, false);
  assert.deepEqual(await admin(policyPath), disabled);
  assert.deepEqual(disabled.prompts.filter(p => p.disabled).map(p => p.effectiveDate), [earlier.effectiveDate, today, scheduled.effectiveDate]);
  const off = await submitRequest(admin,'10-2024-8100007');
  assert.deepEqual(off.jobs.map(j => j.prompt), [undefined,secondPrompt], 'A dated version must not take over after deactivation');
  assert.deepEqual((await frontier('/jobs/' + switched.jobs[0].jobId)).prompt, current);
  // Legacy clients can still explicitly restore date-based selection.
  await admin(policyPath,'PUT',{...disabled,prompts:[current, draft, {...manual,selected:false}, {...scheduled,model:second}]});
  const automatic = await submitRequest(admin,'10-2024-8100005');
  assert.deepEqual(automatic.jobs.map(j => j.prompt), [current, undefined]);
  assert.deepEqual((await frontier('/jobs/' + pinnedRequest.jobs[0].jobId)).prompt, manual);
  assert.equal((await admin(version + '&promptVersion=v1')).requests, 1);
  console.log('Passed prompt activation, replacement, deactivation, legacy dates and frozen job prompts across models.');

  // The request average is 25/8. Using the rounded first model average (3.33) would give 3.12.
  const scores = [[5,3,2],[5,4,2,2,2]];
  const caseQuery = new URLSearchParams({model, q:automatic.applicationNumber});
  const readCase = async () => (await frontier(cases + '?' + caseQuery)).items[0];
  const readMine = async () => (await admin('/requests?overview=1&q=' + automatic.applicationNumber)).items[0];
  for (const [index,job] of automatic.jobs.entries()) {
    const path = '/jobs/' + job.jobId;
    const {leaseId} = await worker(path + '/claim','POST',{});
    const citations = scores[index].map((_,i) => ({rank:i+1,kind:'npl',title:job.model + ' 문헌 ' + (i+1)}));
    const receipt = await worker(path + '/results','POST',{leaseId,payload:{model:job.model,claimSetId:job.claimSetId,citations}});
    const result = '/results/' + receipt.resultId;
    const {payload,resultVersionId} = await admin(result);
    const ratings = payload.citations.map(({citationId,rank}) => {
      const score = scores[index][rank-1];
      return {citationId,rank,score,cited:score === 3 ? null : score >= 4};
    });
    const before = await readCase();
    assert.equal(before.state,index ? 'rating' : 'partial');
    assert.equal((await frontier(inProgress + '&' + caseQuery)).total,index ? 0 : 1);
    await frontier('/requests/'+automatic.requestId+'/utilization/manual','GET',undefined,409);
    await frontier('/requests/'+automatic.requestId+'/utilization/manual','PUT',{grade:'none'},409);
    assert.equal(before.evaluation,undefined);
    assert.equal((await frontier(cases + '?' + caseQuery + '&utilization=unchecked')).total,0);
    assert.equal((await readMine()).evaluation,undefined);
    await admin(result + '/evaluation','PUT',{resultVersionId,ratings});
  }
  const completed = await readCase();
  assert.equal(completed.state,'evaluated');
  assert.equal((await frontier(cases + '?' + caseQuery + '&utilization=unchecked')).total,1);
  assert.deepEqual(completed.evaluation,{documents:8,cited:3,avgScore:3.13});
  assert.deepEqual(completed.jobs.map(j => j.avgScore),[3.33,3]);
  const reviewed=await frontier(ratingsPath);
  assert.equal(reviewed.total,8);
  assert.equal((await frontier(ratingsPath+'&citation=cited')).total,completed.evaluation.cited);
  assert.equal(reviewed.items.reduce((sum,r)=>sum+r.score,0),25);
  assert.deepEqual((await readMine()).evaluation,completed.evaluation);
  assert.equal((await examiner('/requests?overview=1&q=' + automatic.applicationNumber)).items.length,0);
  console.log('Passed matching completed evaluations across personal and admin lists, document weighting and owner isolation.');

  // The first model provides one document, its peer provides the other. Combined coverage is full.
  for (const [i,job] of pinnedRequest.jobs.entries()) {
    const root = '/jobs/' + job.jobId;
    const {leaseId} = await worker(root+'/claim','POST',{});
    const citations = [{rank:1,kind:'patent',documentNumber:i ? 'US20160099987A1' : 'KR20190001234A'}];
    await worker(root+'/results','POST',{leaseId,payload:{model:job.model,claimSetId:job.claimSetId,citations}});
  }
  const url = '/requests/' + pinnedRequest.requestId + '/utilization?mode=';
  const {assessment:sequence}=await frontier(url+'after','POST',{example:'sequence'});
  await frontier(url+'latest','POST',{example:'sequence'});
  const frontierStats = await frontier('/stats/monthly');
  assert.ok(!('accounts' in frontierStats) && !('divisions' in frontierStats));
  assert.ok(!('bureauPerformance' in frontierStats));
  assert.deepEqual(report.breakdowns(frontierStats),['model','division']);
  const notices = frontierStats.noticeStats;
  const perDivision = frontierStats.divisionPerformance;
  assert.ok(perDivision.length > 0);
  const selected=await frontier('/stats/monthly?division='+encodeURIComponent(perDivision[0].division));
  assert.deepEqual(report.breakdowns(selected,'model'),['model']);
  assert.deepEqual(selected.divisionPerformance,[perDivision[0]]);
  assert.deepEqual(report.performanceRows(selected,false,'model').rows.map(m=>m.model),selected.models.map(m=>m.model));
  for (const key of ['delivered','started','full','novelty','primaryMatch']) {
    assert.equal(perDivision.reduce((sum,d)=>sum+(d.notice?.[key]??0),0),notices.total[key]);
  }
  assert.deepEqual(notices.total,{model:null,delivered:4,checked:2,started:2,full:2,partial:0,none:0,unresolved:0,
    directGrant:0,noInventive:2,fullMatch:0,novelty:1,primaryMatch:1});
  // Both citations negate novelty, including the second model's 인용발명 2. The union is one request.
  assert.deepEqual(notices.models.map(m=>[m.model,m.started,m.full,m.partial,m.primaryMatch]),[[model,2,1,1,1],[second,1,0,1,1]]);
  const filteredStats = await frontier(version+'&promptVersion=v1');
  const filtered = filteredStats.noticeStats;
  // Exercise the same query builder used for official reports with demo rows present.
  const official = '/stats/monthly?' + statsQuery({all:'1'});
  const byBureau = await admin(official);
  const oneBureau = await admin('/stats/monthly?' + statsQuery({drillBureau:'샘플'}));
  for (const stats of [byBureau,oneBureau]) {
    for (const key of ['applications','deliveredApplications','evaluatedApplications','models','divisionPerformance','cpcPerformance','noticeStats'])
      assert.deepEqual(stats[key],frontierStats[key],key);
    assert.ok(stats.accounts.every(r=>r.bureau==='샘플'));
  }
  assert.ok((await admin(official+'&detail=notice-targets')).items.every(item=>!item.demo));
  assert.ok((await admin(official+'&detail=filters')).examiners.every(id=>!id.startsWith('가상')));
  assert.deepEqual(byBureau.bureauPerformance.map(row=>row.notice),[notices.total]);
  assert.equal(byBureau.bureauPerformance[0].requests,byBureau.requests);
  assert.equal(byBureau.bureauPerformance[0].delivered,byBureau.delivered);
  assert.deepEqual((await admin(version+'&promptVersion=v1')).bureauPerformance[0].notice,filtered.total);
  assert.deepEqual(filteredStats.divisionPerformance.find(d=>d.delivered)?.notice,filtered.total);
  assert.deepEqual(filtered.total,{model:null,delivered:1,checked:1,started:1,full:0,partial:1,none:0,unresolved:0,
    directGrant:0,noInventive:0,fullMatch:0,novelty:1,primaryMatch:1});
  assert.equal((await admin('/stats/monthly?includeDemo=1')).noticeStats.total.started,9);
  const db=await sandbox.getD1Database('DB');
  // Simulate an older saved notice with both grounds, different matches and reversed extraction order.
  const first=sequence.notices[0];
  first.inventiveStep=true;
  const [one,two]=first.findings;
  first.findings.reverse();
  one.label='인용발명 제 1';
  one.novelty=false;
  sequence.models.find(m=>m.model===model).novelty=false;
  const primaryCounts=async()=>{
    await db.prepare("UPDATE portal_utilization SET assessment=? WHERE request_id=? AND mode='after'")
      .bind(JSON.stringify(sequence),pinnedRequest.requestId).run();
    const {total,models}=(await frontier('/stats/monthly')).noticeStats;
    return [total.primaryMatch,...models.map(m=>m.primaryMatch)];
  };
  assert.deepEqual(await primaryCounts(),[1,1,1]);
  // For inventive step alone, only the printed 1 qualifies, even if both AI results have rank 1.
  sequence.novelty=first.novelty=two.novelty=false;
  sequence.models.find(m=>m.model===second).novelty=false;
  assert.deepEqual(await primaryCounts(),[1,1,0]);
  assert.equal((await frontier('/stats/monthly?model='+model)).noticeStats.total.primaryMatch,1);
  assert.equal((await frontier('/stats/monthly?model='+second)).noticeStats.total.primaryMatch,0);
  one.label='인용발명 10';
  assert.deepEqual(await primaryCounts(),[0,0,0]); // Ignore later notices and the latest-mode grade.
  await frontier(url+'after','POST',{example:'inventive'});
  const inventiveStats=await frontier('/stats/monthly');
  const inventive=inventiveStats.noticeStats;
  assert.deepEqual([inventive.total.noInventive,inventive.total.fullMatch,inventive.total.novelty,inventive.total.primaryMatch],[1,1,0,1]);
  assert.equal(inventive.models.filter(row=>row.fullMatch===1).length,1);
  const matchPath='/stats/monthly?detail=notice-cases&reason=fullMatch';
  const matched=await frontier(matchPath);
  assert.deepEqual(matched.items.map(item=>[item.requestId,item.category]),[[pinnedRequest.requestId,'fullMatch']]);
  for (const row of inventive.models) {
    assert.equal((await frontier(matchPath+'&noticeModel='+row.model)).items.length,row.fullMatch);
  }
  const exported=report.reportTables(inventiveStats,false).notices;
  assert.deepEqual(['신규성 부정','주인용발명','신규성 부정률','주인용발명 활용률'].map(name=>exported.total[exported.columns.indexOf(name)]),
    [0,1,'0.0%','50.0%']);
  await db.prepare("UPDATE portal_utilization SET assessment=json_remove(assessment,'$.notices[0].inventiveStep') WHERE request_id=? AND mode='after'")
    .bind(pinnedRequest.requestId).run();
  const legacy=(await frontier('/stats/monthly')).noticeStats.total;
  assert.deepEqual([legacy.full,legacy.fullMatch,legacy.noInventive,report.unknownBasis(legacy)],[2,0,1,1]);
  assert.equal(legacy.primaryMatch,0);
  const missingPath='/stats/monthly?detail=notice-cases&reason=basis';
  const missing=await frontier(missingPath);
  assert.equal(missing.items.length,1);
  assert.equal(missing.items[0].category,'basis');
  assert.equal(report.noticeCount(legacy,'basis'),missing.items.length);
  assert.equal((await frontier(matchPath)).items.length,0);
  assert.equal((await frontier('/stats/monthly?detail=notice-cases&reason=full')).items.filter(item=>item.category==='basis').length,1);
  const basis=url+'after&basis=1';
  const {checked,requestId}=missing.items[0];
  assert.equal(requestId,pinnedRequest.requestId);
  const previous=(await frontier(url+'after')).assessment;
  assert.equal(previous.notices[0].inventiveStep,undefined);
  await frontier(basis,'POST',{checked:'stale'},409);
  await frontier(basis+'&batch=1','POST',{checked},400);
  await frontier(url+'latest&basis=1','POST',{checked},400);
  const changeStoredNotice=async assessment=>db.prepare("UPDATE portal_utilization SET assessment=? WHERE request_id=? AND mode='after'")
    .bind(JSON.stringify(assessment),requestId).run();
  for (const changed of ['sendNumber','date']) {
    const mismatch=structuredClone(previous);
    if (changed==='sendNumber') mismatch.selected[0]=mismatch.notices[0].event.sendNumber='연습-다른-통지';
    else mismatch.notices[0].event.date='2025-01-01';
    await changeStoredNotice(mismatch);
    assert.equal((await frontier(basis,'POST',{checked},502)).code,'NOTICE_RECHECK_FAILED');
    assert.deepEqual((await frontier(url+'after')).assessment,mismatch);
  }
  await changeStoredNotice(previous);
  assert.deepEqual(await frontier(basis,'POST',{checked}),{inventiveStep:true});
  previous.notices[0].inventiveStep=true;
  assert.deepEqual((await frontier(url+'after')).assessment,previous);
  assert.equal((await frontier(missingPath)).items.length,0);
  await frontier(basis,'POST',{checked},409);
  const updated=(await frontier('/stats/monthly')).noticeStats.total;
  assert.deepEqual([updated.full,updated.fullMatch,updated.primaryMatch],[2,1,1]);
  const cleared=async()=>db.prepare("UPDATE portal_utilization SET assessment=json_remove(assessment,'$.notices[0].inventiveStep') WHERE request_id=? AND mode='after'")
    .bind(requestId).run();
  const both=(await frontier(url+'after','POST',{example:'mixed'})).assessment;
  await cleared();
  assert.equal((await frontier(missingPath)).items.length,1);
  assert.deepEqual(await frontier(basis,'POST',{checked:both.checked}),{inventiveStep:true});
  assert.deepEqual((await frontier(url+'after')).assessment,both);
  const mixedCounts=(await frontier('/stats/monthly')).noticeStats.total;
  assert.deepEqual([mixedCounts.fullMatch,mixedCounts.novelty,mixedCounts.primaryMatch],[1,1,1]);
  await cleared();
  await frontier(url+'latest','POST',{example:'mixed'});
  assert.equal((await frontier(missingPath)).items.length,0);
  assert.equal((await frontier('/stats/monthly')).noticeStats.total.fullMatch,1);
  assert.equal((await frontier(url+'after')).assessment.notices[0].inventiveStep,undefined);
  const noveltyOnly=(await frontier(url+'after','POST',{example:'novelty'})).assessment;
  await cleared();
  assert.deepEqual(await frontier(basis,'POST',{checked:noveltyOnly.checked}),{inventiveStep:false});
  assert.deepEqual((await frontier(url+'after')).assessment,noveltyOnly);
  console.log('Passed manual ground checks, unchanged grades, same-dispatch reuse and simultaneous novelty and inventive step.');
  console.log('Passed combined AI coverage, filtered versions, exclusion of undelivered models and stale grades.');
  await checkManualUsage({admin,frontier,examiner,worker,request:automatic,readCase,model,second});
  await checkFamilyUsage({db,frontier,examiner,request:pinnedRequest,second});
}

async function checkActivityLog(admin, db) {
  const path = '/admin/activity?all=1&date=1999-02-01';
  await admin(path + '&page=0', 'GET', undefined, 400);
  await admin(path + '&result=invalid', 'GET', undefined, 400);
  await admin('/admin/activity?date=1999-02-29', 'GET', undefined, 400);
  // The failed provider calls above ran through the real API error handler.
  const error = await db.prepare(`SELECT * FROM portal_events WHERE bureau='샘플' AND action='system.error' AND resource='502'`).first();
  assert.ok(error && !error.detail && !error.actor);
  const job = await db.prepare(`SELECT r.id,r.number,j.result_id,j.model FROM portal_requests r
    JOIN portal_jobs j ON j.request_id=r.id WHERE r.bureau='샘플' AND j.result_id IS NOT NULL LIMIT 1`).first();
  const business = (action, resource, date='1999-02-01T00:00:00.000Z') => db.prepare(
    "INSERT INTO portal_events VALUES (?,'sample-examiner','샘플',?,?,?,'내부 전용')"
  ).bind(crypto.randomUUID(), action, resource, date);
  const login = (action, date) => db.prepare(
    "INSERT INTO portal_auth_events VALUES (?,'sample-examiner',?,'','샘플',?)"
  ).bind(crypto.randomUUID(), action, date);
  await db.batch([
    login('login.failure', '1999-01-31T14:59:59.999Z'),
    login('login.success', '1999-01-31T15:00:00.000Z'),
    login('login.success', '1999-02-01T00:00:00.000Z'),
    login('login.failure', '1999-02-01T14:59:59.999Z'),
    login('login.failure', '1999-02-01T15:00:00.000Z'),
    business('POST /requests', job.id), business('POST /jobs/test/results', job.result_id),
    business('POST /api/v2/assignments/test/jobs/test/deliveries', job.result_id),
    business('PUT /results/test', job.result_id), business('POST /requests/test/evaluation', job.result_id),
    business('system.error', '500'), business('POST /jobs/test/failure', 'test'),
    ...Array.from({length:18}, () => business('PUT /notice', '샘플')),
  ]);
  const first = await admin(path);
  assert.deepEqual(first.summary, {visitors:1, loginFailures:1, requests:1, deliveries:2, errors:1, total:28, failures:3});
  const last = await admin(path + '&page=2');
  assert.deepEqual([first.pages, first.items.length, last.items.length], [2,25,3]);
  const items = [...first.items, ...last.items];
  assert.equal(new Set(items.map(item => item.id)).size, 28);
  assert.equal(items[0].created,'1999-02-01T14:59:59.999Z');
  assert.equal(items.at(-1).created,'1999-01-31T15:00:00.000Z');
  const evaluated = items.find(item => item.action==='평가 완료');
  assert.equal(evaluated.target, job.number.slice(0,8) + '*******');
  assert.equal(evaluated.model, job.model);
  assert.ok(!JSON.stringify(items).includes(job.number) && !JSON.stringify(items).includes('내부 전용'));
  const failed = await admin(path + '&result=failure');
  assert.deepEqual(failed.items, items.filter(item => item.failed));
  assert.deepEqual(failed.summary, first.summary);
  assert.equal((await admin(path + '&result=success')).total, 25);
  assert.deepEqual(await admin(path), first);
  console.log('Passed daily activity, Korean day boundaries, masking, separate errors and login counts, filters and paging.');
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
  const browse = listPath + '?overview=1';
  const first = await admin(browse + '&status=waiting&limit=2');
  assert.deepEqual(first.counts,{all:10,searching:0,waiting:3,reviewing:0,evaluated:7,cancelled:0});
  assert.equal(first.items.length,2);
  const second = await admin(browse + '&status=waiting&limit=2&cursor=' + encodeURIComponent(first.nextCursor));
  assert.equal(second.items.length,1);
  assert.deepEqual(second.counts,first.counts);
  assert.ok(first.items.every(item => item.requestId !== second.items[0].requestId));
  const numbered = await admin(browse + '&status=waiting&limit=2&page=2');
  assert.equal(numbered.pages,2);
  assert.deepEqual(numbered.items,second.items);
  assert.equal((await admin(browse + '&limit=1&page=10')).items[0].requestId,items[9].requestId);
  await admin(browse + '&page=2&cursor=' + encodeURIComponent(first.nextCursor),'GET',undefined,400);
  const match = items.at(-1);
  const byNumber = await admin(browse + '&q=' + match.applicationNumber.replace(/-/g,''));
  assert.equal(byNumber.counts.all,1);
  assert.equal(byNumber.items[0].requestId,match.requestId);
  const byName = await admin(browse + '&q=' + encodeURIComponent(match.title));
  assert.ok(byName.items.some(item => item.requestId === match.requestId));
  const otherMonth = await admin(browse + '&month=1999-03');
  assert.deepEqual(otherMonth.months,first.months);
  assert.equal(otherMonth.counts.all,0);
  await admin(browse + '&month=2026-13','GET',undefined,400);
  await admin(browse + '&status=other','GET',undefined,400);
  assert.equal(new Set(items.map(r => r.applicationNumber)).size, 10);
  assert.ok(items.every(r => !r.canCancel && r.state==='complete' && r.jobs.length===1 && r.jobs[0].resultId));
  const summary = rootPath + '/stats/monthly';
  const combined = '/requests?includeDemo=1';
  const mixedStats = '/stats/monthly?includeDemo=1';
  const page1 = await admin(combined + '&limit=4');
  const page2 = await admin(combined + '&cursor=' + encodeURIComponent(page1.nextCursor));
  assert.deepEqual([...page1.items,...page2.items],items);
  const lastPage = await admin(combined + '&limit=4&page=3');
  assert.equal(lastPage.pages,3);
  assert.deepEqual(lastPage.items,items.slice(8));
  assert.ok(items.every(item => item.demo));
  assert.equal(page1.used,before.used);
  await admin('/jobs?includeDemo=1','GET',undefined,403);
  await admin(combined,'POST',{},403);
  assert.equal((await admin(mixedStats)).requests,10);
  const initial = await admin(summary);
  assert.deepEqual([initial.requests,initial.delivered,initial.complete,initial.documents], [10,10,7,30]);
  assert.deepEqual([initial.divisions.length,initial.accounts.length,initial.models.length], [4,5,2]);
  const applications = await admin(summary + '?detail=applications');
  assert.equal(applications.items.length, 10);
  checkReport(initial);
  assert.equal((await admin(summary + '?detail=filters')).examiners.length, 5);
  const result = '/results/' + items[0].jobs[0].resultId;
  await checkAdminRecords(admin);
  await checkNoticeStats(admin,items,db);
  for (const role of ['examiner','frontier']) {
    const other = client();
    await other('/auth/login','POST',{sampleRole:role});
    for (const path of managerPaths) {
      if (role === 'examiner') await other(path,'GET',undefined,403);
      else assert.deepEqual(await other(path), await admin(path));
    }
    for (const path of [listPath, summary, combined, mixedStats, ...restricted, rootPath + result, rootPath + result + '/download'])
      await other(path,'GET',undefined,403);
    await other(rootPath + result + '/evaluation','PUT',{},403);
  }
  const {key} = await admin('/me/api-keys','POST',undefined,201);
  const worker = client(key);
  for (const path of [listPath,combined,mixedStats,...restricted,...managerPaths]) await worker(path,'GET',undefined,403);
  await admin(result,'GET',undefined,404);
  await admin(result + '/evaluation','PUT',{},404);
  await admin(rootPath + result,'PUT',{},404);
  await admin(rootPath + '/jobs','GET',undefined,404);
  const variants = new Set();
  for (const item of items) {
    const {payload,canEvaluate,canReadEvaluation,canEdit} = await admin(rootPath + '/results/' + item.jobs[0].resultId);
    assert.ok(canReadEvaluation && !canEdit);
    assert.equal(canEvaluate,!item.jobs[0].evaluated);
    assert.deepEqual(payload.citations.map(c => c.kind), ['patent','patent','npl']);
    variants.add([!!payload.overallReportMd, payload.citations.some(c => c.reportMd)].join('/'));
  }
  assert.equal(variants.size, 4);
  assert.match(await admin(rootPath + result + '/download?part=combined'), /납품 데모/);
  const {payload,resultVersionId} = await admin(rootPath + result);
  const ratings = payload.citations.map(({citationId,rank}) => ({citationId,rank,score:4,cited:rank===1}));
  const evaluation = rootPath + result + '/evaluation';
  await admin(evaluation,'PUT',{resultVersionId,ratings:ratings.slice(1),comment:'미완료'},400);
  assert.equal((await admin(evaluation)).evaluation,null);
  await admin(evaluation,'PUT',{resultVersionId,ratings,comment:'데모 평가'});
  const completed = (await admin(evaluation)).evaluation;
  assert.equal(completed.comment,'데모 평가');
  assert.deepEqual(completed.ratings,ratings);
  assert.equal((await admin(summary)).complete,8);
  const assessed = (await admin(rootPath + '/cases?utilization=partial')).items;
  assert.deepEqual(assessed.map(item=>item.requestId),[items[0].requestId]);
  assert.deepEqual(assessed[0].assessments.map(s=>s.grade),['partial','full']);
  assert.equal((await admin(rootPath + '/cases?utilization=full&q=' + items[0].applicationNumber)).total,0);
  const mixed = [ratings[0], ratings[1], {...ratings[2],score:1}];
  await admin(evaluation,'PUT',{resultVersionId,ratings:mixed,comment:''},409);
  assert.deepEqual((await admin(evaluation)).evaluation,completed);
  assert.equal((await admin(rootPath + result)).canEvaluate,false);
  // Older builds could leave an unsubmitted edit alongside the published evaluation.
  const edit = {ratings:mixed,selectedCitationId:mixed[0].citationId,viewedAt:Date.now()};
  await db.prepare('UPDATE portal_evaluation_work SET draft=? WHERE result_id=?')
    .bind(JSON.stringify(edit),resultVersionId).run();
  const reviewPath = rootPath + '/requests/' + items[0].requestId + '/evaluation';
  const locked = await admin(evaluation + '?draft=1');
  assert.equal(locked.draft,null);
  assert.deepEqual(locked.evaluation,completed);
  const preview = await admin(reviewPath + '?preview=1');
  assert.equal(preview.models[0].hasDraft,false);
  assert.deepEqual(preview.models[0].documents.map(doc => doc.score),ratings.map(r => r.score));
  assert.deepEqual((await admin(reviewPath + '?progress=1')).completedJobIds,[items[0].jobs[0].jobId]);
  const listed = (await admin(listPath)).items.find(item => item.requestId===items[0].requestId);
  assert.equal(listed.evaluationState,'complete');
  assert.equal(listed.jobs[0].draftAt,undefined);
  await admin(reviewPath,'POST',{versions:preview.models},409);
  await admin(evaluation + '?draft=1','PUT',{resultVersionId,ratings:mixed,revision:locked.revision},409);
  await admin(reviewPath + '?memo=1','PUT',{memo:'수정',revision:null},409);
  await seed();
  assert.equal((await admin(summary + '?all=1')).complete, 8);
  const updated = (await admin(evaluation)).evaluation;
  assert.equal(updated.comment, '데모 평가');
  assert.deepEqual(updated.ratings, ratings);
  assert.deepEqual(await admin('/requests'), before);
  assert.equal((await admin('/jobs')).items.length, 0);
  const official = await admin('/stats/monthly?all=1');
  assert.equal(official.requests, 0);
  assert.deepEqual(official.delivery,{participants:0,timed:0,averageHours:null,expectedHours:null,daily:[]});
  assert.equal((await admin('/stats/monthly?detail=filters')).examiners.length, 0);
  console.log('Passed administrator-only deliveries, independent evaluation and report visibility, isolation and repeat import.');
  // A policy saved before bureau quotas keeps its personal and delivery limits.
  const legacy = { models:['chatgpt','claude'], limit:4, maxCitations:7, version:3 };
  await db.prepare('INSERT INTO portal_policies(bureau,version,policy) VALUES(?,?,?)')
    .bind('샘플', legacy.version, JSON.stringify(legacy)).run();
  await checkCatalog(admin,worker);
  // Multiple pages of sample requests must be filtered before LIMIT, including counts.
  for (let i=0;i<4;i++) {
    await db.batch(deliverySql('sample').map(sql=>db.prepare(sql.replaceAll('delivery-demo-sample-',`filter-${i}-`))));
  }
  const filtered = rootPath + '/cases?utilization=unchecked,partial';
  const pages = await Promise.all([1,2].map(n=>admin(filtered+'&page='+n)));
  assert.deepEqual(pages.map(p=>[p.total,p.pages,p.items.length]),[[30,2,25],[30,2,5]]);
  assert.equal(new Set(pages.flatMap(p=>p.items.map(item=>item.requestId))).size,30);
  console.log('Passed utilization filters, evaluation visibility, saved grades and pagination.');
  await checkMonthlyQuotas(admin,db);
  await checkDeliveryMetrics(admin,db);
  await checkActivityLog(admin,db);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM portal_events WHERE detail LIKE '%샘플 검색 지시문%'").first()).n,0);
} finally {
  await sandbox.dispose();
}
