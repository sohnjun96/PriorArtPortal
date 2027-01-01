import { inProject, periodLabel, project, shiftMonth } from './analysis-period';
import { scoredRequests } from './notice-stats';
import type { Ctx } from './store';

export function trendRange(month: string, span: number, compare: string | null) {
  const business = inProject(month, span);
  const priorEnd = month && shiftMonth(month, compare === 'year' ? -12 : -span);
  const priorStart = priorEnd && shiftMonth(priorEnd, 1 - span);
  // Only compare complete periods within the project. Pilot data stays available
  // through explicit historical queries, never as the first year's baseline.
  const previous = business && priorStart < project.start ? '' : priorStart;
  const end = previous && priorEnd;
  const history = business ? project.start : month && shiftMonth(month, -11);
  return {
    month, end, history, start: previous && previous < history ? previous : history,
    current: month && shiftMonth(month, 1 - span), previous,
    label: periodLabel(month, span), baseline: end && periodLabel(end, span),
  };
}

export type Sample = { points: number; ratings: number; confirmed: number; cited: number; decided: number; used: number };
type Pair = { current: Sample; previous: Sample };
export type TrendGroup = Pair & { bureau: string; division: string; cpc: string };
export type TrendPoint = Sample & { date: string };
export type TrendData = Pair & {
  label: string; baseline: string;
  divisions: TrendGroup[]; cpcs: TrendGroup[];
  months: TrendPoint[]; weeks: TrendPoint[];
};

const empty = (): Sample => ({ points: 0, ratings: 0, confirmed: 0, cited: 0, decided: 0, used: 0 });
function add(target: Sample, row: Sample) {
  target.points += row.points;
  target.ratings += row.ratings;
  target.confirmed += row.confirmed;
  target.cited += row.cited;
  target.decided += row.decided;
  target.used += row.used;
}

export async function trendAnalysis(c: Ctx, base: string, args: string[], range: ReturnType<typeof trendRange>,
  single: boolean, validCpc: string, cpcPrefix: string): Promise<TrendData> {
  // One row per request before aggregating. Use the first valid CPC for additive contributions.
  // The field matrix separately counts all associated subclasses.
  const rows = await c.all<Sample & { kind: string; name: string; bureau: string; period: string }>(
    base + scoredRequests(single) + `, ratings AS (
      SELECT j.request_id,coalesce(sum(t.points),0) AS points,coalesce(sum(t.ratings),0) AS ratings,
        coalesce(sum(t.confirmed),0) AS confirmed,coalesce(sum(t.cited),0) AS cited
      FROM jobs j LEFT JOIN portal_result_stats t ON j.evaluated AND t.result_id=j.result_id
      GROUP BY j.request_id
    ), samples AS MATERIALIZED (
      SELECT r.bureau,r.division,coalesce((SELECT ${cpcPrefix} FROM json_each(r.cpc) code
        WHERE ${validCpc} ORDER BY code.key LIMIT 1),'미분류') AS cpc,
        strftime('%Y-%m',r.created,'+9 hours') AS month,
        date(r.created,'+9 hours','-6 days','weekday 1') AS week,
        t.*,coalesce(s.started AND s.grade IN ('full','partial','none'),0) AS decided,
        coalesce(s.started AND s.grade IN ('full','partial'),0) AS used
      FROM ratings t JOIN portal_requests r ON r.id=t.request_id
      LEFT JOIN scored s ON s.id=t.request_id AND s.model IS NULL
    ), periods AS (
      SELECT *,CASE WHEN month>=? THEN 'current' WHEN month BETWEEN ? AND ? THEN 'previous' END AS period
      FROM samples
    ), series AS (
      SELECT 'month' AS kind,month AS name,'' AS bureau,'' AS period,points,ratings,confirmed,cited,decided,used
        FROM samples WHERE month>=?
      UNION ALL SELECT 'week',week,'','',points,ratings,confirmed,cited,decided,used FROM samples WHERE month>=?
      UNION ALL SELECT 'division',division,bureau,period,points,ratings,confirmed,cited,decided,used FROM periods WHERE period IS NOT NULL
      UNION ALL SELECT 'cpc',cpc,'',period,points,ratings,confirmed,cited,decided,used FROM periods WHERE period IS NOT NULL
    )
    SELECT kind,name,bureau,period,sum(points) AS points,sum(ratings) AS ratings,sum(confirmed) AS confirmed,
      sum(cited) AS cited,sum(decided) AS decided,sum(used) AS used
    FROM series GROUP BY kind,name,bureau,period ORDER BY kind,bureau,name`,
    ...args,range.current,range.previous,range.end,range.history,range.history);
  const data: TrendData = { label: range.label, baseline: range.baseline, current: empty(), previous: empty(),
    divisions: [], cpcs: [], weeks: [], months: [] };
  const groups = new Map<string, TrendGroup>();
  for (const { kind, name, bureau, period, ...sample } of rows) {
    if (kind === 'month' || kind === 'week') {
      (kind === 'month' ? data.months : data.weeks).push({ date: name, ...sample });
      continue;
    }
    const id = JSON.stringify([kind, bureau, name]);
    let row = groups.get(id);
    if (!row) {
      row = { bureau, division: kind === 'division' ? name : '', cpc: kind === 'cpc' ? name : '',
        current: empty(), previous: empty() };
      groups.set(id, row);
      (kind === 'division' ? data.divisions : data.cpcs).push(row);
    }
    const side = period === 'current' ? 'current' : 'previous';
    row[side] = sample;
    if (kind === 'division') add(data[side], sample);
  }
  return data;
}
