import { integer, iso, required, value } from './common';
import type { Ctx } from './store';

export async function monthlyStats(c:Ctx) {
  c.allow(c.staff);
  const all = c.query.get('all') === '1';
  if (all) c.allow(c.admin);
  const args: string[] = [], filters = ['r.cancelled IS NULL'];
  if (all && c.bureau!=='샘플') filters.push("r.bureau<>'샘플'");
  else { filters.push('r.bureau=?'); args.push(c.bureau); }
  const month = c.query.get('month');
  if (month) {
    required(/^\d{4}-(0[1-9]|1[0-2])$/.test(month),'신청월을 확인해 주세요.');
    filters.push("strftime('%Y-%m',r.created,'+9 hours')=?"); args.push(month);
  }
  if (c.query.get('division')) { filters.push('r.division=?'); args.push(value(c.query.get('division'))); }
  if (c.query.get('model')) { filters.push('j.model=?'); args.push(value(c.query.get('model'))); }
  if (c.query.get('examiner')) {
    c.allow(c.admin);
    filters.push('coalesce((SELECT login_id FROM portal_org_logins WHERE user_id=r.owner),r.owner)=?');
    args.push(value(c.query.get('examiner')).normalize('NFKC').toLowerCase());
  }
  if (c.query.get('cpc')) {
    filters.push('EXISTS(SELECT 1 FROM json_each(r.cpc) WHERE instr(upper(value),upper(?))=1)');
    args.push(value(c.query.get('cpc')));
  }
  const asOf = iso();
  const base = `WITH jobs AS (
    SELECT r.id AS request_id,r.owner,r.bureau,r.division,r.number,r.created,j.id,j.model,j.state,j.result_id,
      e.result_id IS NOT NULL AS evaluated,
      (julianday(s.delivered)-julianday(r.created))*24 AS hours,s.model_version,s.method_version
    FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id
    LEFT JOIN portal_results s ON s.id=j.result_id LEFT JOIN portal_evaluations e ON e.result_id=j.result_id
    WHERE ${filters.join(' AND ')}
  ) `;
  const counts = `COUNT(t.score) AS ratings,COUNT(t.cited) AS confirmed,coalesce(SUM(t.cited),0) AS cited,ROUND(AVG(t.score),2) AS avgScore`;
  if (c.query.get('detail') === 'applications') {
    c.allow(c.admin);
    const page = integer(Number(c.query.get('page') || 1),1,1_000_000);
    const size = 50;
    // Restrict the rows before joining documents. An empty delivery still has a job and can be evaluated.
    const items = await c.all(base + `, selected AS (
        SELECT * FROM jobs ORDER BY created DESC,request_id,model LIMIT ? OFFSET ?
      )
      SELECT j.number AS applicationNumber,j.bureau,j.division,j.created AS requestedAt,j.model,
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
  const [summary,models,ranks,versions,paired,divisions,accounts] = await c.db.batch<Record<string, unknown>>([
    c.sql(summarySql,...args),
    c.sql(base + `, by_model AS (
      SELECT model,COUNT(*) AS jobs,COUNT(result_id) AS delivered,SUM(evaluated) AS evaluated,
        SUM((SELECT COUNT(*) FROM portal_citations a WHERE a.result_id=j.result_id)) AS documents,
        SUM(state='failed') AS failed,ROUND(AVG(hours),2) AS avgHours FROM jobs j GROUP BY model
      ), scores AS (
      SELECT j.model,${counts},COUNT(DISTINCT CASE WHEN t.cited=1 THEN j.request_id END) AS utilized,
        SUM(t.score>=4) AS higher,SUM(t.score=3) AS equal,SUM(t.score<=2) AS lower,SUM(t.score) AS points
      FROM jobs j JOIN portal_ratings t ON t.result_id=j.result_id GROUP BY j.model)
      SELECT b.*,coalesce(s.ratings,0) AS ratings,coalesce(s.cited,0) AS cited,coalesce(s.confirmed,0) AS confirmed,
        coalesce(s.higher,0) AS higher,coalesce(s.equal,0) AS equal,coalesce(s.lower,0) AS lower,coalesce(s.points,0) AS points,
        s.avgScore,coalesce(s.utilized,0) AS utilized FROM by_model b LEFT JOIN scores s USING(model) ORDER BY b.model`,...args),
    c.sql(base + `SELECT a.rank,${counts} FROM jobs j JOIN portal_ratings t ON t.result_id=j.result_id
      JOIN portal_citations a ON a.id=t.citation_id GROUP BY a.rank ORDER BY a.rank`,...args),
    c.sql(base + `SELECT j.model,j.model_version AS modelVersion,j.method_version AS methodVersion,
      COUNT(DISTINCT j.request_id) AS requests,${counts}
      FROM jobs j LEFT JOIN portal_ratings t ON t.result_id=j.result_id WHERE j.evaluated=1
      GROUP BY j.model,j.model_version,j.method_version ORDER BY j.model,j.model_version,j.method_version`,...args),
    c.sql(base + `, compared AS (
      SELECT a.model AS model,b.model AS peer,a.request_id,a.result_id,
        a.evaluated AND b.evaluated AS matched
      FROM jobs a JOIN jobs b ON a.request_id=b.request_id AND a.model<>b.model
    )
    SELECT p.model,p.peer,COUNT(DISTINCT p.request_id) AS eligible,
      COUNT(DISTINCT CASE WHEN p.matched THEN p.request_id END) AS matched,
      ${counts}
    FROM compared p LEFT JOIN portal_ratings t ON p.matched AND t.result_id=p.result_id
    GROUP BY p.model,p.peer ORDER BY min(p.model,p.peer),max(p.model,p.peer),p.model`,...args),
    ...(c.admin ? [
      c.sql(totals + `SELECT bureau,division,${progress} FROM totals GROUP BY bureau,division ORDER BY bureau,division`,...args),
      c.sql(totals + `SELECT t.bureau,t.division,coalesce(l.login_id,t.owner) AS examiner,${progress}
        FROM totals t LEFT JOIN portal_org_logins l ON l.user_id=t.owner
        GROUP BY t.bureau,t.division,t.owner ORDER BY t.bureau,t.division,examiner`,...args),
    ] : []),
  ]);
  return {...summary.results[0],month:month||null,asOf,models:models.results,ranks:ranks.results,versions:versions.results,paired:paired.results,
    ...(c.admin ? { divisions:divisions.results, accounts:accounts.results } : {})};
}
