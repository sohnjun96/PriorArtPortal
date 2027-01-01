import { integer, required, value } from './common';
import { decided, familyEligible, grantDispatch, historyJoins, missingBodyReason, retryable, retryBodyReason, started } from './notice-checks';
import { deliveryRevisionSql, type Ctx } from './store';

export type NoticeCounts = {
  delivered:number; checked:number; started:number; full:number; partial:number; none:number; unresolved:number;
  directGrant:number; noInventive:number; fullMatch:number; novelty:number; primaryMatch:number;
};
export type NoticeCases = {
  page:number; hasMore:boolean;
  items:{ applicationNumber:string; title:string; bureau:string; division:string; requested:string; dispatch:string; reason:string;
    category:'directGrant'|'noInventive'|'fullMatch'|'basis'|'partial'|'none'|'unresolved';
    requestId?:string|null; checked?:string; demo?:boolean; manual?:number }[];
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

// An override never establishes novelty. In a partial decision, intersect the
// confirmed first-notice matches with the selected references, by model AND rank.
const selectedNoveltyModels = `CASE
  WHEN mu.request_id IS NOT NULL AND a.delivery_revision IS NOT mu.delivery_revision THEN '[]'
  WHEN json_extract(mu.decision,'$.grade')='partial' THEN (
    SELECT json_group_array(DISTINCT json_extract(hit.value,'$.model'))
    FROM json_each(a.assessment,'$.notices[0].findings') f JOIN json_each(f.value,'$.matches') hit
    JOIN json_each(mu.decision,'$.models') m ON json_extract(m.value,'$.model')=json_extract(hit.value,'$.model')
    JOIN json_each(m.value,'$.ranks') rank ON rank.value=json_extract(hit.value,'$.rank')
    WHERE json_extract(f.value,'$.novelty')=1
  ) END`;

// Use the same representative post-request notice for all grades, grounds and citation counts.
export function scoredRequests(singleModel:boolean) {
  return `, delivered_requests AS (
    SELECT DISTINCT request_id AS id,created FROM jobs WHERE result_id IS NOT NULL
  ), evidence AS MATERIALIZED (
    SELECT r.id, (a.request_id IS NOT NULL OR l.request_id IS NOT NULL) AS checked,
      ${started} AS started, ${decided} AS decided, ${retryable} AS retryable, ${familyEligible} AS family_target,
      CASE WHEN mu.request_id IS NOT NULL THEN 1
        WHEN a.request_id IS NOT NULL THEN a.delivery_revision=${deliveryRevisionSql} END AS current_delivery,
      coalesce(json_extract(mu.decision,'$.grade'),json_extract(a.assessment,'$.grade')) AS combined_grade,
      mu.request_id IS NULL AND json_extract(a.assessment,'$.grade')='review'
        AND json_extract(a.assessment,'$.reason')='${missingBodyReason}' AS missing_body,
      json_extract(a.assessment,'$.novelty') AS combined_novelty,
      json_extract(a.assessment,'$.models') AS model_grades,
      mu.decision AS manual, ${selectedNoveltyModels} AS selected_novelty,
      CASE WHEN json_extract(mu.decision,'$.grade')='partial' THEN json_extract(mu.decision,'$.primaryModels')
        WHEN mu.request_id IS NOT NULL AND a.delivery_revision IS NOT mu.delivery_revision THEN NULL
        ELSE ${firstCitationModels} END AS first_models,
      CASE
        WHEN mu.request_id IS NOT NULL THEN json_extract(mu.decision,'$.basis')
        WHEN ${grantDispatch} IS NOT NULL THEN 'directGrant'
        WHEN json_extract(a.assessment,'$.notices[0].kind')='defect' THEN 'noInventive'
        ELSE CASE ${firstGround} WHEN 0 THEN 'noInventive' WHEN 1 THEN 'fullMatch' END
      END AS basis
    FROM delivered_requests r ${historyJoins}
  ), delivered_models AS MATERIALIZED (
    SELECT request_id,model FROM jobs WHERE result_id IS NOT NULL
  ), by_model AS (
    SELECT e.id,j.model,coalesce(json_extract(mm.value,'$.grade'),json_extract(m.value,'$.grade')) AS grade,
      CASE WHEN e.selected_novelty IS NULL THEN json_extract(m.value,'$.novelty')
        ELSE EXISTS(SELECT 1 FROM json_each(e.selected_novelty) WHERE value=j.model) END AS novelty,
      EXISTS(SELECT 1 FROM json_each(e.first_models) WHERE value=j.model) AS first_match
    FROM delivered_models j JOIN evidence e ON e.id=j.request_id
    LEFT JOIN json_each(e.model_grades) m ON json_extract(m.value,'$.model')=j.model
    LEFT JOIN json_each(e.manual,'$.models') mm ON json_extract(mm.value,'$.model')=j.model
  ), grades AS (
    SELECT * FROM by_model UNION ALL
    ${singleModel ? 'SELECT id,NULL,grade,novelty,first_match FROM by_model'
      : 'SELECT id,NULL,combined_grade,coalesce(json_array_length(selected_novelty)>0,combined_novelty),json_array_length(first_models)>0 FROM evidence'}
  ), scored AS (
    SELECT g.id,g.model,e.checked,e.started,e.decided,e.retryable,e.family_target,e.current_delivery,e.basis,
      CASE WHEN e.current_delivery THEN
        CASE WHEN e.basis='directGrant' THEN 'full' WHEN e.missing_body THEN 'awaiting' ELSE g.grade END
      END AS grade,
      e.current_delivery AND g.novelty AND (e.manual IS NULL OR
        (g.grade<>'none' AND e.basis IS NOT 'directGrant')) AS novelty,
      CASE WHEN e.manual IS NULL THEN e.current_delivery AND (g.novelty OR g.first_match)
        WHEN e.combined_grade='partial' THEN g.first_match
        WHEN e.combined_grade='full' AND e.basis<>'directGrant' THEN g.novelty OR (e.basis='fullMatch' AND g.first_match)
        ELSE 0 END AS primary_match
    FROM grades g JOIN evidence e ON e.id=g.id
  ) `;
}

// Summary counts and the paginated case lists must use identical predicates.
const classified = "coalesce(grade,'') IN ('full','partial','none')";
const full = "started AND grade='full'";
const caseFilters = {
  started: 'started',
  classified: 'started AND ' + classified,
  used: "started AND grade IN ('full','partial')",
  full,
  directGrant: full + " AND basis='directGrant'",
  noInventive: full + " AND basis='noInventive'",
  fullMatch: full + " AND basis='fullMatch'",
  basis: full + ' AND basis IS NULL',
  partial: "started AND grade='partial'",
  none: "started AND grade='none'",
  novelty: 'started AND novelty=1',
  primaryMatch: 'started AND primary_match',
  unresolved: 'started AND NOT (' + classified + ')',
};
export type NoticeReason = keyof typeof caseFilters;

export const caseCounts = (['full','directGrant','noInventive','fullMatch','partial','none','novelty','primaryMatch','unresolved'] as const)
  .map(key => `COUNT(*) FILTER (WHERE ${caseFilters[key]}) AS ${key}`).join(',\n    ');

// Use the same request mean for the cross-tabulation and its individual case links.
export const scoreGroups = `, score_groups AS (
  SELECT j.request_id,
    CASE WHEN min(j.evaluated)=0 OR coalesce(sum(t.ratings),0)=0 THEN 'pending'
      WHEN sum(t.points)>=4*sum(t.ratings) THEN 'high'
      WHEN sum(t.points)>=3*sum(t.ratings) THEN 'middle' ELSE 'low' END AS band
  FROM jobs j LEFT JOIN portal_result_stats t ON j.evaluated AND t.result_id=j.result_id
  GROUP BY j.request_id
) `;

export function noticeStatsSql(singleModel:boolean, grouped:boolean) {
  return scoredRequests(singleModel) + `, breakdown AS (
    SELECT s.*,NULL AS bureau,NULL AS division,NULL AS cpc4 FROM scored s
    ${grouped ? `UNION ALL SELECT s.*,g.bureau,g.division,g.cpc4 FROM scored s
      JOIN request_groups g ON g.request_id=s.id WHERE s.model IS NULL` : ''}
  ) SELECT model,bureau,division,cpc4,COUNT(*) AS delivered,SUM(checked) AS checked,SUM(started) AS started,
    COUNT(*) FILTER (WHERE NOT started AND NOT decided) AS targets,
    COUNT(*) FILTER (WHERE family_target) AS familyTargets,
    COUNT(*) FILTER (WHERE checked AND NOT started AND NOT decided) AS waiting,
    COUNT(*) FILTER (WHERE started AND retryable) AS retryable,
    COUNT(*) FILTER (WHERE started AND retryable AND grade='awaiting') AS awaiting,
    ${caseCounts}
  FROM breakdown GROUP BY model,bureau,division,cpc4 ORDER BY model,bureau,division,cpc4`;
}

// Filtered totals use the selected model's matches, not the combined AI matches.
const verdictReason = `WHEN s.basis='directGrant' THEN '의뢰 후 의견제출통지 없이 등록결정이 발송되었습니다.'
    WHEN s.grade='full' AND s.basis='noInventive' THEN '첫 통지서에 진보성 거절이유가 없습니다.'
    ELSE coalesce((SELECT '통지서 인용문헌 '||json_extract(a.assessment,'$.total')||'건 중 이 모델의 제공 문헌과 '||
        json_extract(m.value,'$.matched')||'건이 일치합니다.'
      FROM json_each(a.assessment,'$.models') m WHERE json_extract(m.value,'$.model')=?),
      json_extract(a.assessment,'$.reason'))`;

// No provider calls. Older confirmed matches may lack the stored inventive-step flag.
export async function noticeCases(c:Ctx,base:string,args:string[],singleModel:boolean):Promise<NoticeCases> {
  c.allow(c.actor.via==='session' && (c.manager || c.demo));
  const model = value(c.query.get('noticeModel'),40,true) || null;
  const reason = c.query.get('reason') || 'unresolved';
  required(Object.hasOwn(caseFilters,reason),'활용 판정 구분을 확인해 주세요.');
  const missing = reason==='basis';
  const band = c.query.get('scoreBand');
  if (band) required(['high','middle','low','pending'].includes(band),'품질점수 구간을 확인해 주세요.');
  const match = caseFilters[reason as NoticeReason];
  const page = integer(Number(c.query.get('page') || 1),1,1_000_000);
  const size = 30;
  const rows = await c.all<NoticeCases['items'][number]>(base + scoredRequests(singleModel) + (band ? scoreGroups : '') + `, selected AS (
    SELECT s.id,s.current_delivery,s.grade,s.basis,${classified} AS classified
    FROM scored s JOIN portal_requests r ON r.id=s.id
    WHERE s.model IS ? AND (${match}) ${band ? 'AND s.id IN (SELECT request_id FROM score_groups WHERE band=?)' : ''}
    ORDER BY r.created DESC,r.id LIMIT ? OFFSET ?
  ) SELECT r.number AS applicationNumber,r.title,r.bureau,r.division,date(r.created,'+9 hours') AS requested,
    mu.request_id IS NOT NULL AS manual,
    CASE WHEN s.grade='full' THEN coalesce(s.basis,'basis') WHEN s.classified THEN s.grade ELSE 'unresolved' END AS category,
    ${missing ? "r.id AS requestId,a.checked," :
      `CASE WHEN mu.request_id IS NOT NULL AND s.grade='partial' THEN r.id
        WHEN s.classified AND json_array_length(a.assessment,'$.notices[0].findings')>0
          AND (mu.request_id IS NULL OR (s.grade='full' AND s.basis='fullMatch' AND a.delivery_revision=mu.delivery_revision))
          THEN r.id END AS requestId,`}
    (SELECT json_extract(h.value,'$.date')||' '||json_extract(h.value,'$.title')
     FROM json_each(CASE WHEN (mu.request_id IS NOT NULL OR NOT s.classified) AND (a.request_id IS NULL OR l.checked>a.checked)
       THEN l.assessment ELSE a.assessment END,'$.history') h
     WHERE json_extract(h.value,'$.date')>date(r.created,'+9 hours')
       AND (mu.request_id IS NOT NULL OR NOT s.classified OR s.basis='directGrant'
         OR json_extract(h.value,'$.sendNumber')=json_extract(a.assessment,'$.selected[0]'))
     ORDER BY json_extract(h.value,'$.date') LIMIT 1) AS dispatch,
    CASE
      WHEN mu.request_id IS NOT NULL THEN '직권 판정 · ' || CASE
        WHEN s.grade='none' THEN '미활용'
        WHEN s.grade='partial' THEN '일부활용 · 인용발명 '||json_array_length(mu.decision,'$.citationIds')||'건 선택'
        WHEN s.basis='directGrant' THEN '착수등록'
        WHEN s.basis='noInventive' THEN '진보성 인정(기재불비 통지 등)'
        ELSE '진보성 통지' END
      WHEN s.grade='full' AND s.basis IS NULL AND json_type(a.assessment,'$.notices[0].inventiveStep') IS NULL
        THEN '이전 평가에 진보성 여부가 저장되지 않았습니다. 활용 등급은 유지됩니다.'
      WHEN s.grade='full' AND s.basis IS NULL THEN '첫 통지서에서 진보성 여부를 판별하지 못했습니다. 활용 등급은 유지됩니다.'
      WHEN s.classified THEN CASE ${verdictReason} END
      WHEN a.request_id IS NULL THEN '마지막 결정만 평가했습니다. 의뢰 후 첫 통지 기준으로 평가해 주세요.'
      WHEN NOT s.current_delivery THEN '평가 후 납품본이 변경됐습니다. 최신 문헌으로 다시 평가해 주세요.'
      WHEN json_extract(a.assessment,'$.grade')='pending' THEN '새 발송 이력이 있습니다. 의뢰 후 첫 통지 기준으로 다시 평가해 주세요.'
      WHEN s.grade='awaiting' AND json_extract(a.assessment,'$.grade')='review' THEN '${retryBodyReason}'
      WHEN json_extract(a.assessment,'$.grade') IN ('review','awaiting') THEN json_extract(a.assessment,'$.reason')
      ELSE '해당 모델의 납품 문헌과 인용문헌을 대조해 주세요.'
    END AS reason
    FROM selected s JOIN portal_requests r ON r.id=s.id ${historyJoins} ORDER BY r.created DESC,r.id`,
    ...args,model,...(band ? [band] : []),size+1,(page-1)*size,model ?? c.query.get('model'));
  const items=rows.slice(0,size).map(row=>row.bureau===c.demoBureau ? {...row,demo:true} : row);
  return {page,hasMore:rows.length>size,items};
}
