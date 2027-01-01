import { integer, iso, required, value } from './common';
import { PUBLIC_BUREAUS } from '@/app/lib/bureaus';
import { versionSql, type Ctx } from './store';
import { noticeTargets } from './notice-checks';
import { noticeCases, noticeStatsSql } from './notice-stats';
import { deliveryReport, deliveryStatsSql } from './delivery-stats';
import { ratingDetails } from './rating-stats';
import { shiftMonth } from './analysis-period';
import { trendAnalysis, trendRange } from './trend-analysis';
import { usageAnalysis } from './usage-analysis';
import { deliveryAnalysis } from './delivery-analysis';
import { modelAnalysis } from './model-analysis';
import { fieldAnalysis } from './field-analysis';

export const requestMonth = "strftime('%Y-%m',r.created,'+9 hours')";
const cpcPrefix = "substr(upper(replace(replace(code.value,' ',''),char(9),'')),1,4)";
const validCpc = `code.type='text' AND ${cpcPrefix} GLOB '[A-Z][0-9][0-9][A-Z]'`;

// Both document scores and notice verdicts use the same set of groups. A request
// contributes at most once to each CPC subclass, even with several matching codes.
function requestGroups(byBureau: boolean) {
  return `, scoped AS (
    SELECT DISTINCT request_id,bureau,division FROM jobs
  ), request_groups AS (
    SELECT request_id,bureau,division,NULL AS cpc4 FROM scoped
    ${byBureau ? 'UNION ALL SELECT DISTINCT request_id,bureau,NULL,NULL FROM scoped' : ''}
    UNION ALL
    SELECT DISTINCT s.request_id,NULL,NULL,coalesce(${cpcPrefix},'미분류')
    FROM scoped s JOIN portal_requests r ON r.id=s.request_id
    LEFT JOIN json_each(r.cpc) code ON ${validCpc}
  ) `;
}

export function reportScope(c:Ctx) {
  const all = c.query.get('all') === '1';
  if (all) c.allow(c.admin);
  const bureaus = all && c.bureau!=='샘플' && !c.demo ? [...PUBLIC_BUREAUS] : [c.bureau];
  if (c.includeDemo) bureaus.push(c.demoBureau);
  const month = value(c.query.get('month'),7,true);
  if (month) required(/^\d{4}-(0[1-9]|1[0-2])$/.test(month),'의뢰월을 확인해 주세요.');
  const division = value(c.query.get('division'),200,true);
  const filters = [bureaus.length > 1 ? 'r.bureau IN (SELECT value FROM json_each(?))' : 'r.bureau=?'];
  const args = [bureaus.length > 1 ? JSON.stringify(bureaus) : c.bureau];
  return { filters, args, month, division };
}

// Each list depends only on the selectors above it. A filtered report must not hide its alternatives.
async function filterOptions(c:Ctx, scope:string, scopeArgs:string[], month:string, division:string, span:number) {
  const byMonth = scope + (month ? ' AND ' + requestMonth + ' BETWEEN ? AND ?' : '');
  const monthArgs = month ? [...scopeArgs, shiftMonth(month,1-span), month] : scopeArgs;
  const selected = byMonth + (division ? ' AND r.division=?' : '');
  const args = division ? [...monthArgs, division] : monthArgs;
  const lists = await c.db.batch<{item:string}>([
    c.sql(`SELECT DISTINCT ${requestMonth} AS item FROM portal_requests r WHERE ${scope} ORDER BY item DESC`, ...scopeArgs),
    c.sql(`SELECT DISTINCT r.division AS item FROM portal_requests r WHERE ${byMonth} ORDER BY item`, ...monthArgs),
    c.sql(`SELECT DISTINCT j.model AS item FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id
      WHERE ${selected} ORDER BY item COLLATE NOCASE`, ...args),
    c.sql(`SELECT DISTINCT upper(trim(code.value)) AS item FROM portal_requests r, json_each(r.cpc) code
      WHERE ${selected} AND code.type='text' AND trim(code.value)<>'' ORDER BY item`, ...args),
    ...(c.admin ? [c.sql(`SELECT DISTINCT coalesce(l.login_id,r.owner) AS item FROM portal_requests r
      LEFT JOIN portal_report_logins l ON l.user_id=r.owner WHERE ${selected} ORDER BY item COLLATE NOCASE`, ...args)] : []),
  ]);
  const [months, divisions, models, cpcs, examiners] = lists.map(list => list.results.map(row => row.item));
  return { months, divisions, models, cpcs, ...(c.admin ? { examiners } : {}) };
}

