import { conflict, id, integer, iso, object, PortalError, required, value } from './common';
import { citationKey, normalizeCitation } from './citations';
import { activeLease } from './jobs';
import { getJob, jobPrompt, notFound, type Ctx, type JobRow } from './store';

type Saved = {id:string;job_id:string;version:number;author:string;delivered:string;searched:string;
  model_version:string;method_version:string;overall_md:string;shortfall:string};
type StoredCitation = {id:string;rank:number;citation:string;report_md:string};
type StoredClaim = {claims:{number:number}[]};

function citationList(input:unknown, max:number, claims:StoredClaim) {
  required(Array.isArray(input) && input.length<=max,'납품할 수 있는 문헌 수를 확인해 주세요.');
  const seen = new Set<string>();
  return input.map((entry, index) => {
    const item = object(entry);
    required(item.rank===index+1,'문헌을 1위부터 순서대로 입력해 주세요.');
    let citation;
    try { citation = normalizeCitation(item, index + 1); }
    catch (error) { throw new PortalError(400, error instanceof Error ? error.message : '문헌 정보를 확인해 주세요.'); }
    const signature = citationKey(citation);
    required(!seen.has(signature),'같은 모델의 납품 목록 안에 중복 문헌이 있습니다.');
    seen.add(signature);
    const relatedClaims = citation.relatedClaims ?? [];
    required(relatedClaims.every(n=>claims.claims.some(claim=>claim.number===n)), '관련 청구항 번호를 확인해 주세요.');
    return {citationId:id(),documentNumber:'',bibliography:'',url:'',publicationDate:'',...citation,relatedClaims};
  });
}

// One active draft per model. A correction assigns new citation IDs, even when
// it only reorders the same documents. Never transfer a rating by rank.
async function moveEvaluationDraft(c:Ctx, current:string, replacement:string, citations:ReturnType<typeof citationList>) {
  const work = await c.first<{revision:string;draft:string|null;memos:string}>(
    'SELECT revision,draft,memos FROM portal_evaluation_work WHERE result_id=?',current);
  if (!work) return [c.sql(`INSERT INTO portal_guard(ok) SELECT 0 WHERE EXISTS
    (SELECT 1 FROM portal_evaluation_work WHERE result_id=?)`,current)];

  const previous = await c.all<Pick<StoredCitation,'id'|'citation'>>(
    'SELECT id,citation FROM portal_citations WHERE result_id=?',current);
  const ids = new Map(previous.map(row => [citationKey(JSON.parse(row.citation)),row.id]));
  const draft: {ratings:{citationId:string;score:number|null;cited:boolean|null}[];selectedCitationId?:string|null} | null =
    work.draft && JSON.parse(work.draft);
  const priorMemos = JSON.parse(work.memos);
  const memos: Record<string,string> = {};
  let selectedCitationId:string|null = null;
  let matched = false;
  const ratings = citations.map(citation => {
    const {citationId,rank} = citation;
    const previousId = ids.get(citationKey(citation));
    const rating = draft?.ratings.find(item => item.citationId===previousId);
    if (previousId) {
      matched = true;
      if (previousId===draft?.selectedCitationId) selectedCitationId = citationId;
      if (priorMemos[previousId]) memos[citationId] = priorMemos[previousId];
    }
    return {citationId,rank,score:rating?.score ?? null,cited:rating?.cited ?? null};
  });
  const moved = draft && matched ? JSON.stringify({...draft,ratings,selectedCitationId}) : null;
  // A simultaneous autosave must invalidate this correction, not be silently lost.
  return [c.sql(`UPDATE portal_evaluation_work SET result_id=?,revision=?,draft=?,memos=?
    WHERE result_id=? AND revision=?`,replacement,id(),moved,JSON.stringify(memos),current,work.revision),c.guard()];
}

