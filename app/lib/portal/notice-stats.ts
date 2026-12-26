import { integer, value } from './common';
import { decided, grantDispatch, historyJoins, missingBodyReason, retryable, retryBodyReason, started } from './notice-checks';
import { deliveryRevisionSql, type Ctx } from './store';

export type NoticeCounts = {
  delivered:number; checked:number; started:number; full:number; partial:number; none:number; unresolved:number;
  directGrant:number; noInventive:number; fullMatch:number; novelty:number; primaryMatch:number;
};
export type NoticeCases = {
  page:number; hasMore:boolean;
  items:{ applicationNumber:string; bureau:string; requested:string; dispatch:string; reason:string;
    requestId?:string|null; checked?:string; demo?:boolean }[];
};

// Grounds belong to a dispatch. A later manual evaluation in the other mode can
// supply the flag only when it analyzed that exact same notice of this request.
const firstGround=`coalesce(json_extract(a.assessment,'$.notices[0].inventiveStep'),CASE
  WHEN json_extract(a.assessment,'$.notices[0].event.kind')='notice'
    AND json_extract(l.assessment,'$.notices[0].event.kind')='notice'
    AND json_extract(l.assessment,'$.notices[0].kind')='cited'
    AND nullif(json_extract(a.assessment,'$.notices[0].event.sendNumber'),'')=json_extract(l.assessment,'$.notices[0].event.sendNumber')
    AND json_extract(a.assessment,'$.notices[0].event.date')=json_extract(l.assessment,'$.notices[0].event.date')
    AND json_extract(a.assessment,'$.example') IS json_extract(l.assessment,'$.example')
  THEN json_extract(l.assessment,'$.notices[0].inventiveStep') END)`;

// Match the number printed in the notice, regardless of finding order or the AI's ranking.
// Use the same numbered reference labels as notice-analysis, including e.g. 인용문헌 제1.
const firstCitationModels = `CASE WHEN ${firstGround}=1 THEN (
  SELECT json_group_array(DISTINCT json_extract(hit.value,'$.model'))
  FROM json_each(a.assessment,'$.notices[0].findings') f JOIN json_each(f.value,'$.matches') hit
  WHERE replace(replace(replace(replace(replace(json_extract(f.value,'$.label'),
    ' ',''),char(9),''),char(10),''),char(13),''),'제','')
    IN ('인용발명1','인용문헌1','인용고안1','인용자료1','인용발명문헌1')
) END`;

// Use the same representative post-request notice for all grades, grounds and citation counts.
function scoredRequests(singleModel:boolean) {
  return `, delivered_requests AS (
    SELECT DISTINCT request_id AS id,created FROM jobs WHERE result_id IS NOT NULL
  ), evidence AS MATERIALIZED (
    SELECT r.id, (a.request_id IS NOT NULL OR l.request_id IS NOT NULL) AS checked,
      ${started} AS started, ${decided} AS decided, ${retryable} AS retryable,
      CASE WHEN a.request_id IS NOT NULL THEN a.delivery_revision=${deliveryRevisionSql} END AS current_delivery,
      json_extract(a.assessment,'$.grade') AS combined_grade,
      json_extract(a.assessment,'$.grade')='review' AND json_extract(a.assessment,'$.reason')='${missingBodyReason}' AS missing_body,
      json_extract(a.assessment,'$.novelty') AS combined_novelty,
      json_extract(a.assessment,'$.models') AS model_grades,
      ${firstCitationModels} AS first_models,
      CASE
        WHEN ${grantDispatch} IS NOT NULL THEN 'grant'
        WHEN json_extract(a.assessment,'$.notices[0].kind')='defect' THEN 'noInventive'
        ELSE CASE ${firstGround} WHEN 0 THEN 'noInventive' WHEN 1 THEN 'matched' END
      END AS basis
    FROM delivered_requests r ${historyJoins}
  ), by_model AS (
    SELECT e.id,j.model,json_extract(m.value,'$.grade') AS grade,json_extract(m.value,'$.novelty') AS novelty,
      EXISTS(SELECT 1 FROM json_each(e.first_models) WHERE value=j.model) AS first_match
    FROM jobs j JOIN evidence e ON e.id=j.request_id
    LEFT JOIN json_each(e.model_grades) m ON json_extract(m.value,'$.model')=j.model
    WHERE j.result_id IS NOT NULL
  ), grades AS (
    SELECT * FROM by_model UNION ALL
    ${singleModel ? 'SELECT id,NULL,grade,novelty,first_match FROM by_model'
      : 'SELECT id,NULL,combined_grade,combined_novelty,json_array_length(first_models)>0 FROM evidence'}
  ), scored AS (
    SELECT g.id,g.model,e.checked,e.started,e.decided,e.retryable,e.current_delivery,e.basis,
      CASE WHEN e.current_delivery THEN
        CASE WHEN e.basis='grant' THEN 'full' WHEN e.missing_body THEN 'awaiting' ELSE g.grade END
      END AS grade,
      e.current_delivery AND g.novelty AS novelty,
      e.current_delivery AND (g.novelty OR g.first_match) AS primary_match
    FROM grades g JOIN evidence e ON e.id=g.id
  ) `;
}

