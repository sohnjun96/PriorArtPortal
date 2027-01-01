import type { Ctx } from './store';
import { caseCounts, scoredRequests, scoreGroups, type NoticeCounts } from './notice-stats';

export type UsageBand = 'high' | 'middle' | 'low' | 'pending';
export type UsageAnalysisData = {
  bands: (NoticeCounts & { band: UsageBand; matches: number; references: number })[];
};

export async function usageAnalysis(c: Ctx, base: string, args: string[], single: boolean): Promise<UsageAnalysisData> {
  // Manual decisions establish a grade, but do not provide a measured reference overlap.
  const matches = single ? `(SELECT json_extract(m.value,'$.matched') FROM json_each(a.assessment,'$.models') m
      WHERE json_extract(m.value,'$.model')=(SELECT model FROM jobs WHERE request_id=s.id LIMIT 1))`
    : "json_extract(a.assessment,'$.matched')";
  const bands = await c.all<UsageAnalysisData['bands'][number]>(base + scoredRequests(single) + scoreGroups + `,
    graded AS (
      SELECT s.*,g.band,CASE WHEN s.started AND s.grade IN ('full','partial','none')
          AND e.manual IS NULL AND s.current_delivery AND s.basis IS NOT 'directGrant'
        THEN ${matches} END AS hits,json_extract(a.assessment,'$.total') AS refs
      FROM scored s JOIN score_groups g ON g.request_id=s.id
      JOIN evidence e ON e.id=s.id LEFT JOIN portal_utilization a ON a.request_id=s.id AND a.mode='after'
      WHERE s.model IS NULL
    )
    SELECT band,count(*) AS delivered,sum(checked) AS checked,sum(started) AS started,${caseCounts},
      sum(CASE WHEN hits BETWEEN 0 AND refs AND refs>0 THEN hits ELSE 0 END) AS matches,
      sum(CASE WHEN hits BETWEEN 0 AND refs AND refs>0 THEN refs ELSE 0 END) AS "references"
    FROM graded GROUP BY band HAVING sum(started)>0
    ORDER BY CASE band WHEN 'high' THEN 1 WHEN 'middle' THEN 2 WHEN 'low' THEN 3 ELSE 4 END`, ...args);
  return { bands };
}
