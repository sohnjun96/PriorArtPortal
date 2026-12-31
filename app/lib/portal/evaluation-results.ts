import { conflict, id, iso, object, required, value } from './common';
import { isRated, ratingJoins, requestMemoLimit, type EvaluatedDocument, type EvaluationPreview, type EvaluationProgress, type EvaluationResults,
  type RequestMemo, type ReviewMemo } from './request-evaluation';
import { publishEvaluation } from './results';
import { notFound, type Ctx } from './store';

type Row = Omit<EvaluatedDocument, 'citationId' | 'cited'> & {
  jobId:string; model:string; hasDraft:number; citationId:string|null; cited:number|null;
  resultVersionId:string; revision:string|null; submitted:number; comment:string;
};

// Drafts are validated against the immutable delivery when saved. Never fall back to
// a previously submitted citation decision when a draft explicitly leaves it open.
async function readModels(c:Ctx, requestId:string, preview:boolean) {
  const rows = await c.all<Row>(`SELECT j.id AS jobId,j.model,j.result_id AS resultVersionId,
    e.result_id IS NOT NULL AS submitted,w.revision,w.draft IS NOT NULL AS hasDraft,
    coalesce(json_extract(w.draft,'$.comment'),'') AS comment,a.id AS citationId,
    json_extract(a.citation,'$.kind') AS kind,
    coalesce(nullif(json_extract(a.citation,'$.title'),''),json_extract(a.citation,'$.bibliography'),'') AS title,
    coalesce(json_extract(a.citation,'$.documentNumber'),'') AS documentNumber,
    CASE WHEN ? AND w.draft IS NOT NULL THEN json_extract(d.value,'$.score') ELSE t.score END AS score,
    CASE WHEN ? AND w.draft IS NOT NULL THEN json_extract(d.value,'$.cited') ELSE t.cited END AS cited
    FROM portal_jobs j LEFT JOIN portal_evaluations e ON e.result_id=j.result_id
    LEFT JOIN portal_evaluation_work w ON w.result_id=j.result_id
    LEFT JOIN portal_citations a ON a.result_id=j.result_id
    LEFT JOIN portal_ratings t ON t.citation_id=a.id AND t.result_id=j.result_id
    LEFT JOIN json_each(w.draft,'$.ratings') d ON d.key=a.rank-1 AND json_extract(d.value,'$.citationId')=a.id
    WHERE j.request_id=? ORDER BY j.rowid,a.rank`,Number(preview),Number(preview),requestId);
  const models: EvaluationPreview['models'] = [];
  const comments = new Map<string,string>();
  let current: EvaluationPreview['models'][number] | undefined;
  for (const {jobId,model,resultVersionId,revision,submitted,hasDraft,comment,citationId,cited,...document} of rows) {
    if (current?.jobId!==jobId) {
      current = {jobId,model,resultVersionId,revision,submitted:!!submitted,hasDraft:!!hasDraft,documents:[]};
      models.push(current);
      comments.set(jobId,comment);
    }
    if (!citationId) continue; // Deliveries with zero citations still need to be finalized.
    current.documents.push({...document,citationId,cited:cited===null ? null : !!cited});
  }
  return {models,comments};
}

// On resume, check unopened models without loading their titles, comments or feedback.
// Each draft has one rating per document. Published scores cannot be null, but older citations can be undecided.
function completedJobs(c:Ctx, requestId:string) {
  return c.all<{id:string;scoredDraft:number}>(`SELECT j.id, (w.draft IS NOT NULL OR count(a.id)=0) AS scoredDraft
    FROM portal_jobs j LEFT JOIN portal_evaluation_work w ON w.result_id=j.result_id
    ${ratingJoins}
    WHERE j.request_id=? GROUP BY j.id
    HAVING CASE WHEN w.draft IS NULL THEN count(t.cited)=count(a.id)
      ELSE NOT EXISTS (SELECT 1 FROM json_each(w.draft,'$.ratings') r
        WHERE json_extract(r.value,'$.score') IS NULL OR json_extract(r.value,'$.cited') IS NULL)
    END ORDER BY j.rowid`,requestId);
}

function requireComplete(models:EvaluationPreview['models']) {
  if (models.some(model => !model.documents.every(isRated)))
    throw conflict('모든 문헌의 품질 점수와 인용 여부를 선택해 주세요.');
}

