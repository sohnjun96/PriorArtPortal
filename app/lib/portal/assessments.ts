import { conflict, iso, PortalError, required } from './common';
import { deliveryRevisionSql as revision, notFound, type Ctx } from './store';
import { koreaDate } from './prompts';
import { examinationHistory, examinationNoticePdf, examinationNotices } from './kipris';
import { readNoticePdf } from './notice-pdf';
import { afterGrantReason, evaluate, selectHistory, type Assessment, type AssessmentMode, type AssessmentSummary, type Delivered, type DeliveredCitation } from './utilization';
import { claimCheck, confirmedAssessment, grantDispatch, missingBodyReason, paceNoticeCall, retryBodyReason, type NoticeOutcome } from './notice-checks';
import { analyzeNotice, inventiveStep } from './notice-analysis';
import { noticeInterpreter } from './notice-openai';
import { examples, sampleHistory, isPracticeAssessment } from './assessment-sample';
import { familyFailure, withFamilies } from './family-assessment';

type RequestInfo = { number:string; created:string; referenceDate:string; revision:number; jobs:number };

function showSourceStatus(item:Pick<AssessmentSummary,'grade'|'reason'>) {
  if (item.grade!=='review' || item.reason!==missingBodyReason) return;
  item.grade='awaiting';
  item.reason=retryBodyReason;
}

// The (request_id, mode) index puts 'after' before 'latest'. Match the visible
// badge, including saved verdicts predating grant and missing-body recovery.
export const primaryUtilizationSql = `coalesce((
  SELECT CASE
    WHEN a.delivery_revision<>${revision} THEN 'stale'
    WHEN ${grantDispatch} IS NOT NULL THEN 'full'
    WHEN json_extract(a.assessment,'$.grade')='review'
      AND json_extract(a.assessment,'$.reason')='${missingBodyReason}' THEN 'awaiting'
    ELSE json_extract(a.assessment,'$.grade') END
  FROM portal_utilization a WHERE a.request_id=r.id ORDER BY a.mode LIMIT 1
),'unchecked')`;

// IDs must come from the caller's already authorized page, including any allowed demo rows.
export async function assessmentSummaries(c:Ctx, ids:string[]) {
  const result = new Map<string,AssessmentSummary[]>();
  if (!ids.length) return result;
  const rows = await c.all<Pick<AssessmentSummary,'mode'|'grade'|'reason'> & {id:string; novelty:number|null; stale:number; grantDispatch:string|null}>(
    `SELECT r.id,a.mode,json_extract(a.assessment,'$.grade') AS grade,json_extract(a.assessment,'$.novelty') AS novelty,
      CASE WHEN json_extract(a.assessment,'$.grade') IN ('review','awaiting') THEN json_extract(a.assessment,'$.reason') END AS reason,
      ${grantDispatch} AS grantDispatch,a.delivery_revision<>${revision} AS stale
      FROM portal_utilization a JOIN portal_requests r ON a.request_id=r.id
      WHERE a.request_id IN (SELECT value FROM json_each(?)) ORDER BY a.mode`,JSON.stringify(ids));
  for (const row of rows) {
    if (row.grantDispatch) {
      row.grade='full';
      row.novelty=0;
      delete row.reason;
    }
    showSourceStatus(row);
    const {id,mode,grade,novelty,stale,reason}=row;
    result.set(id,[...(result.get(id) ?? []),{mode,grade:stale ? 'review' : grade,
      novelty:stale || novelty === null ? null : !!novelty,stale:!!stale,...(!stale && reason && {reason})}]);
  }
  return result;
}