export async function deliver(c:Ctx,jobId:string,edit=false) {
  c.allow(c.staff);
  return c.once(async () => {
    const row = await getJob(c,jobId);
    if (edit) {
      c.allow(row.assignee===c.actor.id);
      if (row.state!=='delivered'||row.version!==c.body.version||row.evaluated)
        throw conflict('평가가 제출되었거나 조사 결과가 변경되어 수정할 수 없습니다.');
    } else activeLease(c,row);
    const data = object(c.body.payload);
    required(data.model===row.model && data.claimSetId===row.claim_id,'작업의 모델과 청구범위가 일치하지 않습니다.');
    const maxCitations = row.max_citations;
    const prompt = jobPrompt(row);
    const deliveredAt = iso();
    const previous = edit ? await c.first<Pick<Saved,'model_version'|'method_version'|'searched'>>(
      'SELECT model_version,method_version,searched FROM portal_results WHERE id=?',row.result_id) : null;
    if (edit && !previous) throw notFound();
    // A revision keeps its original metadata. Older API clients may supply versions for uncatalogued jobs.
    const modelVersion = previous?.model_version ?? prompt?.modelVersion ?? value(data.modelVersion,120,true);
    const methodVersion = previous?.method_version ?? prompt?.version ?? value(data.methodVersion,120,true);
    const searchedAt = previous?.searched ?? value(data.searchedAt ?? deliveredAt,45);
    required(/^\d{4}-\d{2}-\d{2}T/.test(searchedAt) && Number.isFinite(Date.parse(searchedAt)) &&
      Date.parse(searchedAt)<=Date.now()+300000,'검색 완료 일시를 확인해 주세요.');
    const overallReport = value(data.overallReportMd,120000,true);
    const claims = await c.first<{claims:string}>('SELECT claims FROM portal_requests WHERE id=?',row.request_id);
    if (!claims) throw notFound();
    const citations = citationList(data.citations,maxCitations,JSON.parse(claims.claims));
    const shortfall = value(data.shortfallReason,1000,true);
    const version = row.version+1, resultVersionId = id();
    const update = edit
      ? c.sql(`UPDATE portal_jobs SET result_id=?,version=version+1,revision=revision+1
        WHERE id=? AND revision=? AND state='delivered' AND assignee=? AND NOT EXISTS
        (SELECT 1 FROM portal_evaluations WHERE result_id=portal_jobs.result_id)`,
        resultVersionId,row.id,row.revision,c.actor.id)
      : c.sql(`UPDATE portal_jobs SET result_id=?,state='delivered',lease=NULL,expires=NULL,version=1,revision=revision+1
        WHERE id=? AND revision=? AND state='in_progress' AND assignee=? AND lease=?`,
        resultVersionId,row.id,row.revision,c.actor.id,row.lease);
    const draftRevision = c.body.draftRevision;
    required(draftRevision == null || typeof draftRevision === 'string','초안의 저장 버전을 확인해 주세요.');
    // The web editor flushes its own draft first. Block a stale tab from publishing
    // over another writer. PC clients keep their existing delivery contract.
    const draftGuard = draftRevision === undefined ? [] : [
      c.sql(`INSERT INTO portal_guard(ok) SELECT 0 WHERE
        (SELECT revision FROM portal_delivery_drafts WHERE job_id=?) IS NOT ?`, row.id, draftRevision),
    ];
    return {statements:[...draftGuard,update,c.guard(),
      c.sql('DELETE FROM portal_delivery_drafts WHERE job_id=?',row.id),
      c.sql('INSERT INTO portal_results VALUES(?,?,?,?,?,?,?,?,?,?)',resultVersionId,row.id,version,c.actor.id,deliveredAt,
        new Date(searchedAt).toISOString(),modelVersion,methodVersion,overallReport,shortfall),
      ...citations.map(({citationId,reportMd,...info})=>c.sql('INSERT INTO portal_citations VALUES(?,?,?,?,?)',
        citationId,resultVersionId,info.rank,JSON.stringify(info),reportMd)),
      ...(edit && row.result_id ? await moveEvaluationDraft(c,row.result_id,resultVersionId,citations) : []),
      c.event(resultVersionId,'v'+version),
    ],response:{resultId:row.id,resultVersionId,version,deliveredAt}};
  });
}

async function exportReports(c:Ctx, saved:Saved, citations:StoredCitation[]) {
  const format = c.query.get('format') || 'md', part = c.query.get('part') || 'overall';
  const rank = Number(c.query.get('rank'));
  const documents = [{file:'overall.md',md:saved.overall_md}, ...citations.map(row => ({
    file:'citation-'+row.rank+'.md',md:row.report_md,
  }))];
  const requested = part==='combined' ? documents : part==='overall' ? [documents[0]] :
    part==='citation' && Number.isInteger(rank) && rank>0 && rank<documents.length ? [documents[rank]] : [];
  required(requested.length && ['md','zip'].includes(format),'다운로드 형식이나 문헌 순위를 확인해 주세요.');
  // Filter after rank selection so a missing report never shifts the file for a later citation.
  const selected = requested.filter(item => item.md.trim());
  if (!selected.length) throw notFound();
  const headers = {'Content-Disposition':'attachment; filename="report-'+saved.job_id+'-v'+saved.version+'-'+
    (part==='citation'?'citation-'+rank:part)+'.'+format+'"'};
  if (format==='zip') {
    const {default:JSZip} = await import('jszip');
    const zip = new JSZip();
    for(const item of selected) zip.file(item.file,item.md);
    return new Response(await zip.generateAsync({type:'arraybuffer'}),{headers:{...headers,'Content-Type':'application/zip'}});
  }
  return new Response(selected.map(item=>item.md).join('\n\n---\n\n'),{headers:{...headers,'Content-Type':'text/markdown; charset=utf-8'}});
}