export async function monthlyStats(c:Ctx) {
  c.allow(c.staff);
  if (c.query.get('examiner')) c.allow(c.admin);
  const { filters, args, month, division } = reportScope(c);
  const drillBureau = value(c.query.get('drillBureau'),200,true);
  if (drillBureau) {
    // Narrow the existing scope, including the separate demo workspace.
    c.allow(c.admin);
    filters.push('r.bureau=?'); args.push(drillBureau);
  }
  // A subclass can overlap an exact CPC filter. Test membership without multiplying jobs.
  for (const name of ['cpc4', 'subclass']) {
    const cpc4 = value(c.query.get(name),4,true).toUpperCase();
    if (!cpc4) continue;
    const codes = `SELECT 1 FROM json_each(r.cpc) code WHERE ${validCpc}`;
    if (cpc4 === '미분류') filters.push(`NOT EXISTS(${codes})`);
    else {
      required(/^[A-Z][0-9]{2}[A-Z]$/.test(cpc4),'CPC 서브클래스를 확인해 주세요.');
      filters.push(name === 'cpc4' && c.query.get('primary') === '1'
        ? `(SELECT ${cpcPrefix} FROM json_each(r.cpc) code WHERE ${validCpc} ORDER BY code.key LIMIT 1)=?`
        : `EXISTS(${codes} AND ${cpcPrefix}=?)`);
      args.push(cpc4);
    }
  }
  filters.push('r.cancelled IS NULL');
  const detail = c.query.get('detail');
  const span = Number(c.query.get('span') || 1);
  required([1,3,6,12].includes(span) && (month || span===1), '조회 기간을 확인해 주세요.');
  const trend = detail === 'trend-analysis' ? trendRange(month, span, c.query.get('compare')) : undefined;
  if (detail === 'filters') return filterOptions(c, filters.join(' AND '), args, month, division, span);
  if (month) {
    filters.push(requestMonth + ' BETWEEN ? AND ?');
    args.push(trend?.start ?? shiftMonth(month,1-span), month);
  }
  if (division) { filters.push('r.division=?'); args.push(division); }
  const model = value(c.query.get('model'), 40, true);
  const modelVersion = value(c.query.get('modelVersion'), 120, true);
  const promptVersion = value(c.query.get('promptVersion'), 120, true);
  const versionsOnly = c.query.get('detail') === 'versions';
  required(model || !(versionsOnly || modelVersion || promptVersion), 'AI 모델을 먼저 선택해 주세요.');
  if (model) { filters.push('j.model=?'); args.push(model); }
  if (c.query.get('examiner')) {
    filters.push('coalesce((SELECT login_id FROM portal_report_logins WHERE user_id=r.owner),r.owner)=?');
    args.push(value(c.query.get('examiner')).normalize('NFKC').toLowerCase());
  }
  if (c.query.get('cpc')) {
    // Keep the prefix search for existing API callers. Picker values refer to complete codes.
    const match = c.query.get('cpcExact') === '1' ? 'upper(trim(value))=upper(?)' : 'instr(upper(value),upper(?))=1';
    filters.push(`EXISTS(SELECT 1 FROM json_each(r.cpc) WHERE ${match})`);
    args.push(value(c.query.get('cpc')));
  }
  if (versionsOnly) {
    const items = await c.all<{ modelVersion:string; promptVersion:string }>(
      `SELECT DISTINCT ${versionSql.model} AS modelVersion,${versionSql.prompt} AS promptVersion
       FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id LEFT JOIN portal_results s ON s.id=j.result_id
       WHERE ${filters.join(' AND ')} ORDER BY modelVersion COLLATE NOCASE,promptVersion COLLATE NOCASE`, ...args);
    return { items };
  }
  if (modelVersion) { filters.push(versionSql.model + '=?'); args.push(modelVersion); }
  if (promptVersion) { filters.push(versionSql.prompt + '=?'); args.push(promptVersion); }
  const asOf = iso();
  const base = `WITH jobs AS (
    SELECT r.id AS request_id,r.owner,r.bureau,r.division,r.number,r.created,j.id,j.model,j.state,j.result_id,
      e.result_id IS NOT NULL AS evaluated,
      CASE WHEN json_extract(r.policy,'$.createdBasis') IS NOT 'selectionDeadline'
        THEN (julianday(s.delivered)-julianday(r.created))*24 END AS hours,
      ${versionSql.model} AS model_version,${versionSql.prompt} AS method_version
    FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id
    LEFT JOIN portal_results s ON s.id=j.result_id LEFT JOIN portal_evaluations e ON e.result_id=j.result_id
    WHERE ${filters.join(' AND ')}
  ) `;
  if (c.query.get('detail') === 'notice-targets') return noticeTargets(c,base,args);
  if (c.query.get('detail') === 'notice-cases') return noticeCases(c,base,args,!!model);
  if (c.query.get('detail') === 'ratings') return ratingDetails(c,base,args);
  if (trend || detail?.endsWith('-analysis')) {
    c.allow(c.admin || c.manager);
    if (trend) return trendAnalysis(c, base, args, trend, !!model, validCpc, cpcPrefix);
    if (detail === 'usage-analysis') return usageAnalysis(c, base, args, !!model);
    if (detail === 'delivery-analysis') return deliveryAnalysis(c, base, args, asOf);
    if (detail === 'model-analysis') return modelAnalysis(c, base, args);
    if (detail === 'field-analysis') return fieldAnalysis(c, base, args, requestGroups(false));
  }
  const counts = `COUNT(t.score) AS ratings,COUNT(t.cited) AS confirmed,coalesce(SUM(t.cited),0) AS cited,ROUND(AVG(t.score),2) AS avgScore`;
  const scoreCounts = `${counts},COUNT(CASE WHEN t.score>=4 THEN 1 END) AS higher,
    COUNT(CASE WHEN t.score=3 THEN 1 END) AS equal,COUNT(CASE WHEN t.score<=2 THEN 1 END) AS lower,
    coalesce(SUM(t.score),0) AS points`;
  const utilization = (alias: 'j' | 'p') => `COUNT(DISTINCT CASE WHEN t.cited=1 THEN ${alias}.request_id END) AS utilized`;
  if (c.query.get('detail') === 'applications') {
    c.allow(c.admin);
    const page = integer(Number(c.query.get('page') || 1),1,1_000_000);
    const size = 50;
    // Restrict the rows before joining documents. An empty delivery still has a job and can be evaluated.
    const items = await c.all(base + `, selected AS (
        SELECT * FROM jobs ORDER BY created DESC,request_id,model LIMIT ? OFFSET ?
      )
      SELECT j.number AS applicationNumber,j.bureau,j.division,j.created AS requestedAt,j.model,
        j.model_version AS modelVersion,j.method_version AS promptVersion,
        coalesce(l.login_id,j.owner) AS examiner,j.evaluated,
        j.state,
        COUNT(a.id) AS documents,${counts}
      FROM selected j LEFT JOIN portal_report_logins l ON l.user_id=j.owner
      LEFT JOIN portal_citations a ON a.result_id=j.result_id LEFT JOIN portal_ratings t ON t.citation_id=a.id
      GROUP BY j.id ORDER BY j.created DESC,j.request_id,j.model`,...args,size+1,(page-1)*size);
    return { items: items.slice(0,size), page, hasMore: items.length>size };
  }
  // A model filter selects requests, but cannot hide another unfinished AI on the same request.
  const tracked = base + `, completion AS (
    SELECT a.request_id,MIN(a.result_id IS NOT NULL) AS all_delivered,MIN(e.result_id IS NOT NULL) AS all_evaluated
    FROM portal_jobs a LEFT JOIN portal_evaluations e ON e.result_id=a.result_id
    WHERE a.request_id IN (SELECT request_id FROM jobs) GROUP BY a.request_id
  ), tracked AS (
    SELECT j.*,replace(replace(j.number,'-',''),' ','') AS application,c.all_delivered,c.all_evaluated
    FROM jobs j JOIN completion c ON c.request_id=j.request_id
  ) `;
  // One unfinished request excludes the whole application number from the completed count.
  const applications = `COUNT(DISTINCT application) AS applications,
    COUNT(DISTINCT application)-COUNT(DISTINCT CASE WHEN NOT all_delivered THEN application END) AS deliveredApplications,
    COUNT(DISTINCT application)-COUNT(DISTINCT CASE WHEN NOT all_evaluated THEN application END) AS evaluatedApplications`;
  const totals = tracked + `, totals AS (
    SELECT request_id,owner,bureau,division,application,all_delivered,all_evaluated,
      COUNT(*) AS n,COUNT(result_id) AS done,SUM(evaluated) AS rated,
      SUM(state='in_progress') AS active,SUM(state='failed') AS failed,
      SUM((SELECT COUNT(*) FROM portal_citations a WHERE a.result_id=j.result_id)) AS documents,
      MAX(EXISTS(SELECT 1 FROM portal_ratings t WHERE t.result_id=j.result_id AND t.cited=1)) AS used
    FROM tracked j GROUP BY request_id) `;
  const progress = `${applications},COUNT(*) AS requests,COUNT(DISTINCT owner) AS participants,coalesce(SUM(n),0) AS jobs,
    coalesce(SUM(done),0) AS delivered,coalesce(SUM(rated),0) AS evaluated,coalesce(SUM(active),0) AS inProgress,
    coalesce(SUM(failed),0) AS failed,coalesce(SUM(done>0 AND done<n),0) AS partial,
    coalesce(SUM(done=n),0) AS fullyDelivered,coalesce(SUM(rated=n),0) AS complete,
    coalesce(SUM(rated>0 AND rated<n),0) AS evaluating,coalesce(SUM(documents),0) AS documents,
    coalesce(SUM(rated=n AND used=1),0) AS utilized`;
  const summarySql = totals + 'SELECT ' + progress + ' FROM totals';
  if (c.query.get('summary') === '1') return c.first(summarySql,...args);
  const byBureau = c.admin && !drillBureau;
  const groups = c.admin || c.manager ? requestGroups(byBureau) : '';
  const performanceSql = `SELECT g.bureau,g.division,g.cpc4,
    ${applications},COUNT(DISTINCT j.request_id) AS requests,COUNT(DISTINCT j.result_id) AS delivered,
    COUNT(DISTINCT CASE WHEN j.evaluated THEN j.result_id END) AS evaluated,${scoreCounts}
    FROM tracked j JOIN request_groups g ON g.request_id=j.request_id
    LEFT JOIN portal_ratings t ON j.evaluated=1 AND t.result_id=j.result_id
    GROUP BY g.bureau,g.division,g.cpc4 ORDER BY g.bureau,g.division,g.cpc4`;
  const [summary,models,ranks,versions,paired,notices,deliveryRows,performance,divisions,accounts] = await c.db.batch<Record<string, unknown>>([
    c.sql(summarySql,...args),
    c.sql(tracked + `, by_model AS (
      SELECT model,${applications},COUNT(*) AS jobs,COUNT(result_id) AS delivered,SUM(evaluated) AS evaluated,
        SUM((SELECT COUNT(*) FROM portal_citations a WHERE a.result_id=j.result_id)) AS documents,
        SUM(state='failed') AS failed,ROUND(AVG(hours),2) AS avgHours FROM tracked j GROUP BY model
      ), scores AS (
      SELECT j.model,${scoreCounts},${utilization('j')}
      FROM jobs j JOIN portal_ratings t ON t.result_id=j.result_id WHERE j.evaluated=1 GROUP BY j.model)
      SELECT b.*,coalesce(s.ratings,0) AS ratings,coalesce(s.cited,0) AS cited,coalesce(s.confirmed,0) AS confirmed,
        coalesce(s.higher,0) AS higher,coalesce(s.equal,0) AS equal,coalesce(s.lower,0) AS lower,coalesce(s.points,0) AS points,
        s.avgScore,coalesce(s.utilized,0) AS utilized FROM by_model b LEFT JOIN scores s USING(model) ORDER BY b.model`,...args),
    c.sql(base + `SELECT a.rank,${counts} FROM jobs j JOIN portal_ratings t ON t.result_id=j.result_id
      JOIN portal_citations a ON a.id=t.citation_id GROUP BY a.rank ORDER BY a.rank`,...args),
    c.sql(base + `SELECT j.model,j.model_version AS modelVersion,j.method_version AS methodVersion,
      COUNT(DISTINCT j.request_id) AS requests,${counts},${utilization('j')}
      FROM jobs j LEFT JOIN portal_ratings t ON t.result_id=j.result_id WHERE j.evaluated=1
      GROUP BY j.model,j.model_version,j.method_version ORDER BY j.model,j.model_version,j.method_version`,...args),
    c.sql(base + `, compared AS (
      SELECT a.model AS model,b.model AS peer,a.request_id,a.result_id,
        a.evaluated AND b.evaluated AS matched
      FROM jobs a JOIN jobs b ON a.request_id=b.request_id AND a.model<>b.model
    )
    SELECT p.model,p.peer,COUNT(DISTINCT p.request_id) AS eligible,
      COUNT(DISTINCT CASE WHEN p.matched THEN p.request_id END) AS matched,
      ${counts},${utilization('p')}
    FROM compared p LEFT JOIN portal_ratings t ON p.matched AND t.result_id=p.result_id
    GROUP BY p.model,p.peer ORDER BY min(p.model,p.peer),max(p.model,p.peer),p.model`,...args),
    c.sql(base + groups + noticeStatsSql(!!model,!!groups),...args),
    c.sql(base + deliveryStatsSql(groups),...args),
    ...(groups ? [c.sql(tracked + groups + performanceSql,...args)] : []),
    ...(c.admin ? [
      c.sql(totals + `SELECT bureau,division,${progress} FROM totals GROUP BY bureau,division ORDER BY bureau,division`,...args),
      c.sql(totals + `SELECT t.bureau,t.division,coalesce(l.login_id,t.owner) AS examiner,${progress}
        FROM totals t LEFT JOIN portal_report_logins l ON l.user_id=t.owner
        GROUP BY t.bureau,t.division,t.owner ORDER BY t.bureau,t.division,examiner`,...args),
    ] : []),
  ]);
  const noticeStats = {
    targets:0,familyTargets:0,waiting:0,retryable:0,awaiting:0,
    models:[] as Record<string,unknown>[],
    total:{
      model:null,delivered:0,checked:0,started:0,full:0,partial:0,none:0,unresolved:0,
      directGrant:0,noInventive:0,fullMatch:0,novelty:0,primaryMatch:0,
    } as Record<string,unknown>,
  };
  const groupNotices = new Map<string,Record<string,unknown>>();
  for (const {targets,familyTargets,waiting,retryable,awaiting,bureau,division,cpc4,...row} of notices.results) {
    if (bureau!==null || cpc4!==null) groupNotices.set(JSON.stringify([bureau,division,cpc4]),row);
    else if (row.model!==null) noticeStats.models.push(row);
    else {
      noticeStats.total=row;
      noticeStats.targets=Number(targets);
      noticeStats.familyTargets=Number(familyTargets);
      noticeStats.waiting=Number(waiting);
      noticeStats.retryable=Number(retryable);
      noticeStats.awaiting=Number(awaiting);
    }
  }
  const delivery = deliveryReport(deliveryRows.results);
  const divisionPerformance = [];
  const bureauPerformance = [];
  const cpcPerformance = [];
  for (const {bureau,division,cpc4,...counts} of performance?.results ?? []) {
    counts.delivery = delivery.get(bureau,division,cpc4);
    const notice = groupNotices.get(JSON.stringify([bureau,division,cpc4]));
    if (cpc4 !== null) cpcPerformance.push({ cpc4,...counts,notice });
    else if (division === null) bureauPerformance.push({ bureau,...counts,notice });
    else divisionPerformance.push({ bureau,division,...counts,notice });
  }
  return {...summary.results[0],month:month||null,asOf,delivery:delivery.total,
    models:models.results.map(row => ({...row,delivery:delivery.get(row.model)})),
    ranks:ranks.results,versions:versions.results,paired:paired.results,
    noticeStats,
    ...(groups ? { divisionPerformance, cpcPerformance } : {}),
    ...(byBureau ? { bureauPerformance } : {}),
    ...(c.admin ? { divisions:divisions.results, accounts:accounts.results } : {})};
}