async function loadDeliveries(c:Ctx, requestId:string) {
  const rows = await c.all<Omit<DeliveredCitation,'rank'> & {model:string; version:number; delivered:string; rank:number|null}>(
    `SELECT j.model,j.version,s.delivered,a.rank,
    json_extract(a.citation,'$.kind') AS kind,
    json_extract(a.citation,'$.publication') AS publication,json_extract(a.citation,'$.publicationDate') AS publicationDate,
    json_extract(a.citation,'$.volume') AS volume,json_extract(a.citation,'$.issue') AS issue,
    json_extract(a.citation,'$.pages') AS pages,json_extract(a.citation,'$.bibliography') AS bibliography,
    coalesce(nullif(json_extract(a.citation,'$.documentNumber'),''),json_extract(a.citation,'$.title')) AS name
    FROM portal_jobs j JOIN portal_results s ON s.id=j.result_id AND s.job_id=j.id
    LEFT JOIN portal_citations a ON a.result_id=s.id
    WHERE j.request_id=? AND j.state='delivered' ORDER BY j.rowid,a.rank`,requestId);
  const jobs = new Map<string,Delivered>();
  for (const {model,version,delivered,rank,...citation} of rows) {
    if (!jobs.has(model)) jobs.set(model,{model,version,delivered,citations:[]});
    if (rank !== null) jobs.get(model)!.citations.push({rank,...citation});
  }
  return [...jobs.values()];
}

export async function utilizationEndpoint(c:Ctx, requestId:string) {
  const mode = c.query.get('mode');
  required(mode === 'after' || mode === 'latest','평가 기준을 선택해 주세요.');
  c.allow(c.actor.via === 'session');
  const row = await c.first<RequestInfo>(`SELECT number,created,reference_date AS referenceDate,${revision} AS revision,
    (SELECT count(*) FROM portal_jobs WHERE request_id=r.id) AS jobs
    FROM portal_requests r WHERE r.id=? AND r.bureau=? AND r.cancelled IS NULL AND (r.owner=? OR ?=1)`,
    requestId,c.bureau,c.actor.id,Number(c.manager || c.demo));
  if (!row) throw notFound();
  if (c.method === 'GET') {
    const saved = await c.first<{assessment:string;delivery_revision:number;grantDispatch:string|null}>(
      `SELECT a.assessment,a.delivery_revision,${grantDispatch} AS grantDispatch
       FROM portal_utilization a JOIN portal_requests r ON a.request_id=r.id WHERE a.request_id=? AND a.mode=?`,requestId,mode);
    const stale = !!saved && saved.delivery_revision !== row.revision;
    const assessment:Assessment|null=saved && !stale ? JSON.parse(saved.assessment) : null;
    if (assessment) {
      if (saved?.grantDispatch && assessment.grade==='review') {
        assessment.selected=[saved.grantDispatch];
        assessment.grade='full';
        assessment.reason=afterGrantReason;
        assessment.novelty=false;
        for (const model of assessment.models) {
          model.grade='full';
          model.novelty=false;
        }
      }
      showSourceStatus(assessment);
      assessment.notices.forEach(showSourceStatus);
      if (assessment.grade==='awaiting') for (const model of assessment.models)
        if (model.grade==='review') model.grade='awaiting';
    }
    return {stale,assessment};
  }
  const batch = c.query.get('batch')==='1';
  const basis = c.query.has('basis');
  if (basis) {
    c.allow(c.manager || c.demo);
    required(c.query.get('basis')==='1' && !batch && mode==='after' && !c.query.has('retry'),
      '진보성 확인은 의뢰 후 첫 통지 한 건씩만 가능합니다.');
  }
  const family=c.query.get('retry')==='family';
  if (batch) required(mode==='after' || family,'일괄 조회는 의뢰 후 첫 통지 기준으로만 가능합니다.');
  if (c.query.has('retry')) required(batch && (family || c.query.get('retry')==='review'),'재평가 요청을 확인해 주세요.');
  const token = await claimCheck(c,requestId,batch);
  if (!token) return {outcome:'skipped'};
  try {
    if (basis) return await checkInventiveStep(c,requestId,row,token);
    if (family) return await reassessFamily(c,requestId,row,mode,token);
    const assessment = await assess(c,requestId,row,mode,token);
    if (!batch) return {assessment,stale:false};
    const outcome:NoticeOutcome = assessment.grade==='pending' || !assessment.history.some(e=>e.date>assessment.requested)
      ? 'waiting' : assessment.grade;
    return {outcome};
  } finally {
    await c.sql('DELETE FROM portal_notice_checks WHERE request_id=? AND token=?',requestId,token).run();
  }
}

