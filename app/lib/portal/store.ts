import { managedBureaus } from '@/app/lib/bureaus';
import type { Actor } from './auth';
import { PortalError, conflict, digest, id, integer, iso, required, value } from './common';
import { activePrompt, koreaDate, type ModelPrompt } from './prompts';
import type { IntakePolicy } from './quota';

export type Policy = IntakePolicy & {
  models: string[]; inactiveModels?: string[]; prompts?: ModelPrompt[]; maxCitations: number; version: number;
};
export type Body = Record<string, unknown>;
export type Ctx = ReturnType<typeof context>;

export function defaultPolicy(): Policy {
  return { models:['chatgpt','claude'], limit:4, bureauLimit:null, requestsPaused:false, maxCitations:5, version:0 };
}

export function context(db: D1Database, actor: Actor, bureau: string, request: Request, path: string, body: Body) {
  const admin = actor.role === 'admin';
  const manager = actor.via === 'session' && managedBureaus(actor).includes(bureau);
  // The new-request button always uses the real workspace, even when browsing demo deliveries.
  const workspace = bureau;
  // The reserved datasets are never valid login bureaus or automation-key scopes.
  const demo = path.startsWith('/admin/deliveries/');
  const demoBureau = bureau === '샘플' ? '샘플 납품 데모' : '납품 데모';
  const query = new URL(request.url).searchParams;
  const method = request.method;
  const includeDemo = query.get('includeDemo') === '1';
  if (demo || includeDemo) {
    if (!admin || actor.via !== 'session') throw new PortalError(403, '관리자만 사용할 수 있습니다.', 'FORBIDDEN');
    if (includeDemo) allow(method === 'GET' && ['/requests','/stats/monthly','/admin/cases','/admin/literature'].includes(path));
    if (demo) bureau = demoBureau;
  }
  const staff = admin || actor.frontierBureaus.includes(bureau);
  const operation = method + ' ' + path;
  const sql = (source: string, ...params: (string | number | null)[]) => db.prepare(source).bind(...params);
  const first = <T>(source: string, ...params: (string | number | null)[]) => sql(source, ...params).first<T>();
  const all = async <T>(source: string, ...params: (string | number | null)[]) => (await sql(source,...params).all<T>()).results;
  const guard = () => db.prepare('INSERT INTO portal_guard(ok) SELECT 0 WHERE changes() <> 1');
  function allow(test: unknown) {
    if (!test) throw new PortalError(403, '이 작업을 수행할 권한이 없습니다.', 'FORBIDDEN');
  }
  const event = (resource: string, detail = '') => sql('INSERT INTO portal_events VALUES(?,?,?,?,?,?,?)',
    id(), actor.id, bureau, operation, resource, iso(), detail);
  async function policy({ includeInactive = false, at = Date.now() } = {}): Promise<Policy> {
    const row = await first<{policy:string; version:number}>('SELECT policy,version FROM portal_policies WHERE bureau=?', workspace);
    if (!row) return defaultPolicy();
    const catalog: Policy = { ...defaultPolicy(), ...JSON.parse(row.policy), version:row.version };
    if (includeInactive) return catalog;
    const { models, limit, bureauLimit, requestsPaused, maxCitations, version, prompts = [] } = catalog;
    const date = koreaDate(at);
    const selected = models.flatMap(model => {
      const prompt = activePrompt(prompts, model, date);
      // Keep the resolved prompt in the job, without the catalog's selection flag.
      if (!prompt) return [];
      const snapshot = { ...prompt };
      delete snapshot.selected;
      return [snapshot];
    });
    return { models, limit, bureauLimit, requestsPaused, maxCitations, version, ...(selected.length && { prompts: selected }) };
  }
  async function commit(statements: D1PreparedStatement[], conflictMessage?: string) {
    try { return await db.batch<Record<string, unknown>>(statements); }
    catch (error) {
      if (error instanceof Error && /portal_stale|UNIQUE constraint failed|CHECK constraint failed/i.test(error.message)) throw conflict(conflictMessage);
      throw error;
    }
  }
  function idempotencyKey() {
    const token = value(request.headers.get('Idempotency-Key'), 150);
    required(/^[a-zA-Z0-9._:-]+$/.test(token), 'Idempotency-Key를 확인해 주세요.');
    return token;
  }
  // The current revision doubles as the receipt for a single autosave. Hash the
  // input, including its base revision, before adding server-generated timestamps.
  async function autosaveRevision(scope: string) {
    if (!request.headers.has('Idempotency-Key')) return id();
    return digest(JSON.stringify([actor.id, bureau, operation, scope, idempotencyKey(), body]));
  }
  async function once<T>(work: () => Promise<{statements:D1PreparedStatement[]; response:T}>) {
    const token = idempotencyKey();
    const fingerprint = await digest(JSON.stringify(body));
    const keys = [actor.id, bureau, operation, token];
    const read = async ():Promise<T|null> => {
      const old = await first<{fingerprint:string; response:string}>(
        'SELECT fingerprint,response FROM portal_replays WHERE actor=? AND bureau=? AND operation=? AND token=?', ...keys);
      if (!old) return null;
      if (old.fingerprint !== fingerprint) throw conflict('같은 재전송 키에 다른 내용이 들어 있습니다.');
      return JSON.parse(old.response);
    };
    const cached = await read();
    if (cached) return cached;
    try {
      const {statements,response} = await work();
      await commit([...statements, sql('INSERT INTO portal_replays VALUES(?,?,?,?,?,?,?)',
        ...keys, fingerprint, JSON.stringify(response), iso())]);
      return response;
    } catch (error) {
      const saved = await read();
      if (saved) return saved;
      throw error;
    }
  }
  return { db, actor, bureau, workspace, admin, staff, manager, demo, includeDemo, demoBureau, query, method, body, path, sql, first, all, guard, allow, event, policy, commit, autosaveRevision, once };
}

