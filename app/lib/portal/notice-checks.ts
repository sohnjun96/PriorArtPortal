import { conflict, id, iso, PortalError, required, value } from './common';
import { deliveryRevisionSql, type Ctx } from './store';

// r is the request. Reuse these predicates for the counts, the work list and the final atomic claim.
export const manualJoin = `LEFT JOIN portal_manual_utilization mu ON mu.request_id=r.id AND mu.delivery_revision=${deliveryRevisionSql}`;
export const historyJoins = `LEFT JOIN portal_utilization a ON a.request_id=r.id AND a.mode='after'
  LEFT JOIN portal_utilization l ON l.request_id=r.id AND l.mode='latest' ${manualJoin}`;
// A saved check predating the PDF lookup can be displayed without rechecking KIPRIS.
export const missingBodyReason = '거절이유 본문이 없어 원문 확인이 필요합니다.';
export const retryBodyReason = '지난 조회에서 거절이유 본문을 받지 못했습니다. KIPRIS Plus에서 원문을 다시 조회해 주세요.';
export const lastChecked = "max(coalesce(a.checked,''),coalesce(l.checked,''))";
export const started = `EXISTS (SELECT 1 FROM json_each(CASE WHEN a.request_id IS NULL OR l.checked>a.checked
  THEN l.assessment ELSE a.assessment END,'$.history') h
  WHERE json_extract(h.value,'$.kind') IN ('notice','refusal','grant')
    AND json_extract(h.value,'$.date')>date(r.created,'+9 hours'))`;
// selectHistory stores the complete, sorted history. Older checks left the selected
// dispatch empty when a notice or refusal predated the request. Recover the first
// post-request grant from that snapshot, retaining the same-day ambiguity rule.
export const grantDispatch = `CASE WHEN a.mode='after'
  AND json_extract(a.assessment,'$.grade') IN ('review','full')
  AND json_array_length(a.assessment,'$.notices')=0
  AND json_extract(a.assessment,'$.requested')=date(r.created,'+9 hours')
  AND NOT EXISTS (SELECT 1 FROM json_each(a.assessment,'$.history') h
    WHERE json_extract(h.value,'$.date')=date(r.created,'+9 hours')
       OR (json_extract(h.value,'$.date')>date(r.created,'+9 hours') AND json_extract(h.value,'$.kind') IS NOT 'grant'))
  THEN (SELECT json_extract(h.value,'$.sendNumber') FROM json_each(a.assessment,'$.history') h
    WHERE json_extract(h.value,'$.date')>date(r.created,'+9 hours') AND json_extract(h.value,'$.kind')='grant'
    ORDER BY h.key LIMIT 1) END`;

// A delivery revision invalidates the displayed grade but never authorizes a second automatic lookup.
export const confirmedAssessment = `CASE WHEN json_extract(a.assessment,'$.grade') IN ('full','partial','none')
  THEN 1 ELSE ${grantDispatch} IS NOT NULL END`;
const latestDecided = `coalesce(json_extract(l.assessment,'$.grade'),'') IN ('full','partial','none')`;
export const decided = `(mu.request_id IS NOT NULL OR ${confirmedAssessment} OR ${latestDecided})`;
// Only an unresolved first notice can benefit from running the extractor again.
// Exclude same-day ambiguity and decisions without a notice.
export const retryable = `(mu.request_id IS NULL AND json_extract(a.assessment,'$.grade') IN ('review','awaiting')
  AND json_extract(a.assessment,'$.notices[0].event.kind')='notice'
  AND a.delivery_revision=${deliveryRevisionSql} AND NOT (${latestDecided}))`;
// Match the visible badge. A newer 'latest' lookup must not replace a saved 'after' decision.
const saved='coalesce(a.assessment,l.assessment)';
export const familyEligible=`(CASE WHEN mu.request_id IS NULL
  AND json_extract(${saved},'$.grade') IN ('partial','none')
  AND coalesce(a.delivery_revision,l.delivery_revision)=${deliveryRevisionSql}
  AND (json_extract(${saved},'$.family.version') IS NULL OR json_extract(${saved},'$.family.pending')=1)
  AND json_extract(${saved},'$.notices[0].kind')='cited'
  THEN EXISTS(SELECT 1 FROM json_each(${saved},'$.notices[0].findings') f WHERE json_extract(f.value,'$.kind')='patent')
    AND EXISTS(SELECT 1 FROM portal_jobs j JOIN portal_citations p ON p.result_id=j.result_id
      WHERE j.request_id=r.id AND json_extract(p.citation,'$.kind')='patent')
  ELSE 0 END)`;
function targetCondition(c:Ctx) {
  if (c.query.get('retry')==='family') return familyEligible;
  return c.query.get('retry')==='review' ? `${started} AND ${retryable}` : `NOT ${started} AND NOT ${decided}`;
}

