import { scoredRequests } from './notice-stats';
import type { Ctx } from './store';

export type FieldCell = {
  bureau: string | null; division: string | null; cpc4: string | null; model: string;
  points: number; ratings: number; cited: number; confirmed: number;
  full: number; partial: number; none: number;
};
export type FieldAnalysisData = { cells: FieldCell[] };

export async function fieldAnalysis(c: Ctx, base: string, args: string[], groups: string): Promise<FieldAnalysisData> {
  c.allow(c.admin || c.manager);
  // Aggregate documents before joining notices. Each model gets one verdict per
  // request, regardless of document count or repeated codes in the same subclass.
  const cells = await c.all<FieldCell>(base + groups + scoredRequests(false) + `, field_scores AS (
    SELECT j.request_id,j.model,coalesce(SUM(t.score),0) AS points,COUNT(t.score) AS ratings,
      coalesce(SUM(t.cited),0) AS cited,COUNT(t.cited) AS confirmed
    FROM jobs j LEFT JOIN portal_ratings t ON j.evaluated=1 AND t.result_id=j.result_id
    WHERE j.result_id IS NOT NULL
    GROUP BY j.request_id,j.model
  )
  SELECT g.bureau,g.division,g.cpc4,f.model,
    SUM(f.points) AS points,SUM(f.ratings) AS ratings,SUM(f.cited) AS cited,SUM(f.confirmed) AS confirmed,
    COUNT(*) FILTER (WHERE s.started AND s.grade='full') AS full,
    COUNT(*) FILTER (WHERE s.started AND s.grade='partial') AS partial,
    COUNT(*) FILTER (WHERE s.started AND s.grade='none') AS none
  FROM field_scores f
  JOIN scored s ON s.id=f.request_id AND s.model=f.model
  JOIN request_groups g ON g.request_id=f.request_id
  WHERE g.cpc4 IS NOT '미분류'
  GROUP BY g.bureau,g.division,g.cpc4,f.model
  HAVING SUM(f.ratings)>0 OR SUM(f.confirmed)>0 OR COUNT(*) FILTER (WHERE s.started AND s.grade IN ('full','partial','none'))>0
  ORDER BY g.bureau,g.division,g.cpc4,f.model`, ...args);
  return { cells };
}