const unresolved = "started AND coalesce(grade,'') NOT IN ('full','partial','none')";
export function noticeStatsSql(singleModel:boolean, grouped:boolean) {
  return scoredRequests(singleModel) + `, breakdown AS (
    SELECT s.*,NULL AS bureau,NULL AS division,NULL AS cpc4 FROM scored s
    ${grouped ? `UNION ALL SELECT s.*,g.bureau,g.division,g.cpc4 FROM scored s
      JOIN request_groups g ON g.request_id=s.id WHERE s.model IS NULL` : ''}
  ) SELECT model,bureau,division,cpc4,COUNT(*) AS delivered,SUM(checked) AS checked,SUM(started) AS started,
    COUNT(*) FILTER (WHERE checked AND NOT started AND NOT decided) AS waiting,
    COUNT(*) FILTER (WHERE started AND retryable) AS retryable,
    COUNT(*) FILTER (WHERE started AND retryable AND grade='awaiting') AS awaiting,
    COUNT(*) FILTER (WHERE started AND grade='full') AS full,
    COUNT(*) FILTER (WHERE started AND grade='full' AND basis='grant') AS directGrant,
    COUNT(*) FILTER (WHERE started AND grade='full' AND basis='noInventive') AS noInventive,
    COUNT(*) FILTER (WHERE started AND grade='full' AND basis='matched') AS fullMatch,
    COUNT(*) FILTER (WHERE started AND grade='partial') AS partial,
    COUNT(*) FILTER (WHERE started AND grade='none') AS none,
    COUNT(*) FILTER (WHERE started AND novelty=1) AS novelty,
    COUNT(*) FILTER (WHERE started AND primary_match) AS primaryMatch,
    COUNT(*) FILTER (WHERE ${unresolved}) AS unresolved
  FROM breakdown GROUP BY model,bureau,division,cpc4 ORDER BY model,bureau,division,cpc4`;
}

// Filtered totals use the selected model's matches, not the combined AI matches.
const verdictReason = `WHEN s.basis='grant' THEN '의뢰 후 의견제출통지 없이 등록결정이 발송되었습니다.'
    WHEN s.grade='full' AND s.basis='noInventive' THEN '첫 통지서에 진보성 거절이유가 없습니다.'
    ELSE coalesce((SELECT '통지서 인용문헌 '||json_extract(a.assessment,'$.total')||'건 중 이 모델의 제공 문헌과 '||
        json_extract(m.value,'$.matched')||'건이 일치합니다.'
      FROM json_each(a.assessment,'$.models') m WHERE json_extract(m.value,'$.model')=?),
      json_extract(a.assessment,'$.reason'))`;

