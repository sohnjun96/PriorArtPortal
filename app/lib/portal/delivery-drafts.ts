import { bibliographyFields, citationKey, normalizeCitation, type Citation } from './citations';
import { conflict, digest, integer, iso, object, PortalError, required } from './common';
import { getJob, type Ctx } from './store';

export type CitationDraft = { item: Citation; claims: string };
export type DeliveryDraft = {
  citations: Citation[]; overall: string; source: string;
  drafts: [string, CitationDraft][];
  rank: number; importing: boolean; editing?: 'new' | 'existing';
};
export type DeliveryWork = {
  leaseId: string | null; version: number; revision: string | null;
  updated: string | null; draft: DeliveryDraft | null;
};

// Preserve whitespace and partially typed values. Only entries already added to the
// list must be valid citations. Final delivery still checks the complete payload.
function text(input: unknown, limit: number) {
  required(typeof input === 'string' && input.length <= limit, '초안의 입력 형식이나 길이를 확인해 주세요.');
  return input;
}

function readDraft(raw: unknown, max: number): DeliveryDraft {
  const data = object(raw);
  required(Array.isArray(data.citations) && data.citations.length <= max, '초안의 문헌 수를 확인해 주세요.');
  const keys = new Set(['']);
  const citations = data.citations.map((raw, index) => {
    const item = object(raw);
    required(item.rank === index + 1, '초안의 문헌 순서를 확인해 주세요.');
    let citation;
    try { citation = normalizeCitation(item, index + 1); }
    catch (error) { throw new PortalError(400, error instanceof Error ? error.message : '문헌 정보를 확인해 주세요.'); }
    const key = citationKey(citation);
    required(!keys.has(key), '초안에 같은 문헌이 있습니다.');
    keys.add(key);
    citation.reportMd = text(item.reportMd ?? '', 30000);
    return citation;
  });
  required(Array.isArray(data.drafts) && data.drafts.length <= keys.size, '작성 중인 문헌을 확인해 주세요.');
  const drafts = data.drafts.map((entry): [string, CitationDraft] => {
    required(Array.isArray(entry) && entry.length === 2 && keys.delete(entry[0]), '작성 중인 문헌을 확인해 주세요.');
    const draft = object(entry[1]);
    const fields = object(draft.item);
    required(fields.kind === 'patent' || fields.kind === 'npl', '문헌 종류를 확인해 주세요.');
    // Reports belong to the list entry, even when its bibliography is being edited.
    const item: Citation = { kind: fields.kind, rank: integer(fields.rank, 1, max + 1), title: text(fields.title, 600) };
    for (const key of ['documentNumber', 'bibliography', 'url', ...bibliographyFields.map(f => f.key)] as const) {
      if (fields[key] != null) item[key] = text(fields[key], 3000);
    }
    return [entry[0], { item, claims: text(draft.claims, 600_000) }];
  });
  const rank = integer(data.rank, 0, citations.length);
  required(typeof data.importing === 'boolean' && (data.editing === undefined || data.editing === 'new' ||
    (data.editing === 'existing' && rank > 0)), '초안의 편집 위치를 확인해 주세요.');
  return { citations, drafts, rank, importing: data.importing, editing: data.editing,
    overall: text(data.overall, 120000), source: text(data.source, 600_000) };
}

export async function deliveryDraft(c: Ctx, jobId: string) {
  c.allow(c.manager);
  const row = await getJob(c, jobId);
  c.allow(row.assignee === c.actor.id);
  if (!(row.state === 'in_progress' && row.lease) && !(row.state === 'delivered' && !row.evaluated))
    throw conflict('현재 작성할 수 없는 작업입니다. AI 검색에서 상태를 확인해 주세요.');
  if (c.method === 'GET') {
    const work = await c.first<{ revision: string; updated: string; draft: string | null }>(
      'SELECT revision,updated,draft FROM portal_delivery_drafts WHERE job_id=? AND author=?', jobId, c.actor.id);
    return { leaseId: row.lease, version: row.version, revision: work?.revision ?? null,
      updated: work?.updated ?? null, draft: work?.draft ? JSON.parse(work.draft) : null } satisfies DeliveryWork;
  }
  if (c.body.leaseId !== row.lease || c.body.version !== row.version)
    throw conflict('담당 작업이나 납품본이 변경됐습니다. AI 검색에서 작업을 다시 열어 주세요.');
  const previous = c.body.revision;
  required(previous === null || typeof previous === 'string', '초안의 저장 버전을 확인해 주세요.');
  const draft = c.body.draft === null ? null : JSON.stringify(readDraft(c.body.draft, row.max_citations));
  // The same retry after a lost response must not conflict with itself. Keep the
  // revision even after an explicit reset, so an older tab cannot revive that draft.
  const revision = await digest(JSON.stringify([jobId, row.revision, previous, draft]));
  const updated = iso();
  const stale = '다른 창에서 초안을 저장했거나 작업 상태가 변경됐습니다. 현재 내용을 따로 보관하고 작업을 다시 열어 주세요.';
  const [, saved] = await c.commit([
    c.sql(`INSERT INTO portal_delivery_drafts(job_id,author,revision,updated,draft)
      SELECT ?,?,?,?,? WHERE EXISTS (
        SELECT 1 FROM portal_jobs j WHERE j.id=? AND j.assignee=? AND j.revision=?
          AND NOT EXISTS (SELECT 1 FROM portal_evaluations WHERE result_id=j.result_id)
      ) AND (SELECT revision FROM portal_delivery_drafts WHERE job_id=?) IS ?
      ON CONFLICT(job_id) DO UPDATE SET revision=excluded.revision,updated=excluded.updated,draft=excluded.draft`,
      jobId, c.actor.id, revision, updated, draft, jobId, c.actor.id, row.revision, jobId, previous),
    c.sql(`SELECT d.updated FROM portal_delivery_drafts d JOIN portal_jobs j ON j.id=d.job_id
      WHERE j.id=? AND d.author=? AND d.revision=? AND j.revision=?
        AND NOT EXISTS (SELECT 1 FROM portal_evaluations WHERE result_id=j.result_id)`,
      jobId, c.actor.id, revision, row.revision),
  ], stale);
  const savedAt = saved.results[0]?.updated;
  if (typeof savedAt !== 'string') throw conflict(stale);
  return { revision, updated: savedAt };
}
