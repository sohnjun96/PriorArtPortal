import { iso, PortalError, required } from './common';
import { deliveryRevisionSql as revision, notFound, type Ctx } from './store';
import { koreaDate } from './prompts';
import { examinationHistory, examinationNotices } from './kipris';
import { evaluate, selectHistory, type Assessment, type AssessmentMode, type AssessmentSummary, type Delivered } from './utilization';
import { claimCheck, paceNoticeCall, type NoticeOutcome } from './notice-checks';
import { analyzeNotice } from './notice-analysis';
import { noticeInterpreter } from './notice-openai';
import { examples, sampleHistory, isPracticeAssessment } from './assessment-sample';

type RequestInfo = { number:string; created:string; revision:number; jobs:number };

// IDs must come from the caller's already authorized page, including any allowed demo rows.
export async function assessmentSummaries(c:Ctx, ids:string[]) {
  const result = new Map<string,AssessmentSummary[]>();
  if (!ids.length) return result;
  const rows = await c.all<Pick<AssessmentSummary,'mode'|'grade'|'reason'> & {id:string; novelty:number|null; stale:number}>(
    `SELECT r.id,u.mode,json_extract(u.assessment,'$.grade') AS grade,json_extract(u.assessment,'$.novelty') AS novelty,
      CASE WHEN json_extract(u.assessment,'$.grade')='review' THEN json_extract(u.assessment,'$.reason') END AS reason,
      u.delivery_revision<>${revision} AS stale FROM portal_utilization u JOIN portal_requests r ON u.request_id=r.id
      WHERE u.request_id IN (SELECT value FROM json_each(?)) ORDER BY u.mode`,JSON.stringify(ids));
  for (const {id,mode,grade,novelty,stale,reason} of rows) {
    result.set(id,[...(result.get(id) ?? []),{mode,grade:stale ? 'review' : grade,
      novelty:stale || novelty === null ? null : !!novelty,stale:!!stale,...(!stale && reason && {reason})}]);
  }
  return result;
}

async function loadDeliveries(c:Ctx, requestId:string) {
  const rows = await c.all<{model:string; version:number; delivered:string; rank:number|null;
    kind:'patent'|'npl'; name:string}>(`SELECT j.model,j.version,s.delivered,a.rank,
    json_extract(a.citation,'$.kind') AS kind,
    coalesce(nullif(json_extract(a.citation,'$.documentNumber'),''),json_extract(a.citation,'$.title')) AS name
    FROM portal_jobs j JOIN portal_results s ON s.id=j.result_id AND s.job_id=j.id
    LEFT JOIN portal_citations a ON a.result_id=s.id
    WHERE j.request_id=? AND j.state='delivered' ORDER BY j.rowid,a.rank`,requestId);
  const jobs = new Map<string,Delivered>();
  for (const {model,version,delivered,rank,kind,name} of rows) {
    if (!jobs.has(model)) jobs.set(model,{model,version,delivered,citations:[]});
    if (rank !== null) jobs.get(model)!.citations.push({rank,kind,name});
  }
  return [...jobs.values()];
}

export async function utilizationEndpoint(c:Ctx, requestId:string) {
  const mode = c.query.get('mode');
  required(mode === 'after' || mode === 'latest','평가 기준을 선택해 주세요.');
  c.allow(c.actor.via === 'session');
  const row = await c.first<RequestInfo>(`SELECT number,created,${revision} AS revision,
    (SELECT count(*) FROM portal_jobs WHERE request_id=r.id) AS jobs
    FROM portal_requests r WHERE r.id=? AND r.bureau=? AND r.cancelled IS NULL AND (r.owner=? OR ?=1)`,
    requestId,c.bureau,c.actor.id,Number(c.manager || c.demo));
  if (!row) throw notFound();
  if (c.method === 'GET') {
    const saved = await c.first<{assessment:string;delivery_revision:number}>(
      'SELECT assessment,delivery_revision FROM portal_utilization WHERE request_id=? AND mode=?',requestId,mode);
    const stale = !!saved && saved.delivery_revision !== row.revision;
    return {stale,assessment:saved && !stale ? JSON.parse(saved.assessment) as Assessment : null};
  }
  const batch = c.query.get('batch')==='1';
  if (batch) required(mode==='after','일괄 조회는 의뢰 후 첫 통지 기준으로만 가능합니다.');
  if (c.query.has('retry')) required(batch && c.query.get('retry')==='review','확인 필요 건의 재평가 요청을 확인해 주세요.');
  const token = await claimCheck(c,requestId,batch);
  if (!token) return {outcome:'skipped'};
  try {
    const assessment = await assess(c,requestId,row,mode,token);
    if (!batch) return {assessment,stale:false};
    const outcome:NoticeOutcome = assessment.grade==='pending' || !assessment.history.some(e=>e.date>assessment.requested)
      ? 'waiting' : assessment.grade;
    return {outcome};
  } finally {
    await c.sql('DELETE FROM portal_notice_checks WHERE request_id=? AND token=?',requestId,token).run();
  }
}

