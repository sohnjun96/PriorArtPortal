import { integer, required, value } from './common';
import { reportScope, requestMonth, requestPeriod } from './stats';
import { selectedScores } from './rating-stats';
import { versionSql, type Ctx } from './store';
import { assessmentSummaries, primaryUtilizationSql } from './assessments';
import { manualJoin } from './notice-checks';
import { evaluationSummary, ratingJoins, ratingTotals, type RatingTotals, type RequestEvaluation } from './request-evaluation';
import { utilizationLabels, type AssessmentSummary, type ManualGrade } from './utilization';

export type RecordOwner = {
  requestId:string; applicationNumber:string; title:string; bureau:string; division:string;
  examiner:string; requestedAt:string; demo:boolean;
};
export type RecordJob = RequestEvaluation & {
  requestId:string; jobId:string; version:number; model:string; modelVersion:string; promptVersion:string; author:string;
  state:string; evaluated:number; deliveredAt:string | null;
};
export type AdminCase = RecordOwner & {
  state:string; cpc:string[]; versionLabel:string; referenceDate:string; notes:string;
  delivered:number; evaluated:number; jobs:RecordJob[];
  evaluation?:RequestEvaluation;
  assessments?:AssessmentSummary[];
  manualGrade?:ManualGrade;
};
export type AdminReference = RecordOwner & {
  jobId:string; version:number; model:string; modelVersion:string; promptVersion:string; author:string;
  citationId:string; rank:number; kind:string; documentNumber:string; referenceTitle:string; bibliography:string;
  cited:number | null; score:number | null; hasReport:number;
};
export type RecordOptions = { months:string[]; divisions:string[]; examiners:string[]; models:string[] };
export type RecordPage<T> = { items:T[]; page:number; total:number; pages:number };

// Mask the identity before searching or filtering so the underlying work stays accessible.
function accountNameSql(c:Ctx, id:'r.owner' | 'j.assignee') {
  const login = id === 'r.owner' ? 'l.login_id' : 'u.login_id';
  const name = `coalesce(${login},${id},'')`;
  return c.admin ? name : `CASE WHEN EXISTS(SELECT 1 FROM portal_users p WHERE p.id=${id} AND p.is_admin=1)
    THEN '' ELSE ${name} END`;
}
const size = 25;
const caseStates = ['pending','in_progress','failed','partial','waiting','rating','evaluated','cancelled'];
const citationConditions = new Map([
  ['cited','t.cited=1'], ['uncited','t.cited=0'], ['undecided','t.score IS NOT NULL AND t.cited IS NULL'],
]);
const literatureStates = new Map([
  ['waiting','t.score IS NULL'], ['evaluated','t.score IS NOT NULL'],
  ...citationConditions, // Older clients send the citation filter in state.
]);
const caseStatus = `CASE
  WHEN r.cancelled IS NOT NULL THEN 'cancelled'
  WHEN count(e.result_id)=count(*) THEN 'evaluated'
  WHEN count(j.result_id)=count(*) THEN CASE WHEN count(e.result_id)>0 THEN 'rating' ELSE 'waiting' END
  WHEN count(j.result_id)>0 THEN 'partial'
  WHEN sum(j.state='in_progress')>0 THEN 'in_progress'
  WHEN sum(j.state='failed')>0 THEN 'failed' ELSE 'pending' END`;

// Use the same current deliveries and document-level denominators as the displayed cells.
// These subqueries are only included when the requested ordering needs them.
const evaluationOrder = (metric: string) => `CASE WHEN state='evaluated' THEN
  (SELECT ${metric} FROM portal_jobs j ${ratingJoins} WHERE j.request_id=cases.requestId) END`;
