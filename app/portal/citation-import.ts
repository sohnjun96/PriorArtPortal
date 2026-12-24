import { findLiteratureImport, LITERATURE_DOCUMENT_PROMPT, parseLiteratureImport, type LiteratureDocument } from '@/app/lib/evaluation';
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
    documents: [
      { kind: 'patent', number: 'KR20100001234A', reportMarkdown: '## 구성 비교\n\n조도 센서로 밝기를 조절합니다.' },
      { kind: 'non-patent', title: '실내 조명 제어 연구', authors: '가상 연구회', publicationDate: '2020-03' },
    ].slice(0, remaining),
    overallReportMd: '## 종합 보고서\n\n조도에 따른 밝기 제어와 재실 감지 여부를 비교했습니다.',
  }, null, 2);
}

export function resultImportPrompt(remaining: number) {
  return `검색 결과를 설명이나 코드 블록 없이 유효한 JSON 객체 하나로 출력하세요.
아래 예시의 내용을 실제 조사 결과로 바꾸세요.
${resultImportExample(remaining)}
overallReportMd는 documents와 같은 단계에 넣는 종합 보고서입니다. 주요 문헌, 청구항별 공통점과 차이점, 종합 판단을 Markdown으로 120,000자 이내로 작성하세요. 문자열 안의 줄바꿈은 \\n으로 표기하세요.
${remaining ? `documents에는 관련도 순으로 중복 없이 최대 ${remaining}건을 넣으세요. 종합 보고서만 있으면 빈 배열 []을 사용하세요. 문헌별 reportMarkdown과 종합 보고서 overallReportMd는 선택 사항으로, 없는 보고서의 필드는 생략하세요. 날짜는 YYYY, YYYY-MM, YYYY-MM-DD 중 확인한 범위만 적으세요.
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
