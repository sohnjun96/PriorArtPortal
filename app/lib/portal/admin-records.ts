import { integer, required, value } from './common';
import { reportScope, requestMonth } from './stats';
import { versionSql, type Ctx } from './store';
import { assessmentSummaries } from './assessments';
import type { AssessmentSummary } from './utilization';

export type RecordOwner = {
  requestId:string; applicationNumber:string; title:string; bureau:string; division:string;
  examiner:string; requestedAt:string; demo:boolean;
};
export type RecordJob = {
  requestId:string; jobId:string; version:number; model:string; modelVersion:string; promptVersion:string; author:string;
  state:string; evaluated:number; deliveredAt:string | null; documents:number; cited:number; avgScore:number | null;
};
export type AdminCase = RecordOwner & {
  state:string; cpc:string[]; versionLabel:string; referenceDate:string; targets:number[]; notes:string;
  delivered:number; evaluated:number; jobs:RecordJob[];
  evaluation?:Pick<RecordJob,'documents'|'cited'|'avgScore'>;
  assessments?:AssessmentSummary[];
};
export type AdminReference = RecordOwner & {
  jobId:string; version:number; model:string; modelVersion:string; promptVersion:string; author:string;
  citationId:string; rank:number; kind:string; documentNumber:string; referenceTitle:string; bibliography:string;
  cited:number | null; score:number | null; hasReport:number;
};
export type RecordOptions = { months:string[]; divisions:string[]; examiners:string[]; models:string[] };
export type RecordPage<T> = { items:T[]; page:number; total:number; pages:number };

const owner = 'coalesce(l.login_id,r.owner)';
const author = "coalesce(u.login_id,j.assignee,'')";
const common = `r.id AS requestId,r.number AS applicationNumber,r.title,r.bureau,r.division,
  ${owner} AS examiner,r.created AS requestedAt`;
const size = 25;
const averageScore = (points:number, ratings:number) => ratings ? Math.round(points * 100 / ratings) / 100 : null;
const caseStates = ['pending','in_progress','failed','partial','waiting','rating','evaluated','cancelled'];
const caseStatus = `CASE
  WHEN r.cancelled IS NOT NULL THEN 'cancelled'
  WHEN count(e.result_id)=count(*) THEN 'evaluated'
  WHEN count(j.result_id)=count(*) THEN CASE WHEN count(e.result_id)>0 THEN 'rating' ELSE 'waiting' END
  WHEN count(j.result_id)>0 THEN 'partial'
  WHEN sum(j.state='in_progress')>0 THEN 'in_progress'
  WHEN sum(j.state='failed')>0 THEN 'failed' ELSE 'pending' END`;

async function choices(c:Ctx, scope:string, args:string[], month:string, division:string, literature:boolean):Promise<RecordOptions> {
  const base = ' FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id' +
    (literature ? ' JOIN portal_citations a ON a.result_id=j.result_id' : '') +
    ' LEFT JOIN portal_org_logins l ON l.user_id=r.owner WHERE ' + scope;
  const byMonth = base + (month ? ' AND ' + requestMonth + '=?' : '');
  const monthArgs = month ? [...args, month] : args;
  const byDivision = byMonth + (division ? ' AND r.division=?' : '');
  const selectedArgs = division ? [...monthArgs, division] : monthArgs;
  const lists = await c.db.batch<{item:string}>([
    c.sql('SELECT DISTINCT ' + requestMonth + ' AS item' + base + ' ORDER BY item DESC', ...args),
    c.sql('SELECT DISTINCT r.division AS item' + byMonth + ' ORDER BY item', ...monthArgs),
    c.sql('SELECT DISTINCT ' + owner + ' AS item' + byDivision + ' ORDER BY item COLLATE NOCASE', ...selectedArgs),
    c.sql('SELECT DISTINCT j.model AS item' + byDivision + ' ORDER BY item COLLATE NOCASE', ...selectedArgs),
  ]);
  const [months, divisions, examiners, models] = lists.map(list => list.results.map(row => row.item));
  return { months, divisions, examiners, models };
}