export type JobRow = {
  id:string; request_id:string; number:string; title:string; model:string; owner:string; bureau:string; division:string;
  cpc:string; version_label:string;
  claim_id:string; reference_date:string; notes:string; created:string; max_citations:number; prompt_json:string|null;
  state:string; assignee:string|null; lease:string|null; failure:string|null; pc_key:string|null;
  result_id:string|null; version:number; revision:number; evaluated:number; draft_at?:number|null; has_delivery_draft?:number;
};
// Every delivery or revision increments one job's version, including zero-document results.
// This must cover every job of r, even when the report filters on one model.
export const deliveryRevisionSql = '(SELECT coalesce(sum(version),0) FROM portal_jobs WHERE request_id=r.id)';

// A result carries its recorded versions. Until delivery, use only the request's frozen policy for this job.
export const versionSql = {
  model: `coalesce(s.model_version,(SELECT json_extract(p.value,'$.modelVersion') FROM json_each(r.policy,'$.prompts') p
    WHERE json_extract(p.value,'$.model')=j.model LIMIT 1),'')`,
  prompt: `coalesce(s.method_version,(SELECT json_extract(p.value,'$.version') FROM json_each(r.policy,'$.prompts') p
    WHERE json_extract(p.value,'$.model')=j.model LIMIT 1),'')`,
};
// One request can contain eight full prompts. Fetch only the matching one for each job.
export function jobSelect({ metadataOnly = false, includeReview = false, includeDeliveryDraft = false } = {}) {
  const prompt = metadataOnly ? "json_remove(p.value,'$.content')" : 'p.value';
  // Only the personal request list needs the draft order. Older drafts have no timestamp.
  const review = includeReview ? `, (SELECT coalesce(json_extract(w.draft,'$.viewedAt'),0)
    FROM portal_evaluation_work w WHERE w.result_id=j.result_id AND w.draft IS NOT NULL) AS draft_at` : '';
  const delivery = includeDeliveryDraft ? `, EXISTS (SELECT 1 FROM portal_delivery_drafts d
    WHERE d.job_id=j.id AND d.author=j.assignee AND d.draft IS NOT NULL) AS has_delivery_draft` : '';
  return `SELECT j.*,pc.key_id AS pc_key,r.number,r.title,r.owner,r.bureau,r.division,r.claim_id,
    r.cpc,json_extract(r.claims,'$.versionLabel') AS version_label,
    r.reference_date,r.notes,r.created,json_extract(r.policy,'$.maxCitations') AS max_citations,
    (SELECT ${prompt} FROM json_each(r.policy,'$.prompts') p
      WHERE json_extract(p.value,'$.model')=j.model LIMIT 1) AS prompt_json,
    e.result_id IS NOT NULL AS evaluated${review}${delivery}
    FROM portal_jobs j JOIN portal_requests r ON r.id=j.request_id
    LEFT JOIN portal_pc_assignments pc ON pc.id=j.lease
    LEFT JOIN portal_evaluations e ON e.result_id=j.result_id`;
}
export function jobPrompt(row: JobRow): ModelPrompt | undefined {
  return row.prompt_json ? JSON.parse(row.prompt_json) : undefined;
}
export function jobView(row: JobRow, actor: Actor) {
  const { state } = row;
  const mine = row.assignee === actor.id && (state === 'in_progress' || state === 'delivered') &&
    (actor.via !== 'key' || !row.pc_key || row.pc_key === actor.keyId);
  return {
    jobId:row.id, requestId:row.request_id, applicationNumber:row.number,title:row.title,
    bureau:row.bureau,division:row.division,claimSetId:row.claim_id,model:row.model,
    cpc:JSON.parse(row.cpc) as string[],versionLabel:row.version_label,
    requestedAt:row.created, searchReferenceDate:row.reference_date, searchNotes:row.notes,
    maxCitations:row.max_citations,
    prompt:actor.via === 'session' && (actor.role === 'admin' || actor.frontierBureaus.includes(row.bureau)) ? jobPrompt(row) : undefined,
    state, mine, evaluated:!!row.evaluated, untouched:row.revision===0,
    ...(!row.evaluated && row.draft_at != null && { draftAt:row.draft_at }),
    ...(mine && row.has_delivery_draft && !row.evaluated && { hasDeliveryDraft:true }),
    leaseId:mine && state === 'in_progress' ? row.lease : undefined,
    assignmentRevision:actor.role === 'admin' && state === 'in_progress' ? row.revision : undefined,
    resultId:row.result_id ? row.id : undefined,
    version:row.version || undefined, failureReason:row.failure || undefined,
  };
}
export const notFound = () => new PortalError(404, '대상을 찾을 수 없습니다.', 'NOT_FOUND');
export async function getJob(c:Ctx, jobId:string) {
  const row = await c.first<JobRow>(jobSelect() + ' WHERE r.bureau=? AND j.id=?', c.bureau, jobId);
  if (!row) throw notFound();
  return row;
}
export function listPagination(c:Ctx) {
  const limit = Number(c.query.get('limit') ?? 30);
  required(Number.isInteger(limit) && limit >= 1 && limit <= 80,'목록 크기는 1~80으로 지정해 주세요.');
  const cursor = c.query.get('cursor') || '';
  const numbered = c.query.has('page');
  required(!numbered || !cursor, '페이지 번호와 커서는 함께 사용할 수 없습니다.');
  const page = numbered ? integer(Number(c.query.get('page')), 1, 1_000_000) : 1;
  return {size:limit,cursor,numbered,offset:(page-1)*limit};
}