// No provider calls. Older confirmed matches may lack the stored inventive-step flag.
export async function noticeCases(c:Ctx,base:string,args:string[],singleModel:boolean):Promise<NoticeCases> {
  c.allow(c.actor.via==='session' && (c.manager || c.demo));
  const model = value(c.query.get('noticeModel'),40,true) || null;
  const reason = c.query.get('reason');
  const missing = reason==='basis';
  const grade = reason==='full' || reason==='partial' || reason==='none' ? reason : '';
  const match = missing ? "started AND grade='full' AND basis IS NULL" : grade ? 'started AND grade=?' : unresolved;
  const page = integer(Number(c.query.get('page') || 1),1,1_000_000);
  const size = 30;
  const rows = await c.all<NoticeCases['items'][number]>(base + scoredRequests(singleModel) + `, selected AS (
    SELECT s.id,s.current_delivery,s.grade,s.basis FROM scored s JOIN portal_requests r ON r.id=s.id
    WHERE s.model IS ? AND (${match})
    ORDER BY r.created DESC,r.id LIMIT ? OFFSET ?
  ) SELECT r.number AS applicationNumber,r.bureau,date(r.created,'+9 hours') AS requested,
    ${missing ? "r.id AS requestId,a.checked," : ''}
    ${grade ? "CASE WHEN json_array_length(a.assessment,'$.notices[0].findings')>0 THEN r.id END AS requestId," : ''}
    (SELECT json_extract(h.value,'$.date')||' '||json_extract(h.value,'$.title')
     FROM json_each(${grade ? 'a.assessment' : 'CASE WHEN a.request_id IS NULL OR l.checked>a.checked THEN l.assessment ELSE a.assessment END'},'$.history') h
     WHERE json_extract(h.value,'$.date')>date(r.created,'+9 hours')
     ${grade ? "AND (s.basis='grant' OR json_extract(h.value,'$.sendNumber')=json_extract(a.assessment,'$.selected[0]'))" : ''}
     ORDER BY json_extract(h.value,'$.date') LIMIT 1) AS dispatch,
    CASE ${grade ? verdictReason : `
      WHEN s.grade='full' AND json_type(a.assessment,'$.notices[0].inventiveStep') IS NULL
        THEN '이전 평가에 진보성 여부가 저장되지 않았습니다. 활용 등급은 유지됩니다.'
      WHEN s.grade='full' THEN '첫 통지서에서 진보성 여부를 판별하지 못했습니다. 활용 등급은 유지됩니다.'
      WHEN a.request_id IS NULL THEN '마지막 결정만 평가했습니다. 의뢰 후 첫 통지 기준으로 평가해 주세요.'
      WHEN NOT s.current_delivery THEN '평가 후 납품본이 변경됐습니다. 최신 문헌으로 다시 평가해 주세요.'
      WHEN json_extract(a.assessment,'$.grade')='pending' THEN '새 발송 이력이 있습니다. 의뢰 후 첫 통지 기준으로 다시 평가해 주세요.'
      WHEN s.grade='awaiting' AND json_extract(a.assessment,'$.grade')='review' THEN '${retryBodyReason}'
      WHEN json_extract(a.assessment,'$.grade') IN ('review','awaiting') THEN json_extract(a.assessment,'$.reason')
      ELSE '해당 모델의 납품 문헌과 인용문헌을 대조해 주세요.'
      `}
    END AS reason
    FROM selected s JOIN portal_requests r ON r.id=s.id ${historyJoins} ORDER BY r.created DESC,r.id`,
    ...args,model,...(grade ? [grade] : []),size+1,(page-1)*size,
    ...(grade ? [model ?? c.query.get('model')] : []));
  const items=rows.slice(0,size).map(row=>row.bureau===c.demoBureau ? {...row,demo:true} : row);
  return {page,hasMore:rows.length>size,items};
}
