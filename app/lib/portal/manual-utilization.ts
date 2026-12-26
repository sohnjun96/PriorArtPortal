import { citationKey, type Citation } from './citations';
import { conflict, id, iso, required } from './common';
import { historyJoins, started } from './notice-checks';
import { deliveryRevisionSql, notFound, type Ctx } from './store';
import { manualReasons, type ManualDecision, type ManualReference, type ManualState } from './utilization';

// Only submitted ratings for every current delivery make the request eligible.
// Recheck this and the delivery version in the write transaction as well.
const completed = `r.cancelled IS NULL AND EXISTS(SELECT 1 FROM portal_jobs WHERE request_id=r.id)
  AND NOT EXISTS(SELECT 1 FROM portal_jobs j LEFT JOIN portal_evaluations e ON e.result_id=j.result_id
    WHERE j.request_id=r.id AND (j.state<>'delivered' OR e.result_id IS NULL))`;

async function catalog(c:Ctx, requestId:string) {
  const rows = await c.all<{model:string; citationId:string|null; rank:number; citation:string}>(`
    SELECT j.model,a.id AS citationId,a.rank,a.citation FROM portal_jobs j
    LEFT JOIN portal_citations a ON a.result_id=j.result_id
    WHERE j.request_id=? ORDER BY j.rowid,a.rank`,requestId);
  const models = new Set<string>();
  const documents = new Map<string,ManualReference>();
  for (const {model,citationId,rank,citation} of rows) {
    models.add(model);
    if (!citationId) continue;
    const item:Citation = JSON.parse(citation);
    // The same reference supplied by several models is a single choice.
    const key = item.kind + '/' + (citationKey(item) || citationId);
    const doc = documents.get(key) ?? {
      citationId, title:item.title || item.bibliography || '', documentNumber:item.documentNumber || '', sources:[],
    };
    doc.sources.push({model,rank});
    documents.set(key,doc);
  }
  return {models:[...models],documents:[...documents.values()]};
}

function decide(body:Ctx['body'], models:string[], documents:ManualReference[]):ManualDecision {
  const {grade,basis=null,citationIds=[]} = body;
  required(grade==='full' || grade==='partial' || grade==='none','활용여부를 선택해 주세요.');
  required(grade==='full' ? typeof basis==='string' && Object.hasOwn(manualReasons,basis) : basis===null,
    '전부활용 사유를 확인해 주세요.');
  required(Array.isArray(citationIds) && (grade==='partial' ? citationIds.length>0 : !citationIds.length)
    && citationIds.length<=documents.length && new Set(citationIds).size===citationIds.length,
    '일부활용은 통지서에 인용된 문헌을 한 건 이상 중복 없이 선택해 주세요.');
  const available = new Map(documents.map(doc=>[doc.citationId,doc]));
  const selected = citationIds.map(key=>{
    const doc = available.get(key);
    required(doc,'이 의뢰에 납품된 문헌만 선택할 수 있습니다.');
    return doc;
  });
  return {
    grade, basis:basis as ManualDecision['basis'], citationIds:selected.map(doc=>doc.citationId),
    primaryModels:[...new Set(selected[0]?.sources.map(s=>s.model) ?? [])],
    models:models.map(model=>{
      const ranks = selected.flatMap(doc=>doc.sources.filter(s=>s.model===model).map(s=>s.rank));
      return {model,grade:grade==='partial' && !ranks.length ? 'none' : grade,ranks};
    }),
  };
}

export async function manualUtilization(c:Ctx, requestId:string):Promise<ManualState> {
  c.allow(c.actor.via==='session' && c.manager);
  const row = await c.first<{
    deliveryRevision:number; revision:string|null; updated:string|null; decision:string|null; started:number; eligible:number;
  }>(`SELECT ${deliveryRevisionSql} AS deliveryRevision,mu.revision,mu.updated,mu.decision,
      ${started} AS started,${completed} AS eligible
    FROM portal_requests r ${historyJoins} WHERE r.id=? AND r.bureau=? AND r.cancelled IS NULL`,requestId,c.bureau);
  if (!row) throw notFound();
  if (!row.eligible) throw conflict('평가 완료된 의뢰만 직권 판정할 수 있습니다.');
  const {deliveryRevision,revision,updated} = row;
  const {models,documents} = await catalog(c,requestId);
  const base = {deliveryRevision,documents,started:!!row.started};
  if (c.method==='GET') return {...base,revision,updated,decision:row.decision ? JSON.parse(row.decision) : null};

  const changed = '다른 창에서 판정이나 납품본을 변경했습니다. 내용을 다시 불러와 주세요.';
  if (c.body.deliveryRevision!==deliveryRevision || c.body.revision!==revision) throw conflict(changed);
  const clear = c.method==='DELETE';
  if (clear && !revision) throw conflict(changed);
  const decision = clear ? null : decide(c.body,models,documents);
  const next = id(), time = iso();
  const guard = c.sql(`INSERT INTO portal_guard(ok) SELECT 0 WHERE NOT EXISTS(
    SELECT 1 FROM portal_requests r LEFT JOIN portal_manual_utilization mu ON mu.request_id=r.id
    WHERE r.id=? AND r.bureau=? AND ${completed} AND ${deliveryRevisionSql}=?
      AND (CASE WHEN mu.delivery_revision=? THEN mu.revision END) IS ?
      AND NOT EXISTS(SELECT 1 FROM portal_notice_checks t WHERE t.request_id=r.id AND t.expires>?)
  )`,requestId,c.bureau,deliveryRevision,deliveryRevision,revision,time);
  const write = decision ? c.sql(`INSERT INTO portal_manual_utilization
      (request_id,delivery_revision,revision,updated,actor,decision) VALUES(?,?,?,?,?,?)
    ON CONFLICT(request_id) DO UPDATE SET delivery_revision=excluded.delivery_revision,revision=excluded.revision,
      updated=excluded.updated,actor=excluded.actor,decision=excluded.decision`,
    requestId,deliveryRevision,next,time,c.actor.id,JSON.stringify(decision))
    : c.sql('DELETE FROM portal_manual_utilization WHERE request_id=? AND revision=?',requestId,revision);
  await c.commit([guard,write,c.guard(),c.event(requestId,decision
    ? ['manual',decision.grade,decision.basis ?? decision.citationIds.length].join('/') : 'manual/clear')],
    '심사이력을 조회 중이거나 다른 창에서 내용을 변경했습니다. 다시 불러와 주세요.');
  return {...base,decision,revision:decision ? next : null,updated:decision ? time : null};
}