// This explicit batch never refreshes the history timestamp or changes modes.
// Check the claim, manual decision and delivery version again in the write.
async function reassessFamily(c:Ctx, id:string, row:RequestInfo, mode:AssessmentMode, token:string) {
  const stored=await c.first<{assessment:string}>(`SELECT assessment FROM portal_utilization
    WHERE request_id=? AND mode=? AND checked=? AND delivery_revision=?`,id,mode,String(c.body.lastChecked),row.revision);
  if (!stored) return {outcome:'skipped'};
  const saved:Assessment=JSON.parse(stored.assessment);
  const first=saved.notices[0];
  if (!['partial','none'].includes(saved.grade) || !first || first.kind!=='cited' || saved.mode!==mode ||
      saved.sample!==isPracticeAssessment(c) || saved.requested!==koreaDate(Date.parse(row.created)) ||
      !first.event.sendNumber || first.event.sendNumber!==saved.selected[0]) return {outcome:'skipped'};
  const deliveries=await loadDeliveries(c,id);
  let next:Assessment;
  try { next=await withFamilies(c,row,saved,deliveries); }
  catch (error) { throw familyFailure(error); }
  if (!['full','partial','none'].includes(next.grade) || next.matched<saved.matched || next.total!==saved.total ||
      saved.models.some(m=>!next.models.some(n=>n.model===m.model && n.version===m.version && n.matched>=m.matched))) throw conflict();
  const json=JSON.stringify(next);
  required(new TextEncoder().encode(json).length<1_800_000,'패밀리 대조 근거가 너무 많아 기존 판정을 유지했습니다.');
  await c.commit([
    c.sql(`UPDATE portal_utilization SET assessment=? WHERE request_id=? AND mode=? AND checked=? AND delivery_revision=?
      AND EXISTS (SELECT 1 FROM portal_requests r JOIN portal_notice_checks t ON t.request_id=r.id
        WHERE r.id=? AND r.bureau=? AND r.cancelled IS NULL AND ${revision}=? AND t.token=? AND t.expires>?
          AND NOT EXISTS (SELECT 1 FROM portal_manual_utilization mu WHERE mu.request_id=r.id AND mu.delivery_revision=?))`,
      json,id,mode,saved.checked,row.revision,id,c.bureau,row.revision,token,iso(),row.revision),
    c.guard(),c.event(id,mode+'/family/'+saved.grade+'/'+next.grade),
  ],'납품본이나 직권 판정이 변경되어 재판정하지 않았습니다.');
  return {outcome:next.grade,changed:next.grade!==saved.grade,
    review:firstReview(next)};
}

function firstReview(assessment:Assessment) {
  return assessment.notices[0]?.findings.some(f=>f.links?.some(l=>l.basis==='review')) ?? false;
}