export type NoticeTarget = {
  requestId:string; applicationNumber:string; bureau:string; demo:boolean; lastChecked:string; mode?:'after'|'latest';
};
export type NoticePage = { items:NoticeTarget[]; cursor:string };
export type NoticeOutcome = 'full' | 'partial' | 'none' | 'review' | 'awaiting' | 'waiting' | 'skipped';

export async function noticeTargets(c:Ctx, base:string, args:string[]):Promise<NoticePage> {
  c.allow(c.actor.via==='session' && (c.manager || c.demo));
  const family=c.query.get('retry')==='family';
  const cursor = value(c.query.get('cursor'),150,true);
  const limit = 100;
  // A keyset cursor stays valid as completed requests leave the result set.
  const rows = await c.all<Omit<NoticeTarget,'demo'>>(base + `, candidates AS (
    SELECT DISTINCT request_id AS id,created,bureau,number FROM jobs WHERE result_id IS NOT NULL AND request_id>?
  ) SELECT r.id AS requestId,r.number AS applicationNumber,r.bureau,
    ${family?'coalesce(a.mode,l.mode) AS mode,coalesce(a.checked,l.checked)':lastChecked} AS lastChecked
    FROM candidates r ${historyJoins}
    WHERE ${targetCondition(c)} ORDER BY r.id LIMIT ?`,...args,cursor,limit+1);
  const items = rows.slice(0,limit).map(row => {
    const demo = row.bureau===c.demoBureau;
    return {...row,demo,bureau:demo ? c.workspace : row.bureau};
  });
  return {items,cursor:rows.length>limit ? items[limit-1].requestId : ''};
}

// Both manual and batch evaluations use the same expiring claim. The batch must still match
// the saved history it saw in the list. Never rely on the browser to protect confirmed grades.
export async function claimCheck(c:Ctx, requestId:string, batch:boolean) {
  const token = id();
  const family=batch && c.query.get('retry')==='family';
  const args = [token,iso(300_000),requestId,c.bureau];
  if (batch) {
    c.allow(c.actor.via==='session' && (c.manager || c.demo));
    required(typeof c.body.lastChecked==='string','심사이력 확인 시각이 필요합니다.');
    args.push(value(c.body.lastChecked,40,true));
    if (family) args.push(c.query.get('mode')!);
  }
  const claim = await c.first<{token:string}>(`INSERT INTO portal_notice_checks(request_id,token,expires)
    SELECT r.id,?,? FROM portal_requests r ${batch ? historyJoins : ''}
    WHERE r.id=? AND r.bureau=? AND r.cancelled IS NULL
    ${batch ? `AND ${family?'coalesce(a.checked,l.checked)=? AND coalesce(a.mode,l.mode)=?':lastChecked+'=?'} AND ${targetCondition(c)}` : ''}
    ON CONFLICT(request_id) DO UPDATE SET token=excluded.token,expires=excluded.expires
    WHERE portal_notice_checks.expires<=? RETURNING token`,...args,iso());
  if (!claim && !batch) throw conflict('이 의뢰의 심사이력을 이미 조회 중입니다. 잠시 후 다시 시도해 주세요.');
  return claim?.token;
}

// Shared by all sessions and Workers. Space reservations by 20 ms, but also hold each of the
// 50 slots until a full second AFTER response headers. Delayed timers cannot free slots early.
const clockMs = "CAST(round((julianday('now')-2440587.5)*86400000) AS INTEGER)";
const pause = (ms:number) => new Promise(resolve=>setTimeout(resolve,ms));
export async function paceNoticeCall(db:D1Database, send:()=>Promise<Response>) {
  // The 60 s fail-safe outlasts the 15 s scheduling limit and the longest provider timeout (40 s).
  const reserve = db.prepare(`UPDATE portal_kipris_slots
    SET scheduled_ms=max(${clockMs},(SELECT max(scheduled_ms) FROM portal_kipris_slots)+20),
        available_ms=${clockMs}+60000
    WHERE id=(SELECT id FROM portal_kipris_slots WHERE available_ms<=${clockMs} ORDER BY available_ms LIMIT 1)
    RETURNING id, scheduled_ms AS scheduled, scheduled_ms-${clockMs} AS delay`);
  const busy = () => new PortalError(429,'키프리스플러스 조회가 몰려 있습니다. 잠시 후 다시 시도해 주세요.','KIPRIS_BUSY');
  const start = Date.now();
  for (let attempt=0; attempt<25; attempt++) {
    const slot = await reserve.first<{id:number; scheduled:number; delay:number}>();
    if (!slot) {
      await pause(Math.min(400,50*(attempt+1)));
      continue;
    }
    try {
      if (slot.delay>0) await pause(slot.delay);
      if (Date.now()-start>15_000) throw busy();
      return await send();
    } finally {
      await db.prepare(`UPDATE portal_kipris_slots SET available_ms=${clockMs}+1001
        WHERE id=? AND scheduled_ms=?`).bind(slot.id,slot.scheduled).run();
    }
  }
  throw busy();
}
