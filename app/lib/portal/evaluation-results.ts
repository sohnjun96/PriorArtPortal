import { conflict, id, required, value } from './common';
import { requestMemoLimit, type EvaluatedDocument, type EvaluationResults, type RequestMemo, type ReviewMemo } from './request-evaluation';
import { notFound, type Ctx } from './store';

type Row = Omit<EvaluatedDocument, 'citationId' | 'cited'> & {
  jobId:string; model:string; hasDraft:number; citationId:string|null; cited:number|null;
};

export async function evaluationResults(c:Ctx, requestId:string) {
  c.allow(c.actor.via==='session');
  const memoOnly = c.query.get('memo')==='1';
  // The owner can take private notes before submitting. The results table still requires every submission.
  const request = await c.first<{ready:number;delivered:number}>(`SELECT count(j.id)=count(e.result_id) AS ready,
    count(j.id)=count(j.result_id) AS delivered
    FROM portal_requests r JOIN portal_jobs j ON j.request_id=r.id
    LEFT JOIN portal_evaluations e ON e.result_id=j.result_id
    WHERE r.id=? AND r.bureau=? AND r.cancelled IS NULL AND (r.owner=? OR ?)
    GROUP BY r.id`, requestId,c.bureau,c.actor.id,Number(c.demo));
  if (!request) throw notFound();
  if (memoOnly && !request.delivered) throw conflict('모든 AI 모델의 검색 결과가 도착하면 전체 메모를 작성할 수 있습니다.');
  if (!memoOnly && !request.ready) throw conflict('모든 AI 모델의 평가를 완료하면 결과를 볼 수 있습니다.');

  if (c.method==='PUT') {
    const {revision:previous} = c.body;
    required(previous===null || typeof previous==='string','메모 저장 버전을 확인해 주세요.');
    required(typeof c.body.memo==='string','전체 메모를 확인해 주세요.');
    const memo = value(c.body.memo,requestMemoLimit,true);
    const revision = id();
    await c.commit([
      c.sql(`INSERT INTO portal_request_memos (request_id,owner,revision,memo)
        SELECT ?,?,?,? WHERE (SELECT revision FROM portal_request_memos WHERE request_id=? AND owner=?) IS ?
        ON CONFLICT(request_id,owner) DO UPDATE SET revision=excluded.revision,memo=excluded.memo`,
        requestId,c.actor.id,revision,memo,requestId,c.actor.id,previous),
      c.guard(),
    ],'다른 창에서 전체 메모를 변경했습니다. 작성한 내용을 복사한 뒤 의뢰를 다시 열어 주세요.');
    return {revision};
  }

  const readMemo = async () => await c.first<RequestMemo>(
    'SELECT revision,memo FROM portal_request_memos WHERE request_id=? AND owner=?',requestId,c.actor.id,
  ) ?? {memo:'',revision:null};
  if (memoOnly) {
    // On resume only the active model is loaded. Drafts always contain one rating per current citation.
    const [note, scored] = await Promise.all([
      readMemo(),
      c.all<{id:string}>(`SELECT j.id FROM portal_jobs j
        LEFT JOIN portal_evaluation_work w ON w.result_id=j.result_id
        WHERE j.request_id=? AND (
          (w.draft IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM json_each(w.draft,'$.ratings') t WHERE json_extract(t.value,'$.score') IS NULL
          )) OR NOT EXISTS (SELECT 1 FROM portal_citations a WHERE a.result_id=j.result_id)
        )`,requestId),
    ]);
    return {...note,scoredDrafts:scored.map(job=>job.id)} satisfies ReviewMemo;
  }

  // Fetch just the five result columns. A model with no documents still has a row.
  const [rows, note] = await Promise.all([
    c.all<Row>(`SELECT j.id AS jobId,j.model,w.draft IS NOT NULL AS hasDraft,a.id AS citationId,
      json_extract(a.citation,'$.kind') AS kind,
      coalesce(nullif(json_extract(a.citation,'$.title'),''),json_extract(a.citation,'$.bibliography'),'') AS title,
      coalesce(json_extract(a.citation,'$.documentNumber'),'') AS documentNumber,t.score,t.cited
      FROM portal_jobs j LEFT JOIN portal_evaluation_work w ON w.result_id=j.result_id
      LEFT JOIN portal_citations a ON a.result_id=j.result_id
      LEFT JOIN portal_ratings t ON t.citation_id=a.id AND t.result_id=j.result_id
      WHERE j.request_id=? ORDER BY j.rowid,a.rank`,requestId),
    readMemo(),
  ]);
  const models: EvaluationResults['models'] = [];
  let current: EvaluationResults['models'][number] | undefined;
  for (const {jobId,model,hasDraft,citationId,cited,...document} of rows) {
    if (current?.jobId!==jobId) {
      current = {jobId,model,hasDraft:!!hasDraft,documents:[]};
      models.push(current);
    }
    if (citationId) current.documents.push({...document,citationId,cited:cited===null ? null : !!cited});
  }
  return {models,...note} satisfies EvaluationResults;
}
