export type DeliveryMetrics = {
  participants: number; averageHours: number | null; expectedHours: number | null; timed: number;
};
export type DeliveryDay = { date: string; requested: number; delivered: number };

// The filtered jobs define membership only. Check every assigned model to
// determine completion, including models hidden by a model/version filter.
// Use version 1 so that later corrections cannot move the original delivery.
export function deliveryStatsSql(groups: string) {
  return `${groups}, selected_requests AS (
    SELECT DISTINCT request_id,owner,replace(replace(number,'-',''),' ','') AS application,created FROM jobs
  ), delivery_times AS (
    SELECT q.request_id,q.owner,q.application,julianday(q.created) AS started,
      CASE WHEN MIN(j.result_id IS NOT NULL AND first_result.delivered IS NOT NULL)
        THEN MAX(julianday(first_result.delivered)) END AS finished,
      MIN(json_extract(r.policy,'$.createdBasis') IS NOT 'selectionDeadline'
        AND julianday(first_result.delivered)>=julianday(q.created)) AS reliable
    FROM selected_requests q JOIN portal_requests r ON r.id=q.request_id
    JOIN portal_jobs j ON j.request_id=q.request_id
    LEFT JOIN portal_results first_result ON first_result.job_id=j.id AND first_result.version=1
    GROUP BY q.request_id
  ), membership AS (
    SELECT request_id,'[]' AS bucket FROM selected_requests
    UNION ALL SELECT DISTINCT request_id,json_array(model) FROM jobs
    ${groups ? 'UNION ALL SELECT request_id,json_array(bureau,division,cpc4) FROM request_groups' : ''}
  ), people AS (
    SELECT bucket,COUNT(DISTINCT owner) AS participants
    FROM membership JOIN selected_requests USING(request_id) GROUP BY bucket
  ), by_number AS (
    SELECT bucket,application,MIN(started) AS started,
      CASE WHEN COUNT(finished)=COUNT(*) THEN MAX(finished) END AS finished,
      MIN(reliable) AS reliable
    FROM membership JOIN delivery_times USING(request_id) GROUP BY bucket,application
  ), durations AS (
    SELECT bucket,ROUND((finished-started)*86400)/3600.0 AS hours,
      ROW_NUMBER() OVER (PARTITION BY bucket ORDER BY finished DESC,application) AS recent
    FROM by_number WHERE reliable AND finished IS NOT NULL
  ), events AS (
    SELECT date(started,'+9 hours') AS day,1 AS requested FROM by_number WHERE bucket='[]'
    UNION ALL SELECT date(finished,'+9 hours'),0 FROM by_number WHERE bucket='[]' AND finished IS NOT NULL
  )
  SELECT p.bucket,p.participants,COUNT(d.hours) AS timed,AVG(d.hours) AS averageHours,
    json_group_array(d.hours) FILTER (WHERE d.recent<=30) AS sample,
    NULL AS day,NULL AS requested,NULL AS delivered
  FROM people p LEFT JOIN durations d ON d.bucket=p.bucket GROUP BY p.bucket
  UNION ALL
  SELECT NULL,NULL,NULL,NULL,NULL,day,SUM(requested),SUM(1-requested)
  FROM events WHERE day IS NOT NULL GROUP BY day ORDER BY day`;
}

// Keep individual application numbers and timestamps out of the API response.
export function deliveryReport(rows: Record<string, unknown>[]) {
  const daily: DeliveryDay[] = [];
  const metrics = new Map<string, DeliveryMetrics>();
  for (const r of rows) {
    if (typeof r.day === 'string') {
      daily.push({ date:r.day, requested:Number(r.requested), delivered:Number(r.delivered) });
      continue;
    }
    const sample: number[] = JSON.parse(String(r.sample));
    sample.sort((a,b) => a-b);
    const middle = Math.floor(sample.length / 2);
    const expectedHours = !sample.length ? null : sample.length % 2
      ? sample[middle] : (sample[middle - 1] + sample[middle]) / 2;
    metrics.set(String(r.bucket), {
      participants:Number(r.participants), timed:Number(r.timed), expectedHours,
      averageHours:r.averageHours == null ? null : Number(r.averageHours),
    });
  }
  function get(...keys: unknown[]): DeliveryMetrics {
    return metrics.get(JSON.stringify(keys)) ?? { participants:0, timed:0, averageHours:null, expectedHours:null };
  }
  return { total:{ ...get(), daily }, get };
}
