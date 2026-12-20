import { iso, required, value } from './common';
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
  if (c.query.get('cpc')) {
    filters.push('EXISTS(SELECT 1 FROM json_each(r.cpc) WHERE instr(upper(value),upper(?))=1)');
    args.push(value(c.query.get('cpc')));
  }
  const base = `WITH jobs AS (
    SELECT r.id AS request_id,r.owner,j.id,j.model,j.state,j.expires,j.result_id,e.result_id IS NOT NULL AS evaluated,
      (julianday(s.delivered)-julianday(r.created))*24 AS hours,s.model_version,s.method_version
    FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id
    LEFT JOIN portal_results s ON s.id=j.result_id LEFT JOIN portal_evaluations e ON e.result_id=j.result_id
    WHERE ${filters.join(' AND ')}
  ) `;
  const counts = `COUNT(t.score) AS ratings,COUNT(t.cited) AS confirmed,coalesce(SUM(t.cited),0) AS cited,ROUND(AVG(t.score),2) AS avgScore`;
  const [summary,models,ranks,versions,paired] = await c.db.batch<Record<string, unknown>>([
    c.sql(base + `, totals AS (
      SELECT request_id,owner,COUNT(*) AS n,COUNT(result_id) AS done,SUM(evaluated) AS rated,
        SUM(state='in_progress' AND expires>?) AS active,SUM(state='failed') AS failed FROM jobs GROUP BY request_id)
      SELECT COUNT(*) AS requests,COUNT(DISTINCT owner) AS participants,coalesce(SUM(n),0) AS jobs,
        coalesce(SUM(done),0) AS delivered,coalesce(SUM(rated),0) AS evaluated,coalesce(SUM(active),0) AS inProgress,
        coalesce(SUM(failed),0) AS failed,coalesce(SUM(done>0 AND done<n),0) AS partial,
        coalesce(SUM(done=n),0) AS fullyDelivered,coalesce(SUM(rated=n),0) AS complete FROM totals`, ...args, iso()),
    c.sql(base + `, by_model AS (
      SELECT model,COUNT(*) AS jobs,COUNT(result_id) AS delivered,SUM(evaluated) AS evaluated,
        SUM(state='failed') AS failed,ROUND(AVG(hours),2) AS avgHours FROM jobs GROUP BY model
      ), scores AS (
      SELECT j.model,${counts},COUNT(DISTINCT CASE WHEN t.cited=1 THEN j.request_id END) AS utilized
      FROM jobs j JOIN portal_ratings t ON t.result_id=j.result_id GROUP BY j.model)
      SELECT b.*,coalesce(s.ratings,0) AS ratings,coalesce(s.cited,0) AS cited,coalesce(s.confirmed,0) AS confirmed,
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
  ]);
  return {...summary.results[0],month:month||null,asOf:iso(),models:models.results,ranks:ranks.results,versions:versions.results,paired:paired.results};
}
