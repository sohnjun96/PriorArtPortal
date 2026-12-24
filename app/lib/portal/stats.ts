import { integer, iso, required, value } from './common';
import { PUBLIC_BUREAUS } from '@/app/lib/bureaus';
import { deliveryRevisionSql, versionSql, type Ctx } from './store';
import { decided, historyJoins, noticeTargets, started } from './notice-checks';

export const requestMonth = "strftime('%Y-%m',r.created,'+9 hours')";

// Start with one row per delivered request. Both modes store the dispatch history, but only
// the first post-request assessment can supply a grade. No notice text leaves the database.
function noticeStatsSql(singleModel:boolean) {
  return `, delivered_requests AS (
    SELECT request_id AS id,created FROM jobs
    WHERE result_id IS NOT NULL GROUP BY request_id
  ), evidence AS MATERIALIZED (
    SELECT r.id, (a.request_id IS NOT NULL OR l.request_id IS NOT NULL) AS checked,
      ${started} AS started, ${decided} AS decided,
      CASE WHEN a.request_id IS NOT NULL THEN a.delivery_revision=${deliveryRevisionSql} END AS current_delivery,
      json_extract(a.assessment,'$.grade') AS combined_grade,
      json_extract(a.assessment,'$.models') AS model_grades
    FROM delivered_requests r ${historyJoins}
  ), by_model AS (
    SELECT j.model,e.checked,e.started,e.decided,CASE WHEN e.current_delivery THEN
      (SELECT json_extract(m.value,'$.grade') FROM json_each(e.model_grades) m
       WHERE json_extract(m.value,'$.model')=j.model LIMIT 1) END AS grade
    FROM jobs j JOIN evidence e ON e.id=j.request_id WHERE j.result_id IS NOT NULL
  ), grades AS (
    SELECT * FROM by_model
    UNION ALL
    ${singleModel ? 'SELECT NULL,checked,started,decided,grade FROM by_model'
      : 'SELECT NULL,checked,started,decided,CASE WHEN current_delivery THEN combined_grade END FROM evidence'}
  )
  SELECT model,COUNT(*) AS delivered,SUM(checked) AS checked,SUM(started) AS started,
    COUNT(*) FILTER (WHERE checked AND NOT started AND NOT decided) AS waiting,
    COUNT(*) FILTER (WHERE started AND grade='full') AS full,
    COUNT(*) FILTER (WHERE started AND grade='partial') AS partial,
    COUNT(*) FILTER (WHERE started AND grade='none') AS none,
    COUNT(*) FILTER (WHERE started AND coalesce(grade,'') NOT IN ('full','partial','none')) AS unresolved
  FROM grades GROUP BY model ORDER BY model`;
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
async function filterOptions(c:Ctx, scope:string, scopeArgs:string[], month:string | null, division:string) {
  const byMonth = scope + (month ? ' AND ' + requestMonth + '=?' : '');
  const monthArgs = month ? [...scopeArgs, month] : scopeArgs;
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
      LEFT JOIN portal_org_logins l ON l.user_id=r.owner WHERE ${selected} ORDER BY item COLLATE NOCASE`, ...args)] : []),
  ]);
  const [months, divisions, models, cpcs, examiners] = lists.map(list => list.results.map(row => row.item));
  return { months, divisions, models, cpcs, ...(c.admin ? { examiners } : {}) };
}

export async function monthlyStats(c:Ctx) {
  c.allow(c.staff);
  if (c.query.get('examiner')) c.allow(c.admin);
  const { filters, args, month, division } = reportScope(c);
  filters.push('r.cancelled IS NULL');
  if (c.query.get('detail') === 'filters') return filterOptions(c, filters.join(' AND '), args, month, division);
  if (month) {
    filters.push(requestMonth + '=?'); args.push(month);
  }
  if (division) { filters.push('r.division=?'); args.push(division); }
  const model = value(c.query.get('model'), 40, true);
  const modelVersion = value(c.query.get('modelVersion'), 120, true);
  const promptVersion = value(c.query.get('promptVersion'), 120, true);
  const versionsOnly = c.query.get('detail') === 'versions';
  required(model || !(versionsOnly || modelVersion || promptVersion), 'AI 모델을 먼저 선택해 주세요.');
  if (model) { filters.push('j.model=?'); args.push(model); }
  if (c.query.get('examiner')) {
    filters.push('coalesce((SELECT login_id FROM portal_org_logins WHERE user_id=r.owner),r.owner)=?');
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
      (julianday(s.delivered)-julianday(r.created))*24 AS hours,${versionSql.model} AS model_version,${versionSql.prompt} AS method_version
    FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id
    LEFT JOIN portal_results s ON s.id=j.result_id LEFT JOIN portal_evaluations e ON e.result_id=j.result_id
    WHERE ${filters.join(' AND ')}
  ) `;
  if (c.query.get('detail') === 'notice-targets') return noticeTargets(c,base,args);
  const counts = `COUNT(t.score) AS ratings,COUNT(t.cited) AS confirmed,coalesce(SUM(t.cited),0) AS cited,ROUND(AVG(t.score),2) AS avgScore`;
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
      FROM selected j LEFT JOIN portal_org_logins l ON l.user_id=j.owner
      LEFT JOIN portal_citations a ON a.result_id=j.result_id LEFT JOIN portal_ratings t ON t.citation_id=a.id
      GROUP BY j.id ORDER BY j.created DESC,j.request_id,j.model`,...args,size+1,(page-1)*size);
    return { items: items.slice(0,size), page, hasMore: items.length>size };
  }
  // Aggregate at request level before grouping. Count only the current delivery, including when an evaluation is pending.
  const totals = base + `, totals AS (
    SELECT request_id,owner,bureau,division,COUNT(*) AS n,COUNT(result_id) AS done,SUM(evaluated) AS rated,
      SUM(state='in_progress') AS active,SUM(state='failed') AS failed,
      SUM((SELECT COUNT(*) FROM portal_citations a WHERE a.result_id=j.result_id)) AS documents,
      MAX(EXISTS(SELECT 1 FROM portal_ratings t WHERE t.result_id=j.result_id AND t.cited=1)) AS used
    FROM jobs j GROUP BY request_id) `;
  const progress = `COUNT(*) AS requests,COUNT(DISTINCT owner) AS participants,coalesce(SUM(n),0) AS jobs,
    coalesce(SUM(done),0) AS delivered,coalesce(SUM(rated),0) AS evaluated,coalesce(SUM(active),0) AS inProgress,
    coalesce(SUM(failed),0) AS failed,coalesce(SUM(done>0 AND done<n),0) AS partial,
    coalesce(SUM(done=n),0) AS fullyDelivered,coalesce(SUM(rated=n),0) AS complete,
    coalesce(SUM(rated>0 AND rated<n),0) AS evaluating,coalesce(SUM(documents),0) AS documents,
    coalesce(SUM(rated=n AND used=1),0) AS utilized`;
  const summarySql = totals + 'SELECT ' + progress + ' FROM totals';
  if (c.query.get('summary') === '1') return c.first(summarySql,...args);
  const [summary,models,ranks,versions,paired,notices,divisions,accounts] = await c.db.batch<Record<string, unknown>>([
    c.sql(summarySql,...args),
    c.sql(base + `, by_model AS (
      SELECT model,COUNT(*) AS jobs,COUNT(result_id) AS delivered,SUM(evaluated) AS evaluated,
        SUM((SELECT COUNT(*) FROM portal_citations a WHERE a.result_id=j.result_id)) AS documents,
        SUM(state='failed') AS failed,ROUND(AVG(hours),2) AS avgHours FROM jobs j GROUP BY model
      ), scores AS (
      SELECT j.model,${counts},${utilization('j')},
        SUM(t.score>=4) AS higher,SUM(t.score=3) AS equal,SUM(t.score<=2) AS lower,SUM(t.score) AS points
      FROM jobs j JOIN portal_ratings t ON t.result_id=j.result_id GROUP BY j.model)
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
    c.sql(base + noticeStatsSql(!!model),...args),
    ...(c.admin ? [
      c.sql(totals + `SELECT bureau,division,${progress} FROM totals GROUP BY bureau,division ORDER BY bureau,division`,...args),
      c.sql(totals + `SELECT t.bureau,t.division,coalesce(l.login_id,t.owner) AS examiner,${progress}
        FROM totals t LEFT JOIN portal_org_logins l ON l.user_id=t.owner
        GROUP BY t.bureau,t.division,t.owner ORDER BY t.bureau,t.division,examiner`,...args),
    ] : []),
  ]);
  const noticeStats = {
    waiting:0,
    models:[] as Record<string,unknown>[],
    total:{
      model:null,delivered:0,checked:0,started:0,full:0,partial:0,none:0,unresolved:0,
    } as Record<string,unknown>,
  };
  for (const {waiting,...row} of notices.results) {
    if (row.model!==null) noticeStats.models.push(row);
    else {
      noticeStats.total=row;
      noticeStats.waiting=Number(waiting);
    }
  }
  return {...summary.results[0],month:month||null,asOf,models:models.results,ranks:ranks.results,versions:versions.results,paired:paired.results,
    noticeStats,
    ...(c.admin ? { divisions:divisions.results, accounts:accounts.results } : {})};
}