const caseSort = {
  applicationNumber: 'applicationNumber', title: 'title COLLATE NOCASE',
  examiner: "nullif(examiner,'') COLLATE NOCASE", requestedAt: 'requestedAt',
  cited: evaluationOrder('1.0 * coalesce(sum(t.cited),0) / count(a.id)'),
  score: evaluationOrder('avg(t.score)'),
  state: `CASE state WHEN 'pending' THEN 1 WHEN 'in_progress' THEN 2 WHEN 'partial' THEN 2
    WHEN 'failed' THEN 3 WHEN 'waiting' THEN 4 WHEN 'rating' THEN 5 WHEN 'evaluated' THEN 6 WHEN 'cancelled' THEN 7 END`,
  utilization: `CASE WHEN state='evaluated' THEN CASE coalesce(manualGrade,
    (SELECT ${primaryUtilizationSql} FROM portal_requests r WHERE r.id=cases.requestId))
    WHEN 'full' THEN 1 WHEN 'partial' THEN 2 WHEN 'none' THEN 3 WHEN 'pending' THEN 4
    WHEN 'review' THEN 5 WHEN 'awaiting' THEN 5 WHEN 'stale' THEN 6 ELSE 7 END END`,
};
const referenceSort = {
  applicationNumber: 'r.number',
  referenceTitle: "coalesce(nullif(referenceTitle,''), nullif(documentNumber,''), bibliography) COLLATE NOCASE",
  examiner: "nullif(examiner,'') COLLATE NOCASE", model: 'j.model COLLATE NOCASE',
  cited: 't.score IS NULL, t.cited', score: 't.score',
};
export type CaseSort = keyof typeof caseSort;
export type ReferenceSort = keyof typeof referenceSort;

function recordOrder(c: Ctx, literature: boolean) {
  const field = c.query.get('sort');
  const order = c.query.get('order') || 'asc';
  const columns: Record<string, string> = literature ? referenceSort : caseSort;
  required(order === 'asc' || order === 'desc', '정렬 방향을 확인해 주세요.');
  const fallback = literature ? 'r.created DESC,r.id DESC,j.model,a.rank,a.id' : 'requestedAt DESC,requestId DESC';
  if (!field) return fallback;
  required(Object.hasOwn(columns, field), '정렬 항목을 확인해 주세요.');
  // Keep ties stable across page boundaries, including rows with no evaluation.
  return columns[field] + (order === 'asc' ? ' ASC' : ' DESC') + ' NULLS LAST,' + fallback;
}

async function choices(c:Ctx, scope:string, args:string[], month:string, division:string, literature:boolean):Promise<RecordOptions> {
  const owner = accountNameSql(c,'r.owner');
  const base = ' FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id' +
    (literature ? ' JOIN portal_citations a ON a.result_id=j.result_id' : '') +
    ' LEFT JOIN portal_report_logins l ON l.user_id=r.owner WHERE ' + scope;
  const period = requestPeriod(month);
  const byMonth = base + (period.sql ? ' AND ' + period.sql : '');
  const monthArgs = [...args, ...period.args];
  const byDivision = byMonth + (division ? ' AND r.division=?' : '');
  const selectedArgs = division ? [...monthArgs, division] : monthArgs;
  const lists = await c.db.batch<{item:string}>([
    c.sql('SELECT DISTINCT ' + requestMonth + ' AS item' + base + ' ORDER BY item DESC', ...args),
    c.sql('SELECT DISTINCT r.division AS item' + byMonth + ' ORDER BY item', ...monthArgs),
    c.sql('SELECT DISTINCT ' + owner + ' AS item' + byDivision + ' ORDER BY item COLLATE NOCASE', ...selectedArgs),
    c.sql('SELECT DISTINCT j.model AS item' + byDivision + ' ORDER BY item COLLATE NOCASE', ...selectedArgs),
  ]);
  const [months, divisions, examiners, models] = lists.map(list => list.results.map(row => row.item));
  return { months, divisions, examiners:examiners.filter(Boolean), models };
}