async function readEvaluation(c:Ctx, resultId:string, includeDraft:boolean) {
  // Read the submitted evaluation and its edit revision from the same snapshot.
  const [scores, ratings, work] = await c.db.batch<Record<string,unknown>>([
    c.sql('SELECT comment,updated FROM portal_evaluations WHERE result_id=?',resultId),
    c.sql(`SELECT c.id AS citationId,c.rank,r.score,r.cited FROM portal_citations c JOIN portal_ratings r ON r.citation_id=c.id
      WHERE c.result_id=? ORDER BY c.rank`,resultId),
    ...(includeDraft ? [c.sql('SELECT revision,draft,memos FROM portal_evaluation_work WHERE result_id=?',resultId)] : []),
  ]);
  const saved = scores.results[0] as {comment:string;updated:string} | undefined;
  const rows = ratings.results as {citationId:string;rank:number;score:number;cited:number|null}[];
  const evaluation = saved ? {...saved,resultVersionId:resultId,
    ratings:rows.map(item=>({...item,cited:item.cited==null?null:!!item.cited}))} : null;
  if (!includeDraft) return {evaluation};
  const input = work.results[0] as {revision:string;draft:string|null;memos:string} | undefined;
  // Do not surface abandoned edits saved by older clients after submission.
  return {resultVersionId:resultId,evaluation,revision:input?.revision ?? null,draft:!saved && input?.draft ? JSON.parse(input.draft) : null,
    memos:input ? JSON.parse(input.memos) : {}};
}

// Both request-wide submissions and older single-result clients publish the same records.
export function publishEvaluation(c:Ctx, resultId:string, owner:string, updated:string, comment:string,
  ratings:{citationId:string;score:number|null;cited:boolean|null}[]) {
  return [
    c.sql(`INSERT INTO portal_evaluations (result_id,owner,comment,updated) VALUES(?,?,?,?)`,
      resultId,owner,comment,updated),
    c.sql('DELETE FROM portal_delivery_drafts WHERE job_id=(SELECT job_id FROM portal_results WHERE id=?)',resultId),
    // Keep the batch size per model constant even for requests with many citations.
    c.sql(`INSERT INTO portal_ratings (citation_id,result_id,score,cited)
      SELECT json_extract(r.value,'$.citationId'),?,json_extract(r.value,'$.score'),json_extract(r.value,'$.cited')
      FROM json_each(?) r`,
      resultId,JSON.stringify(ratings.map(({citationId,score,cited})=>({citationId,score,cited})))),
    c.event(resultId),
  ];
}