// Fill just the missing ground of a confirmed first notice. The saved assessment
// pins the dispatch and the exercise scenario, never a selection sent by the client.
async function checkInventiveStep(c:Ctx,requestId:string,row:RequestInfo,token:string) {
  const saved=await c.first<{assessment:string;checked:string}>(`SELECT assessment,checked FROM portal_utilization
    WHERE request_id=? AND mode='after' AND delivery_revision=?`,requestId,row.revision);
  if (!saved || saved.checked!==c.body.checked) throw conflict();
  const result:Assessment=JSON.parse(saved.assessment);
  const first=result.notices[0];
  if (result.grade!=='full' || first?.kind!=='cited' || first.event.kind!=='notice' ||
      !first.event.sendNumber || first.event.sendNumber!==result.selected[0] || first.inventiveStep!=null) throw conflict();
  const requested=koreaDate(Date.parse(row.created));
  if (requested!==result.requested) throw conflict();
  const pace=(send:()=>Promise<Response>)=>paceNoticeCall(c.db,send);
  const fixture=isPracticeAssessment(c) ? sampleHistory(result.example ?? 'sequence',requested) : null;
  const history=fixture ? fixture.history : await examinationHistory(row.number,pace);
  const target=selectHistory(history,'after',requested).selected[0];
  if (target?.kind!=='notice' || target.sendNumber!==first.event.sendNumber || target.date!==first.event.date)
    throw new PortalError(502,'저장된 첫 통지서와 발송 이력이 달라 기존 판정을 유지했습니다.','NOTICE_RECHECK_FAILED');
  let source=fixture ? fixture.texts.find(t=>t.event===target) : (await examinationNotices(row.number,[target],pace))[0];
  if (!fixture && source && !source.reasons.trim() && inventiveStep(source)!==true) {
    const bytes=await examinationNoticePdf(row.number,target,pace);
    source=bytes ? await readNoticePdf(bytes,row.number,source).catch(()=>undefined) : undefined;
  }
  const found=source && inventiveStep(source);
  if (found==null || !found && !source?.reasons.trim())
    throw new PortalError(502,'이 통지서의 진보성 여부를 확인할 수 없어 기존 판정을 유지했습니다.','NOTICE_BASIS_UNAVAILABLE');
  await c.commit([
    c.sql(`UPDATE portal_utilization SET assessment=json_set(assessment,'$.notices[0].inventiveStep',json(?))
      WHERE request_id=? AND mode='after' AND delivery_revision=? AND checked=?
        AND json_extract(assessment,'$.notices[0].inventiveStep') IS NULL
        AND EXISTS (SELECT 1 FROM portal_requests r JOIN portal_notice_checks t ON t.request_id=r.id
          WHERE r.id=? AND r.bureau=? AND r.cancelled IS NULL AND ${revision}=? AND t.token=?)`,
      JSON.stringify(found),requestId,row.revision,saved.checked,requestId,c.bureau,row.revision,token),
    c.guard(),c.event(requestId,'after/inventiveStep/'+found),
  ],'판정이나 납품본이 변경됐습니다. 화면을 새로고침해 주세요.');
  return {inventiveStep:found};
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
  const analyses = await Promise.all(sources.map(async (source,index) => {
    if (sample || source.reasons.trim()) return analyzeNotice(source,interpret);
    const bytes=await examinationNoticePdf(row.number,source.event,pace);
    if (!bytes) return analyzeNotice(source);
    const pdf=await readNoticePdf(bytes,row.number,source).catch(()=>undefined);
    if (!pdf) return {event:source.event,method:'unavailable' as const,kind:'review' as const,findings:[],
      reason:'통지서 PDF에서 출원번호·발송번호와 거절이유를 함께 확인하지 못했습니다. 원문을 확인해 주세요.'};
    sources[index]=pdf;
    return {...await analyzeNotice(pdf,interpret),source:'pdf' as const};
  }));
  let assessment:Assessment = {
    ...evaluate(plan,analyses,deliveries), mode, requested, checked, sample, outstanding:row.jobs-deliveries.length,
    ...(sample && {example:example as keyof typeof examples}),
  };
  if (analyses.some(n=>n.kind==='cited' && n.findings.some(f=>f.kind==='patent')) &&
      deliveries.some(d=>d.citations.some(item=>item.kind==='patent'))) {
    try { assessment=await withFamilies(c,row,assessment,deliveries,sources); }
    catch (error) {
      if (error instanceof PortalError && error.status===429) throw error;
      if (await c.first(`SELECT 1 FROM portal_utilization a JOIN portal_requests r ON a.request_id=r.id
        WHERE a.request_id=? AND a.mode=? AND a.delivery_revision=? AND ${confirmedAssessment}`,requestId,mode,row.revision))
        throw familyFailure(error);
      assessment.family={version:1,checked:iso(),before:assessment.grade,pending:true};
    }
  }
  const json = JSON.stringify(assessment);
  if (assessment.grade==='awaiting' && await c.first(`SELECT 1 FROM portal_utilization a JOIN portal_requests r ON a.request_id=r.id
    WHERE a.request_id=? AND a.mode=? AND a.delivery_revision=? AND ${confirmedAssessment}`,
    requestId,mode,row.revision))
    throw new PortalError(502,'KIPRIS Plus에 통지서 원문이 없어 이전 판정을 유지했습니다.','NOTICE_SOURCE_MISSING');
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
