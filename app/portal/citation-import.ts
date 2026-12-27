import { findLiteratureImport, LITERATURE_DOCUMENT_PROMPT, LITERATURE_EXAMPLE_DOCUMENTS, parseLiteratureImport, type LiteratureDocument } from '@/app/lib/evaluation';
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

export function resultImportExample(remaining: number) {
  return JSON.stringify({
    documents: LITERATURE_EXAMPLE_DOCUMENTS.slice(0, remaining),
    overallReportMd: '## 종합 보고서\n\n조도 측정과 밝기 제어가 함께 나타난 문헌이 가장 가깝다. 재실 조건을 추가로 검색했으나 두 신호를 함께 쓰는 제어까지는 확인되지 않았다.',
  }, null, 2);
}

export function resultImportPrompt(remaining: number) {
  return `검색 결과를 설명이나 코드 블록 없이 유효한 JSON 객체 하나로 출력하세요.
다음은 가상 예시입니다. 실제로 확인한 조사 결과로 바꾸세요.
${resultImportExample(remaining)}
overallReportMd는 documents와 같은 단계에 넣는 종합보고서입니다. 주인용을 선정한 이유, 부인용이 보완한 부분, 남은 차이와 종료 근거를 3문장, 300자 이내로 요약하세요. 문헌별 표를 반복하지 마세요. 문자열 안의 줄바꿈은 \\n으로 표기하세요.
${remaining ? `documents에는 관련도순으로 중복 없이 최대 ${remaining}건을 넣으세요. 관련 청구항은 reportMarkdown 첫 줄에 쓰세요. 특허의 명칭과 공개일도 보고서 안에 쓰세요. 비특허의 날짜는 YYYY, YYYY-MM, YYYY-MM-DD 중 확인한 범위만 적으세요. 종합보고서만 있으면 빈 배열 []을 사용하세요.
${LITERATURE_DOCUMENT_PROMPT}` : '문헌은 이미 모두 등록했습니다. documents는 빈 배열 []로 두고 종합 보고서만 작성하세요.'}`;
}

/** Validate the entire paste before adding any part of it to the current draft. */
export function parseResultImport(input: string, existing: readonly Citation[], limit: number) {
  if (!input.trim()) throw new Error('문헌이나 종합 보고서를 JSON으로 붙여 넣어 주세요.');
  if (input.length > 600_000) throw new Error('한 번에 600,000자 이내로 나누어 붙여 넣어 주세요.');
  let data: unknown;
  try { data = JSON.parse(input); } catch { data = findLiteratureImport(input, true); }
  const native = Array.isArray(data)
    ? data.some(item => record(item) && (item.kind === 'npl' || 'reportMd' in item || 'documentNumber' in item))
    : record(data) && 'citations' in data;
  const field = native ? 'citations' : 'documents';
  if (record(data) && Object.keys(data).some(key => key !== field && key !== 'overallReportMd'))
    throw new Error('지원하지 않는 항목이 있습니다. 문헌 배열과 overallReportMd만 넣어 주세요.');
  const rows = Array.isArray(data) ? data : record(data) && field in data ? data[field] : [];
  if (!Array.isArray(rows)) throw new Error(field + '에 문헌 배열을 넣어 주세요.');
  const overall = record(data) ? data.overallReportMd ?? '' : '';
  if (typeof overall !== 'string' || overall.length > 120000 || overall.includes('\0'))
    throw new Error('종합 보고서는 120,000자 이내의 텍스트로 입력해 주세요.');
  if (!rows.length) {
    if (!overall.trim()) throw new Error('추가할 문헌이나 종합 보고서가 필요합니다.');
    return { citations: [], overallReportMd: overall.trim() };
  }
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
