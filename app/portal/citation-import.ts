import { findLiteratureImport, formatNonPatentCitation, parseLiteratureImport, type LiteratureDocument } from '@/app/lib/evaluation';
import type { Citation } from './types';

const record = (item: unknown): item is Record<string, unknown> =>
  !!item && typeof item === 'object' && !Array.isArray(item);
const patentNumber = (text: string) => text.toUpperCase().replace(/[-\s./]/g, '');
const signature = (item: Citation) => item.kind === 'patent'
  ? patentNumber(item.documentNumber || '')
  : (item.title + (item.bibliography || '')).normalize('NFKC').toLowerCase().replace(/\s/g, '');
const fullDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;

function fromDocument(doc: LiteratureDocument) {
  const common = { url: doc.url, reportMd: doc.reportMarkdown };
  if (doc.kind === 'patent') return { ...common, kind: 'patent', title: doc.number, documentNumber: doc.number };
  // Partial publication dates are retained in the bibliography, never rounded to an invented day.
  return { ...common, kind: 'npl', title: doc.title, bibliography: formatNonPatentCitation(doc),
    publicationDate: doc.publicationDate && fullDate(doc.publicationDate) ? doc.publicationDate : undefined };
}

const fields = new Set(['rank', 'kind', 'documentNumber', 'title', 'bibliography', 'publicationDate', 'url', 'relatedClaims', 'reportMd']);

function citation(item: unknown, index: number, rank: number): Citation {
  const label = `${index + 1}번째 문헌`;
  if (!record(item) || (item.kind !== 'patent' && item.kind !== 'npl'))
    throw new Error(label + '의 종류는 patent 또는 npl로 입력해 주세요.');
  if (Object.keys(item).some(key => !fields.has(key))) throw new Error(label + '에 지원하지 않는 필드가 있습니다.');
  if (item.rank !== undefined && item.rank !== index + 1 && item.rank !== rank)
    throw new Error(label + '의 순위를 확인해 주세요. 문헌은 목록 순서대로 추가됩니다.');
  function text(raw: unknown, name: string, max: number, optional = false) {
    if (optional && raw == null) return '';
    if (typeof raw !== 'string' || raw.length > max || raw.includes('\0') || (!optional && !raw.trim()))
      throw new Error(`${label}의 ${name} 항목에 ${max.toLocaleString('ko-KR')}자 이내의 텍스트를 입력해 주세요.`);
    return raw.trim();
  }
  const result: Citation = {
    rank, kind: item.kind, title: text(item.title, '문헌명', 600), reportMd: text(item.reportMd, '문헌별 보고서', 30000),
  };
  if (item.kind === 'patent') {
    result.documentNumber = patentNumber(text(item.documentNumber, '문헌번호', 60));
    if (!/^[A-Z]{2}(?=.*\d)[A-Z0-9]{5,35}$/.test(result.documentNumber))
      throw new Error(label + '의 문헌번호에 국가코드와 번호를 입력해 주세요.');
    if (item.bibliography) throw new Error(label + '의 특허문헌에는 bibliography를 사용할 수 없습니다.');
  } else {
    result.bibliography = text(item.bibliography, '서지정보', 3000);
    if (item.documentNumber) throw new Error(label + '의 비특허문헌에는 documentNumber를 사용할 수 없습니다.');
  }
  const url = text(item.url, 'URL', 2048, true);
  if (url) {
    const link = URL.canParse(url) ? new URL(url) : null;
    if (!link || !/^https?:\/\/\S+$/i.test(url) || !link.hostname || link.username || link.password)
      throw new Error(label + '의 URL에 로그인 정보가 없는 HTTP(S) 주소를 입력해 주세요.');
    result.url = url;
  }
  const date = text(item.publicationDate, '공개일 또는 발행일', 10, true);
  if (date && !fullDate(date)) throw new Error(label + '의 날짜를 YYYY-MM-DD 형식으로 확인해 주세요.');
  if (date) result.publicationDate = date;
  const claims = item.relatedClaims;
  if (claims !== undefined) {
    if (!Array.isArray(claims) || !claims.every(n => Number.isSafeInteger(n) && n > 0) || new Set(claims).size !== claims.length)
      throw new Error(label + '의 관련 청구항은 중복 없는 양의 정수 배열로 입력해 주세요.');
    result.relatedClaims = claims;
  }
  return result;
}

/** Validate the entire paste before the editor appends anything to the current draft. */
export function parseCitationImport(input: string, existing: readonly Citation[], limit: number): Citation[] {
  if (!input.trim()) throw new Error('문헌과 문헌별 보고서가 담긴 JSON을 붙여 넣어 주세요.');
  if (input.length > 600_000) throw new Error('한 번에 600,000자 이내로 나누어 붙여 넣어 주세요.');
  let data: unknown;
  try { data = JSON.parse(input); } catch { data = findLiteratureImport(input, true); }
  const native = Array.isArray(data)
    ? data.some(item => record(item) && (item.kind === 'npl' || 'reportMd' in item || 'documentNumber' in item))
    : record(data) && 'citations' in data;
  const field = native ? 'citations' : 'documents';
  const rows = Array.isArray(data) ? data : record(data) && Object.keys(data).length === 1 ? data[field] : null;
  if (!Array.isArray(rows) || !rows.length)
    throw new Error('documents 또는 citations 배열에 문헌을 한 건 이상 입력해 주세요.');
  const available = Math.max(0, limit - existing.length);
  if (rows.length > available)
    throw new Error(`최대 ${limit}건 중 ${available}건을 추가할 수 있습니다. 입력한 문헌은 ${rows.length}건입니다.`);
  const values = native ? rows : parseLiteratureImport(JSON.stringify(rows), limit).map(fromDocument);
  const seen = new Set(existing.map(signature));
  return values.map((item, index) => {
    const next = citation(item, index, existing.length + index + 1);
    const key = signature(next);
    if (seen.has(key)) throw new Error(`${index + 1}번째 문헌이 다른 문헌과 중복됩니다.`);
    seen.add(key);
    return next;
  });
}