export async function adminRecords(c:Ctx, literature:boolean) {
  c.allow(c.manager);
  const { filters, args, month, division } = reportScope(c);
  if (literature) filters.push('r.cancelled IS NULL');
  if (c.query.get('detail') === 'filters') return choices(c, filters.join(' AND '), args, month, division, literature);
  const page = integer(Number(c.query.get('page') || 1),1,1_000_000);
  const offset = (page-1)*size;
  const model = value(c.query.get('model'),40,true);
  const examiner = value(c.query.get('examiner'),200,true);
  const state = value(c.query.get('state'),30,true);
  const q = value(c.query.get('q'),150,true);
  if (month) { filters.push(requestMonth + '=?'); args.push(month); }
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
    const conditions = new Map([
      ['waiting','t.score IS NULL'], ['evaluated','t.score IS NOT NULL'], ['cited','t.cited=1'],
      ['uncited','t.cited=0'], ['undecided','t.score IS NOT NULL AND t.cited IS NULL'],
    ]);
    if (state) {
      const condition = conditions.get(state);
      required(condition, '평가 상태를 확인해 주세요.');
      filters.push(condition);
    }
    const rows = await c.all<AdminReference & {total:number}>(`SELECT ${common},j.id AS jobId,j.version,j.model,
      s.model_version AS modelVersion,s.method_version AS promptVersion,${author} AS author,
      a.id AS citationId,a.rank,json_extract(a.citation,'$.kind') AS kind,
      json_extract(a.citation,'$.documentNumber') AS documentNumber,json_extract(a.citation,'$.title') AS referenceTitle,
      json_extract(a.citation,'$.bibliography') AS bibliography, a.report_md<>'' AS hasReport,
      t.cited,t.score,count(*) OVER() AS total
      FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id JOIN portal_results s ON s.id=j.result_id
      JOIN portal_citations a ON a.result_id=s.id LEFT JOIN portal_ratings t ON t.citation_id=a.id
      LEFT JOIN portal_org_logins l ON l.user_id=r.owner LEFT JOIN portal_org_logins u ON u.user_id=j.assignee
      WHERE ${filters.join(' AND ')} ORDER BY r.created DESC,r.id DESC,j.model,a.rank LIMIT ? OFFSET ?`, ...args,size,offset);
    const total = rows[0]?.total ?? 0;
    const items = rows.map(row => ({...row, demo:row.bureau === c.demoBureau}));
    return { items, page, total, pages:Math.ceil(total/size) } satisfies RecordPage<AdminReference>;
  }

  required(!state || caseStates.includes(state), '의뢰 상태를 확인해 주세요.');
  type Row = Omit<AdminCase,'jobs'|'cpc'|'targets'|'demo'> & { total:number; cpc:string; targets:string };
  const rows = await c.all<Row>(`WITH cases AS (
    SELECT ${common},r.cpc,json_extract(r.claims,'$.versionLabel') AS versionLabel,
      r.reference_date AS referenceDate,r.targets,r.notes,count(j.result_id) AS delivered,count(e.result_id) AS evaluated,
      ${caseStatus} AS state
    FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id
    LEFT JOIN portal_evaluations e ON e.result_id=j.result_id LEFT JOIN portal_org_logins l ON l.user_id=r.owner
    WHERE ${filters.join(' AND ')} GROUP BY r.id
  ) SELECT *,count(*) OVER() AS total FROM cases WHERE (?='' OR state=?)
    ORDER BY requestedAt DESC,requestId DESC LIMIT ? OFFSET ?`, ...args,state,state,size,offset);
  type JobRow = Omit<RecordJob,'avgScore'> & { points:number; ratings:number };
  const jobs = rows.length ? await c.all<JobRow>(`SELECT j.request_id AS requestId,j.id AS jobId,j.version,j.model,j.state,
      ${versionSql.model} AS modelVersion,${versionSql.prompt} AS promptVersion,${author} AS author,
      e.result_id IS NOT NULL AS evaluated,s.delivered AS deliveredAt,count(a.id) AS documents,
      coalesce(sum(t.cited),0) AS cited,coalesce(sum(t.score),0) AS points,count(t.score) AS ratings
    FROM portal_jobs j JOIN portal_requests r ON r.id=j.request_id LEFT JOIN portal_results s ON s.id=j.result_id
    LEFT JOIN portal_org_logins u ON u.user_id=j.assignee LEFT JOIN portal_evaluations e ON e.result_id=s.id
    LEFT JOIN portal_citations a ON a.result_id=s.id LEFT JOIN portal_ratings t ON t.citation_id=a.id
    WHERE j.request_id IN (SELECT value FROM json_each(?)) GROUP BY j.id ORDER BY j.rowid`,
    JSON.stringify(rows.map(row => row.requestId))) : [];
  const total = rows[0]?.total ?? 0;
  const summaries = await assessmentSummaries(c,rows.map(row => row.requestId));
  const items = rows.map(row => {
    const requestJobs:RecordJob[] = [];
    let documents = 0, cited = 0, points = 0, ratings = 0;
    for (const entry of jobs) {
      if (entry.requestId !== row.requestId) continue;
      const { points:jobPoints, ratings:jobRatings, ...job } = entry;
      requestJobs.push({ ...job, avgScore:averageScore(jobPoints,jobRatings) });
      documents += job.documents;
      cited += job.cited;
      points += jobPoints;
      ratings += jobRatings;
    }
    return { ...row, demo:row.bureau === c.demoBureau, cpc:JSON.parse(row.cpc), targets:JSON.parse(row.targets),
      assessments:summaries.get(row.requestId), jobs:requestJobs,
      evaluation:row.state === 'evaluated' ? { documents, cited, avgScore:averageScore(points,ratings) } : undefined };
  });
  return { items, page, total, pages:Math.ceil(total/size) } satisfies RecordPage<AdminCase>;
}