export async function adminRecords(c:Ctx, literature:boolean) {
  c.allow(c.manager);
  const { filters, args, month, division } = reportScope(c);
  if (literature) filters.push('r.cancelled IS NULL');
  if (c.query.get('detail') === 'filters') return choices(c, filters.join(' AND '), args, month, division, literature);
  const owner = accountNameSql(c,'r.owner');
  const author = accountNameSql(c,'j.assignee');
  const common = `r.id AS requestId,r.number AS applicationNumber,r.title,r.bureau,r.division,
    ${owner} AS examiner,r.created AS requestedAt`;
  const page = integer(Number(c.query.get('page') || 1),1,1_000_000);
  const offset = (page-1)*size;
  const orderBy = recordOrder(c, literature);
  const model = value(c.query.get('model'),40,true);
  const examiner = value(c.query.get('examiner'),200,true);
  const state = value(c.query.get('state'),30,true);
  const q = value(c.query.get('q'),150,true);
  const period = requestPeriod(month);
  if (period.sql) { filters.push(period.sql); args.push(...period.args); }
  if (division) { filters.push('r.division=?'); args.push(division); }
  if (examiner) { filters.push(owner + '=?'); args.push(examiner); }
  if (model) {
    // A model filter selects requests, without changing their full delivery/evaluation status.
    filters.push(literature ? 'j.model=?' : 'EXISTS(SELECT 1 FROM portal_jobs m WHERE m.request_id=r.id AND m.model=?)');
    args.push(model);
  }
  if (q) {
    const extra = literature ? `||' '||${author}||' '||coalesce(json_extract(a.citation,'$.documentNumber'),'')
      ||' '||coalesce(json_extract(a.citation,'$.title'),'')||' '||coalesce(json_extract(a.citation,'$.bibliography'),'')` : '';
    filters.push(`instr(replace(lower(r.number||' '||r.title||' '||r.cpc||' '||${owner}${extra}),'-',''),replace(lower(?),'-',''))>0`);
    args.push(q);
  }
  if (literature) {
    const kind = value(c.query.get('kind'),10,true);
    required(!kind || ['patent','npl'].includes(kind),'문헌 종류를 확인해 주세요.');
    if (kind) { filters.push("json_extract(a.citation,'$.kind')=?"); args.push(kind); }
    if (state) {
      const condition = literatureStates.get(state);
      required(condition, '평가 상태를 확인해 주세요.');
      filters.push(condition);
    }
    const citation = value(c.query.get('citation'),10,true);
    if (citation) {
      const condition = citationConditions.get(citation);
      required(condition, '인용 여부를 확인해 주세요.');
      filters.push(condition);
    }
    const scores = selectedScores(c.query);
    if (scores.length) {
      filters.push(`t.score IN (${scores.map(() => '?').join(',')})`);
      args.push(...scores);
    }
    const rows = await c.all<AdminReference & {total:number}>(`SELECT ${common},j.id AS jobId,j.version,j.model,
      s.model_version AS modelVersion,s.method_version AS promptVersion,${author} AS author,
      a.id AS citationId,a.rank,json_extract(a.citation,'$.kind') AS kind,
      json_extract(a.citation,'$.documentNumber') AS documentNumber,json_extract(a.citation,'$.title') AS referenceTitle,
      json_extract(a.citation,'$.bibliography') AS bibliography, a.report_md<>'' AS hasReport,
      t.cited,t.score,count(*) OVER() AS total
      FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id JOIN portal_results s ON s.id=j.result_id
      JOIN portal_citations a ON a.result_id=s.id LEFT JOIN portal_ratings t ON t.citation_id=a.id
      LEFT JOIN portal_report_logins l ON l.user_id=r.owner LEFT JOIN portal_report_logins u ON u.user_id=j.assignee
      WHERE ${filters.join(' AND ')} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, ...args,size,offset);
    const total = rows[0]?.total ?? 0;
    const items = rows.map(row => ({...row, demo:row.bureau === c.demoBureau}));
    return { items, page, total, pages:Math.ceil(total/size) } satisfies RecordPage<AdminReference>;
  }

  required(!state || caseStates.includes(state), '의뢰 상태를 확인해 주세요.');
  const usage = [...new Set(c.query.getAll('utilization').flatMap(v => v ? v.split(',') : [])
    .flatMap(key => key === 'error' ? ['review','awaiting'] : [key]))];
  required(usage.every(key => Object.hasOwn(utilizationLabels,key)), '활용여부를 확인해 주세요.');
  // Apply the badge filter once per request, before counting and paginating.
  const having = usage.length ? `HAVING (${caseStatus})='evaluated'
    AND coalesce(manualGrade,${primaryUtilizationSql}) IN (SELECT value FROM json_each(?))` : '';
  if (usage.length) args.push(JSON.stringify(usage));
  type Row = Omit<AdminCase,'jobs'|'cpc'|'demo'> & { total:number; cpc:string };
  const rows = await c.all<Row>(`WITH cases AS (
    SELECT ${common},r.cpc,json_extract(r.claims,'$.versionLabel') AS versionLabel,
      r.reference_date AS referenceDate,r.notes,count(j.result_id) AS delivered,count(e.result_id) AS evaluated,
      ${caseStatus} AS state,json_extract(mu.decision,'$.grade') AS manualGrade
    FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id
    ${manualJoin}
    LEFT JOIN portal_evaluations e ON e.result_id=j.result_id LEFT JOIN portal_report_logins l ON l.user_id=r.owner
    WHERE ${filters.join(' AND ')} GROUP BY r.id ${having}
  ) SELECT *,count(*) OVER() AS total FROM cases
    WHERE (?='' OR state=? OR (?='in_progress' AND state='partial'))
    ORDER BY ${orderBy} LIMIT ? OFFSET ?`, ...args,state,state,state,size,offset);
  type JobRow = Omit<RecordJob,'avgScore'> & RatingTotals;
  const jobs = rows.length ? await c.all<JobRow>(`SELECT j.request_id AS requestId,j.id AS jobId,j.version,j.model,j.state,
      ${versionSql.model} AS modelVersion,${versionSql.prompt} AS promptVersion,${author} AS author,
      e.result_id IS NOT NULL AS evaluated,s.delivered AS deliveredAt,${ratingTotals}
    FROM portal_jobs j JOIN portal_requests r ON r.id=j.request_id LEFT JOIN portal_results s ON s.id=j.result_id
    LEFT JOIN portal_report_logins u ON u.user_id=j.assignee LEFT JOIN portal_evaluations e ON e.result_id=s.id
    ${ratingJoins}
    WHERE j.request_id IN (SELECT value FROM json_each(?)) GROUP BY j.id ORDER BY j.rowid`,
    JSON.stringify(rows.map(row => row.requestId))) : [];
  const total = rows[0]?.total ?? 0;
  const summaries = await assessmentSummaries(c,rows.filter(row => row.state==='evaluated').map(row => row.requestId));
  const items = rows.map(row => {
    const requestJobs:RecordJob[] = [];
    let documents = 0, cited = 0, points = 0, ratings = 0;
    for (const entry of jobs) {
      if (entry.requestId !== row.requestId) continue;
      const { points:jobPoints, ratings:jobRatings, ...job } = entry;
      requestJobs.push({ ...job, ...evaluationSummary(entry) });
      documents += job.documents;
      cited += job.cited;
      points += jobPoints;
      ratings += jobRatings;
    }
    return { ...row, demo:row.bureau === c.demoBureau, cpc:JSON.parse(row.cpc),
      assessments:summaries.get(row.requestId), jobs:requestJobs,
      manualGrade:row.state==='evaluated' ? row.manualGrade ?? undefined : undefined,
      evaluation:row.state === 'evaluated' ? evaluationSummary({documents,cited,points,ratings}) : undefined };
  });
  return { items, page, total, pages:Math.ceil(total/size) } satisfies RecordPage<AdminCase>;
}
