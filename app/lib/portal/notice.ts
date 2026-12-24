import { integer, iso, required } from './common';
import type { Ctx } from './store';

export const noticeLimit = 20_000;
export type PortalNotice = { version: number; markdown: string; updatedAt: string | null };

export async function noticeEndpoint(c: Ctx): Promise<PortalNotice> {
  if (c.method === 'GET') {
    const notice = await c.first<PortalNotice>(
      'SELECT version, markdown, updated AS updatedAt FROM portal_notices WHERE bureau=?', c.bureau);
    return notice ?? { version: 0, markdown: '', updatedAt: null };
  }
  c.allow(c.manager);
  const version = integer(c.body.version, 0, Number.MAX_SAFE_INTEGER - 1);
  const { markdown } = c.body;
  required(typeof markdown === 'string' && markdown.length <= noticeLimit && !markdown.includes('\0'),
    '공지사항은 20,000자 이내의 텍스트로 입력해 주세요.');
  const next = { version: version + 1, markdown: markdown.trim(), updatedAt: iso() };
  // Keep the version after withdrawal so a stale editor cannot republish an old notice.
  const write = version === 0
    ? c.sql('INSERT INTO portal_notices (bureau,version,markdown,updated) VALUES (?,1,?,?) ON CONFLICT(bureau) DO NOTHING',
        c.bureau, next.markdown, next.updatedAt)
    : c.sql('UPDATE portal_notices SET version=version+1, markdown=?, updated=? WHERE bureau=? AND version=?',
        next.markdown, next.updatedAt, c.bureau, version);
  await c.commit([write, c.guard(), c.event(c.bureau, JSON.stringify({ version: next.version, published: !!next.markdown }))]);
  return next;
}