async function assess(c:Ctx, requestId:string, row:RequestInfo, mode:AssessmentMode, token:string) {
  const checked = iso();
  const deliveries = await loadDeliveries(c,requestId);
  required(deliveries.length,'AI 검색 결과가 납품되면 평가할 수 있습니다.');
  const requested = koreaDate(Date.parse(row.created));
  const sample = isPracticeAssessment(c);
  const example = c.body.example ?? 'sequence';
  required((sample || c.body.example === undefined) && typeof example === 'string' &&
    Object.hasOwn(examples,example),'연습 이력을 확인해 주세요.');
  const fixture = sample ? sampleHistory(example as keyof typeof examples,requested,
    deliveries.find(d => d.citations.length)?.citations[0]) : null;
  const pace = (send:()=>Promise<Response>) => paceNoticeCall(c.db,send);
  const history = fixture ? fixture.history : await examinationHistory(row.number,pace);
  const plan = selectHistory(history,mode,requested);
  const selected = plan.selected.filter(e => e.kind === 'notice');
  if (c.query.get('retry')==='review') {
    const saved = await c.first<{sendNumber:string}>(`SELECT json_extract(assessment,'$.notices[0].event.sendNumber') AS sendNumber
      FROM portal_utilization WHERE request_id=? AND mode='after'`,requestId);
    if (!selected.length || !sample && selected[0].sendNumber!==saved?.sendNumber)
      throw new PortalError(502,'기존 첫 통지서를 다시 확인할 수 없어 이전 평가를 유지했습니다.','NOTICE_RECHECK_FAILED');
  }
  const sources = fixture ? selected.map(e => fixture.texts.find(t => t.event === e)!)
    : selected.length ? await examinationNotices(row.number,selected,pace) : [];
  const interpret = sample || !sources.length ? undefined : noticeInterpreter();
  const analyses = await Promise.all(sources.map(source => analyzeNotice(source,interpret)));
  const assessment:Assessment = {
    ...evaluate(plan,analyses,deliveries), mode, requested, checked, sample, outstanding:row.jobs-deliveries.length,
    ...(sample && {example:example as keyof typeof examples}),
  };
  const json = JSON.stringify(assessment);
  required(new TextEncoder().encode(json).length < 1_800_000,'평가 근거가 너무 많습니다. 통지서 원문을 확인해 주세요.');
  await c.commit([
    c.sql(`INSERT INTO portal_utilization(request_id,mode,delivery_revision,checked,assessment)
      SELECT r.id,?,?,?,? FROM portal_requests r WHERE r.id=? AND r.bureau=? AND r.cancelled IS NULL AND ${revision}=?
      AND EXISTS (SELECT 1 FROM portal_notice_checks WHERE request_id=r.id AND token=?)
      ON CONFLICT(request_id,mode) DO UPDATE SET delivery_revision=excluded.delivery_revision,
      checked=excluded.checked,assessment=excluded.assessment WHERE excluded.checked>=portal_utilization.checked`,
      mode,row.revision,checked,json,requestId,c.bureau,row.revision,token),
    c.guard(), c.event(requestId,mode + '/' + assessment.grade),
  ],'납품본이나 평가 결과가 변경됐습니다. 다시 평가해 주세요.');
  return assessment;
}