function submitRequest(c:Ctx, requestId:string, owner:string) {
  return c.once(async () => {
    const versions = c.body.versions;
    const {models,comments} = await readModels(c,requestId,true);
    requireComplete(models);
    required(Array.isArray(versions) && versions.length===models.length,'모든 모델의 평가 결과를 확인해 주세요.');
    const updated = iso();
    const statements = models.flatMap(({jobId,resultVersionId,revision,submitted,hasDraft,documents},index) => {
      const expected = object(versions[index]);
      if (expected.resultVersionId!==resultVersionId || expected.revision!==revision)
        throw conflict('다른 창에서 평가를 저장했거나 납품본이 변경되었습니다. 결과를 다시 열어 주세요.');
      // Recheck the preview inside the same D1 batch as every write, including unchanged models.
      const guard = c.sql(`INSERT INTO portal_guard(ok) SELECT 0 WHERE NOT EXISTS (
        SELECT 1 FROM portal_jobs j LEFT JOIN portal_evaluation_work w ON w.result_id=j.result_id
        WHERE j.id=? AND j.result_id=? AND j.state='delivered' AND w.revision IS ?
      )`,jobId,resultVersionId,revision);
      if (submitted && !hasDraft) return [guard];
      return [guard,
        c.sql(`INSERT INTO portal_evaluation_work (result_id,revision,draft,memos) VALUES(?,?,NULL,'{}')
          ON CONFLICT(result_id) DO UPDATE SET revision=excluded.revision,draft=NULL`,resultVersionId,id()),
        ...publishEvaluation(c,resultVersionId,owner,updated,comments.get(jobId) ?? '',documents),
      ];
    });
    return {statements,response:{updated}};
  });
}

export async function evaluationResults(c:Ctx, requestId:string) {
  c.allow(c.actor.via==='session');
  const memoOnly = c.query.get('memo')==='1';
  const preview = c.method==='GET' && c.query.get('preview')==='1';
  const request = await c.first<{owner:string;ready:number;delivered:number}>(`SELECT r.owner,count(j.id)=count(e.result_id) AS ready,
    count(j.id)=count(j.result_id) AS delivered
    FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id
    LEFT JOIN portal_evaluations e ON e.result_id=j.result_id
    WHERE r.id=? AND r.bureau=? AND r.cancelled IS NULL AND (r.owner=? OR ?)
    GROUP BY r.id`, requestId,c.bureau,c.actor.id,Number(c.demo));
  if (!request) throw notFound();
  if (!request.delivered) throw conflict('모든 AI 모델의 검색 결과가 도착하면 평가를 완료할 수 있습니다.');
  if (c.method==='POST') return submitRequest(c,requestId,request.owner);
  if (c.method==='GET' && c.query.get('progress')==='1') {
    const jobs = await completedJobs(c,requestId);
    return {completedJobIds:jobs.map(job=>job.id)} satisfies EvaluationProgress;
  }
  if (!memoOnly && !preview && !request.ready) throw conflict('모든 AI 모델의 평가를 완료하면 결과를 볼 수 있습니다.');

  if (c.method==='PUT') {
    const {revision:previous} = c.body;
    required(previous===null || typeof previous==='string','전체 피드백 저장 버전을 확인해 주세요.');
    required(typeof c.body.memo==='string','전체 피드백을 확인해 주세요.');
    const memo = value(c.body.memo,requestMemoLimit,true);
    const revision = await c.autosaveRevision(requestId);
    await c.commit([
      c.sql(`INSERT INTO portal_request_memos (request_id,owner,revision,memo)
        SELECT ?,?,?,? WHERE (SELECT revision FROM portal_request_memos WHERE request_id=? AND owner=?) IS ?
        ON CONFLICT(request_id,owner) DO UPDATE SET revision=excluded.revision,memo=excluded.memo`,
        requestId,c.actor.id,revision,memo,requestId,c.actor.id,previous),
      c.sql(`INSERT INTO portal_guard(ok) SELECT 0 WHERE NOT EXISTS (
        SELECT 1 FROM portal_request_memos WHERE request_id=? AND owner=? AND revision=?)`,
        requestId,c.actor.id,revision),
    ],'다른 창에서 전체 피드백을 변경했습니다. 작성한 내용을 복사한 뒤 의뢰를 다시 열어 주세요.');
    return {revision};
  }

  const readMemo = async () => await c.first<RequestMemo>(
    'SELECT revision,memo FROM portal_request_memos WHERE request_id=? AND owner=?',requestId,c.actor.id,
  ) ?? {memo:'',revision:null};
  if (memoOnly) {
    const [note,jobs] = await Promise.all([readMemo(),completedJobs(c,requestId)]);
    return {...note,scoredDrafts:jobs.filter(job=>job.scoredDraft).map(job=>job.id)} satisfies ReviewMemo;
  }
  const [{models},note] = await Promise.all([readModels(c,requestId,preview),readMemo()]);
  if (preview) {
    // Older submissions with undecided citations remain readable until the examiner edits them.
    if (models.some(model => !model.submitted || model.hasDraft)) requireComplete(models);
    return {models,...note} satisfies EvaluationPreview;
  }
  return {...note,models:models.map(({jobId,model,hasDraft,documents})=>({jobId,model,hasDraft,documents}))} satisfies EvaluationResults;
}