async function evaluation(c:Ctx, row:JobRow, resultId:string) {
  const draft = c.query.get('draft')==='1';
  required(!c.query.has('draft') || draft,'임시 저장 여부를 확인해 주세요.');
  c.allow(row.owner===c.actor.id || c.demo || (!draft && c.manager && c.method==='GET'));
  if (c.query.has('version') && Number(c.query.get('version'))!==row.version)
    throw conflict('현재 조사 결과만 평가할 수 있습니다. 의뢰를 다시 열어 주세요.');
  if (c.method==='GET') return readEvaluation(c,resultId,draft);
  if (row.evaluated) throw conflict('제출한 평가는 수정할 수 없습니다.');
  if (c.body.resultVersionId!==resultId||row.result_id!==resultId) throw conflict('최신 납품본을 다시 열어 평가해 주세요.');
  const citations = await c.all<{citationId:string;rank:number}>(
    'SELECT id AS citationId,rank FROM portal_citations WHERE result_id=? ORDER BY rank',resultId);
  const input = c.body.ratings;
  required(Array.isArray(input) && input.length===citations.length,'각 문헌의 평가를 입력해 주세요.');
  const memos: Record<string,string> = {};
  const ratings = input.map((raw,i)=>{
    const item = object(raw);
    const {citationId,rank} = citations[i];
    required(item.citationId===citationId && item.rank===rank,'문헌별 평가 순서와 식별값을 확인해 주세요.');
    required(item.cited===null||typeof item.cited==='boolean','인용 여부를 확인해 주세요.');
    const memo = value(item.memo,2000,true);
    if (memo) memos[citationId] = memo;
    const score = draft && item.score===null ? null : integer(item.score,1,5);
    return {citationId,rank,score,cited:item.cited};
  });
  const comment = value(c.body.comment,6000,true);
  const selectedCitationId = c.body.selectedCitationId ?? null;
  required(selectedCitationId===null || citations.some(citation=>citation.citationId===selectedCitationId),
    '현재 납품본의 문헌을 선택해 주세요.');
  // Model saves may arrive out of order. Use the time of the interaction, not arrival.
  const viewedAt = c.body.viewedAt == null ? Date.now() : integer(c.body.viewedAt,1,Number.MAX_SAFE_INTEGER);
  const draftData = draft ? JSON.stringify({ratings,comment,selectedCitationId,viewedAt}) : null;
  const previous = c.body.revision;
  const legacy = previous===undefined && !draft;
  required(legacy || previous===null || typeof previous==='string','평가 저장 버전을 확인해 주세요.');
  // Drafts use an opaque revision. Keep the first save
  // time in it so even an acknowledgment retry returns the original timestamp.
  const updated = iso();
  const receipt = draft ? await c.autosaveRevision(resultId) + '.' : '';
  const revision = draft ? receipt + updated : id();
  // Older submitters have no revision or memos. Preserve private notes and never overwrite a draft.
  const condition = legacy ? 'NOT EXISTS (SELECT 1 FROM portal_evaluation_work WHERE result_id=? AND draft IS NOT NULL)'
    : '(SELECT revision FROM portal_evaluation_work WHERE result_id=?) IS ?';
  const statements = [
    c.sql(`INSERT INTO portal_evaluation_work (result_id,revision,draft,memos)
      SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM portal_jobs WHERE id=? AND result_id=? AND state='delivered')
      AND NOT EXISTS (SELECT 1 FROM portal_evaluations WHERE result_id=?) AND ${condition}
      ON CONFLICT(result_id) DO UPDATE SET revision=excluded.revision,draft=excluded.draft,
        memos=CASE WHEN ? THEN memos ELSE excluded.memos END`,
      resultId,revision,draftData,JSON.stringify(memos),
      row.id,resultId,resultId,resultId,...(legacy ? [] : [previous ?? null]),Number(legacy)),
    // The compare-and-set writes nothing on retry. Accept it only while this
    // delivery and the exact saved revision are still current in the same batch.
    draft ? c.sql(`SELECT w.revision FROM portal_jobs j JOIN portal_evaluation_work w ON w.result_id=j.result_id
      WHERE j.id=? AND j.result_id=? AND j.state='delivered'`,row.id,resultId) : c.guard(),
  ];
  if (!draft) statements.push(...publishEvaluation(c,resultId,row.owner,updated,comment,ratings));
  const stale = '다른 창에서 평가를 저장했거나 납품본이 변경되었습니다. 입력 내용을 복사한 뒤 결과를 다시 열어 주세요.';
  const batch = await c.commit(statements,stale);
  if (draft) {
    const stored = batch[1].results[0]?.revision;
    if (typeof stored!=='string' || !stored.startsWith(receipt)) throw conflict(stale);
    return {resultVersionId:resultId,updated:stored.slice(receipt.length),revision:stored,hasDraft:true};
  }
  return {resultVersionId:resultId,updated,revision,hasDraft:false};
}

export async function resultRoute(c:Ctx, resultId:string, part?:string) {
  // One model job has one logical result. Its immutable versions have independent IDs.
  if (c.method==='PUT' && !part) return deliver(c,resultId,true);
  const row = await getJob(c,resultId);
  c.allow(c.staff || row.owner===c.actor.id);
  if (!row.result_id) throw notFound();
  if (part==='evaluation' && ['GET','PUT'].includes(c.method)) {
    return evaluation(c,row,row.result_id);
  }
  const version = c.query.has('version') ? integer(Number(c.query.get('version')),1,row.version) : row.version;
  const saved = await c.first<Saved>('SELECT * FROM portal_results WHERE job_id=? AND version=?',row.id,version);
  if (!saved) throw notFound();
  const citations = await c.all<StoredCitation>('SELECT * FROM portal_citations WHERE result_id=? ORDER BY rank',saved.id);
  if (c.method!=='GET') throw notFound();
  if (part==='download') return exportReports(c,saved,citations);
  if (part) throw notFound();
  const canReadEvaluation = version===row.version && (row.owner===c.actor.id || c.demo);
  return {resultId,jobId:row.id,version,resultVersionId:saved.id,deliveredAt:saved.delivered,
    canEdit:version===row.version && c.staff && row.assignee===c.actor.id && !row.evaluated,
    canReadEvaluation,canEvaluate:canReadEvaluation && !row.evaluated,
    payload:{claimSetId:row.claim_id,model:row.model,modelVersion:saved.model_version,methodVersion:saved.method_version,
      searchedAt:saved.searched,overallReportMd:saved.overall_md,shortfallReason:saved.shortfall,
      citations:citations.map(item=>({...JSON.parse(item.citation),citationId:item.id,reportMd:item.report_md}))}};
}
