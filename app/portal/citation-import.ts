import { findLiteratureImport, parseLiteratureImport, type LiteratureDocument } from '@/app/lib/evaluation';
import { bibliographyFields, citationKey, normalizeCitation, type Citation } from '@/app/lib/portal/citations';

const record = (item: unknown): item is Record<string, unknown> =>
  !!item && typeof item === 'object' && !Array.isArray(item);

function fromDocument(doc: LiteratureDocument) {
  const { number, reportMarkdown, kind, ...info } = doc;
  return kind === 'patent'
    ? { ...info, kind, documentNumber: number, reportMd: reportMarkdown }
    : { ...info, kind: 'npl', reportMd: reportMarkdown };
}

const fields = new Set(['rank', 'kind', 'documentNumber', 'title', 'bibliography', 'url', 'relatedClaims', 'reportMd',
  ...bibliographyFields.map(field => field.key)]);

/** Validate the entire paste before adding any part of it to the current draft. */
export function parseResultImport(input: string, existing: readonly Citation[], limit: number) {
  if (!input.trim()) throw new Error('선행기술 목록을 JSON으로 붙여 넣어 주세요.');
  if (input.length > 600_000) throw new Error('한 번에 600,000자 이내로 나누어 붙여 넣어 주세요.');
  let data: unknown;
  try { data = JSON.parse(input); } catch { data = findLiteratureImport(input, true); }
  const native = Array.isArray(data)
    ? data.some(item => record(item) && (item.kind === 'npl' || 'reportMd' in item || 'documentNumber' in item))
    : record(data) && 'citations' in data;
  const field = native ? 'citations' : 'documents';
  const rows = Array.isArray(data) ? data
    : record(data) && Object.keys(data).every(key => key === field || key === 'overallReportMd') ? data[field] : null;
  if (!Array.isArray(rows) || !rows.length)
    throw new Error('documents 또는 citations 배열에 문헌을 한 건 이상 입력해 주세요.');
  const overall = record(data) ? data.overallReportMd ?? '' : '';
  if (typeof overall !== 'string' || overall.length > 120000 || overall.includes('\0'))
    throw new Error('종합 보고서는 120,000자 이내의 텍스트로 입력해 주세요.');
  const available = Math.max(0, limit - existing.length);
  if (rows.length > available)
    throw new Error(`최대 ${limit}건 중 ${available}건을 추가할 수 있습니다. 입력한 문헌은 ${rows.length}건입니다.`);
  const values = native ? rows : parseLiteratureImport(JSON.stringify(rows), limit).map(fromDocument);
  const seen = new Set(existing.map(citationKey));
  const citations = values.map((item: unknown, index) => {
    const label = `${index + 1}번째 문헌`;
    if (!record(item) || Object.keys(item).some(key => !fields.has(key)))
      throw new Error(label + '에 지원하지 않는 필드가 있습니다.');
    const rank = existing.length + index + 1;
    if (item.rank !== undefined && item.rank !== index + 1 && item.rank !== rank)
      throw new Error(label + '의 순위를 확인해 주세요. 문헌은 목록 순서대로 추가됩니다.');
    const next = normalizeCitation(item, rank);
    const key = citationKey(next);
    if (seen.has(key)) throw new Error(label + '이 다른 문헌과 중복됩니다.');
    seen.add(key);
    return next;
  });
  return { citations, overallReportMd: overall.trim() };
}

export function parseCitationImport(input: string, existing: readonly Citation[], limit: number) {
  return parseResultImport(input, existing, limit).citations;
}
