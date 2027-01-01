import type { Ctx } from './store';

type Stage = 'delivery' | 'evaluation';
export type DeliveryAnalysisData = {
  asOf: string;
  excluded: number;
  deadlines: { days: number; eligible: number; delivered: number; evaluated: number }[];
  durations: { stage: Stage | 'overall'; timed: number; medianHours: number | null; p90Hours: number | null }[];
  waiting: { stage: Stage; count: number; days7: number; days14: number; days30: number;
    unknown: number; oldestHours: number | null }[];
  examiners: { one: number; twoToFour: number; fiveToNine: number; tenPlus: number };
};

// Round instants separately so exact day boundaries survive Julian-day arithmetic.
// Keep the query result bounded even for all months and all bureaus.
const instant = (column: string) => `round(julianday(${column})*86400000)`;

export async function deliveryAnalysis(c: Ctx, base: string, args: string[], asOf: string): Promise<DeliveryAnalysisData> {
  // The model filter selects requests. The last first delivery and the last
  // submitted evaluation among ALL assigned jobs determine the two milestones.
  const result = await c.first<{
    excluded: number; deadlines: string; durations: string; waiting: string; examiners: string;
  }>(base + `, selected AS (
    SELECT DISTINCT request_id,owner,replace(replace(number,'-',''),' ','') AS application FROM jobs
  ), times AS (
    SELECT s.application, j.result_id IS NOT NULL AS delivered, e.result_id IS NOT NULL AS evaluated,
      CASE WHEN json_extract(r.policy,'$.createdBasis') IS NOT 'selectionDeadline'
        THEN ${instant('r.created')} END AS requested_at,
      ${instant('v.delivered')} AS delivered_at, ${instant('e.updated')} AS evaluated_at
    FROM selected s JOIN portal_requests r ON r.id=s.request_id
    JOIN portal_jobs j ON j.request_id=s.request_id
    LEFT JOIN portal_results v ON v.job_id=j.id AND v.version=1
    LEFT JOIN portal_evaluations e ON e.result_id=j.result_id
  ), applications AS (
    SELECT application,MIN(delivered) AS delivered,MIN(evaluated) AS evaluated,
      CASE WHEN COUNT(requested_at)=COUNT(*) AND
        COUNT(*) FILTER (WHERE delivered AND (delivered_at IS NULL OR delivered_at<requested_at))=0
        THEN MIN(requested_at) END AS start,
      CASE WHEN MIN(delivered) AND COUNT(delivered_at)=COUNT(*) THEN MAX(delivered_at) END AS finish,
      CASE WHEN MIN(evaluated) AND COUNT(evaluated_at)=COUNT(*) AND MIN(evaluated_at>=delivered_at)
        THEN MAX(evaluated_at) END AS submitted
    FROM times GROUP BY application
  ), clock AS (SELECT ${instant('?')} AS now),
  elapsed AS (
    SELECT delivered,evaluated,now-start AS age,now-finish AS since_delivery,
      finish-start AS delivery_ms,submitted-finish AS evaluation_ms,submitted-start AS overall_ms
    FROM applications CROSS JOIN clock
  ), limits(days) AS (VALUES (7),(14),(30)),
  deadlines AS (
    SELECT days,COUNT(age) AS eligible,
      COUNT(*) FILTER (WHERE delivery_ms<=days*86400000) AS delivered,
      COUNT(*) FILTER (WHERE overall_ms<=days*86400000) AS evaluated
    FROM limits LEFT JOIN elapsed ON age>=days*86400000 GROUP BY days ORDER BY days
  ), stages(stage) AS (VALUES ('delivery'),('evaluation'),('overall')),
  samples AS (
    SELECT 'delivery' AS stage,delivery_ms AS ms FROM elapsed
    UNION ALL SELECT 'evaluation',evaluation_ms FROM elapsed
    UNION ALL SELECT 'overall',overall_ms FROM elapsed
  ), ranked AS (
    SELECT stage,ms,ROW_NUMBER() OVER (PARTITION BY stage ORDER BY ms) AS position,
      COUNT(*) OVER (PARTITION BY stage) AS n
    FROM samples WHERE ms>=0
  ), durations AS (
    SELECT stage,COUNT(ms) AS timed,
      AVG(ms) FILTER (WHERE position IN ((n+1)/2,(n+2)/2))/3600000.0 AS median,
      MAX(ms) FILTER (WHERE position=n-n/10)/3600000.0 AS p90
    FROM stages LEFT JOIN ranked USING(stage) GROUP BY stage ORDER BY stage
  ), pending AS (
    SELECT 'delivery' AS stage,age AS wait FROM elapsed WHERE NOT delivered
    UNION ALL SELECT 'evaluation',since_delivery FROM elapsed WHERE delivered AND NOT evaluated
  ), waiting AS (
    SELECT s.stage,COUNT(p.stage) AS n,COUNT(*) FILTER (WHERE wait>=7*86400000) AS d7,
      COUNT(*) FILTER (WHERE wait>=14*86400000) AS d14,COUNT(*) FILTER (WHERE wait>=30*86400000) AS d30,
      COUNT(p.stage)-COUNT(*) FILTER (WHERE wait>=0) AS unknown,
      MAX(wait) FILTER (WHERE wait>=0)/3600000.0 AS oldest
    FROM stages s LEFT JOIN pending p ON p.stage=s.stage WHERE s.stage<>'overall' GROUP BY s.stage ORDER BY s.stage
  ), loads AS (
    SELECT COUNT(DISTINCT application) AS n FROM selected GROUP BY owner
  )
  SELECT (SELECT COUNT(*) FROM elapsed WHERE age IS NULL OR age<0) AS excluded,
    (SELECT json_group_array(json_object('days',days,'eligible',eligible,'delivered',delivered,
      'evaluated',evaluated)) FROM deadlines) AS deadlines,
    (SELECT json_group_array(json_object('stage',stage,'timed',timed,'medianHours',median,
      'p90Hours',p90)) FROM durations) AS durations,
    (SELECT json_group_array(json_object('stage',stage,'count',n,'days7',d7,'days14',d14,
      'days30',d30,'unknown',unknown,'oldestHours',oldest)) FROM waiting) AS waiting,
    json_object('one',COUNT(*) FILTER (WHERE n=1),'twoToFour',COUNT(*) FILTER (WHERE n BETWEEN 2 AND 4),
      'fiveToNine',COUNT(*) FILTER (WHERE n BETWEEN 5 AND 9),'tenPlus',COUNT(*) FILTER (WHERE n>=10)) AS examiners
  FROM loads`, ...args, asOf);
  if (!result) throw new Error('납품·평가 통계를 집계하지 못했습니다.');
  return {
    asOf, excluded: result.excluded, deadlines: JSON.parse(result.deadlines), durations: JSON.parse(result.durations),
    waiting: JSON.parse(result.waiting), examiners: JSON.parse(result.examiners),
  };
}
