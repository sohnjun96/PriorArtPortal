import type { Actor } from './auth';
import { PortalError, conflict, digest, id, iso, required, value } from './common';

export type Policy = { models: string[]; inactiveModels?: string[]; limit: number; maxCitations: number; version: number };
export type Body = Record<string, unknown>;
export type Ctx = ReturnType<typeof context>;

export function context(db: D1Database, actor: Actor, bureau: string, request: Request, path: string, body: Body) {
  const admin = actor.role === 'admin';
  // The reserved datasets are never valid login bureaus or automation-key scopes.
  const demo = path.startsWith('/admin/deliveries/');
  if (demo) {
    if (!admin || actor.via !== 'session') throw new PortalError(403, '관리자만 사용할 수 있습니다.', 'FORBIDDEN');
    bureau = bureau === '샘플' ? '샘플 납품 데모' : '납품 데모';
  }
  const staff = admin || actor.frontierBureaus.includes(bureau);
  const query = new URL(request.url).searchParams;
  const method = request.method;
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
  async function policy({ includeInactive = false } = {}): Promise<Policy> {
    const row = await first<{policy:string}>('SELECT policy FROM portal_policies WHERE bureau=?', bureau);
    if (!row) return { models:['chatgpt','claude'], limit:4, maxCitations:5, version:0 };
    const { models, inactiveModels, limit, maxCitations, version } = JSON.parse(row.policy) as Policy;
    // Only the admin catalog needs inactive names. Request snapshots keep the active policy.
    if (includeInactive && inactiveModels?.length) return { models, inactiveModels, limit, maxCitations, version };
    return { models, limit, maxCitations, version };
  }
  async function commit(statements: D1PreparedStatement[]) {
    try { await db.batch(statements); }
    catch (error) {
      if (error instanceof Error && /portal_stale|UNIQUE constraint failed|CHECK constraint failed/i.test(error.message)) throw conflict();
      throw error;
    }
  }
  async function once<T>(work: () => Promise<{statements:D1PreparedStatement[]; response:T}>) {
    const token = value(request.headers.get('Idempotency-Key'), 150);
    required(/^[a-zA-Z0-9._:-]+$/.test(token), 'Idempotency-Key를 확인해 주세요.');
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
  return { db, actor, bureau, admin, staff, demo, query, method, body, path, sql, first, all, guard, allow, event, policy, commit, once };
}

export type JobRow = {
  id:string; request_id:string; number:string; title:string; model:string; owner:string; bureau:string; division:string;
  cpc:string; version_label:string;
  claim_id:string; reference_date:string; targets:string; notes:string; created:string; policy:string;
  state:string; assignee:string|null; lease:string|null; failure:string|null;
  result_id:string|null; version:number; revision:number; evaluated:number;
};
export const jobSelect = `SELECT j.*,r.number,r.title,r.owner,r.bureau,r.division,r.claim_id,
  r.cpc,json_extract(r.claims,'$.versionLabel') AS version_label,
  r.reference_date,r.targets,r.notes,r.created,r.policy, e.result_id IS NOT NULL AS evaluated
  FROM portal_jobs j JOIN portal_requests r ON r.id=j.request_id
  LEFT JOIN portal_evaluations e ON e.result_id=j.result_id`;
export function jobView(row: JobRow, actor: Actor) {
  const { state } = row;
  const mine = row.assignee === actor.id && (state === 'in_progress' || state === 'delivered');
  return {
    jobId:row.id, requestId:row.request_id, applicationNumber:row.number,title:row.title,
    bureau:row.bureau,division:row.division,claimSetId:row.claim_id,model:row.model,
    cpc:JSON.parse(row.cpc) as string[],versionLabel:row.version_label,
    requestedAt:row.created, searchReferenceDate:row.reference_date, searchNotes:row.notes,
    targetClaimNumbers:JSON.parse(row.targets) as number[], maxCitations:(JSON.parse(row.policy) as Policy).maxCitations,
    state, mine, evaluated:!!row.evaluated, untouched:row.revision===0,
    leaseId:mine && state === 'in_progress' ? row.lease : undefined,
    assignmentRevision:actor.role === 'admin' && state === 'in_progress' ? row.revision : undefined,
    resultId:row.result_id ? row.id : undefined,
    version:row.version || undefined, failureReason:row.failure || undefined,
  };
}
export const notFound = () => new PortalError(404, '대상을 찾을 수 없습니다.', 'NOT_FOUND');
export async function getJob(c:Ctx, jobId:string) {
  const row = await c.first<JobRow>(jobSelect + ' WHERE r.bureau=? AND j.id=?', c.bureau, jobId);
  if (!row) throw notFound();
  return row;
}
export function pageSize(c:Ctx) {
  const limit = Number(c.query.get('limit') ?? 30);
  required(Number.isInteger(limit) && limit >= 1 && limit <= 80,'목록 크기는 1~80으로 지정해 주세요.');
  return limit;
}
