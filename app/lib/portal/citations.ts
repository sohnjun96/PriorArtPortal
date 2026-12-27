import { formatNonPatentCitation } from '@/app/lib/evaluation';

export const bibliographyFields = [
  { key: 'authors', label: '저자명' },
  { key: 'publication', label: '간행물명' },
  { key: 'publicationPlace', label: '발행장소' },
  { key: 'publisher', label: '발행처' },
  { key: 'publicationDate', label: '발행연월일', example: '2020, 2020-03 또는 2020-03-15' },
  { key: 'volume', label: '권수', example: '제10권' },
  { key: 'issue', label: '호수', example: '제2호' },
  { key: 'pages', label: '페이지', example: 'pp 101-110' },
  { key: 'acquiredDate', label: '입수일', example: '2020-03-15' },
  { key: 'dateNote', label: '입수일 기재 사유', example: '발행일 불명' },
] as const;

type Detail = typeof bibliographyFields[number]['key'];
export type Citation = Partial<Record<Detail, string>> & {
  citationId?: string; rank: number; kind: 'patent' | 'npl'; title: string; documentNumber?: string;
  bibliography?: string; url?: string; relatedClaims?: number[]; reportMd?: string;
};

export function citationText(item: Citation) {
  return formatNonPatentCitation({ ...item, kind: 'non-patent', number: '' });
}

export function citationLabel({ kind, title, documentNumber }: Pick<Citation, 'kind' | 'title' | 'documentNumber'>,
  numberFirst: boolean) {
  if (kind !== 'patent' || !documentNumber) return { title };
  if (!title || title === documentNumber) return { title: documentNumber };
  return numberFirst ? { title: documentNumber, subtitle: title } : { title, subtitle: documentNumber };
}

// Early portal results have a single free-form bibliography. Keep it editable as-is.
export function hasStructuredData(item: Citation) {
  return bibliographyFields.some(({ key }) => key !== 'publicationDate' && !!item[key]?.trim());
}

const patentNumber = (text: string) => text.toUpperCase().replace(/[-\s,./]/g, '');
export const citationKey = (item: Citation) => item.kind === 'patent'
  ? patentNumber(item.documentNumber || '')
  : (item.title + (item.bibliography || citationText(item))).normalize('NFKC').toLowerCase().replace(/\s/g, '');

function validDate(date: string, partial: boolean) {
  if (partial && /^\d{4}(-(?:0[1-9]|1[0-2]))?$/.test(date)) return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date;
}

// Manual entry, both JSON formats and direct API delivery use the same normalization.
export function normalizeCitation(item: Record<string, unknown>, rank: number): Citation & { reportMd: string } {
  const label = rank + '번째 문헌';
  function text(raw: unknown, name: string, max: number, required = false) {
    if (!required && raw == null) return '';
    if (typeof raw !== 'string' || raw.length > max || raw.includes('\0') || (required && !raw.trim()))
      throw new Error(label + '의 ' + name + ' 항목에 ' + max.toLocaleString('ko-KR') + '자 이내의 텍스트를 입력해 주세요.');
    return raw.trim();
  }
  if (item.kind !== 'patent' && item.kind !== 'npl') throw new Error(label + '의 문헌 종류를 확인해 주세요.');
  const result: Citation & { reportMd: string } = {
    rank, kind: item.kind, title: text(item.title, '제목', 600, item.kind === 'npl'),
    reportMd: text(item.reportMd, '문헌별 보고서', 30000),
  };
  const url = text(item.url, '원문 URL', 2048);
  if (url) {
    const link = URL.canParse(url) ? new URL(url) : null;
    if (!link || !/^https?:\/\/\S+$/i.test(url) || /[\u0000-\u001f\u007f-\u009f]/.test(url) ||
      !link.hostname || link.username || link.password)
      throw new Error(label + '의 URL에 로그인 정보가 없는 HTTP(S) 주소를 입력해 주세요.');
    result.url = url;
  }
  if (item.relatedClaims != null) {
    const claims = item.relatedClaims;
    if (!Array.isArray(claims) || !claims.every(n => Number.isSafeInteger(n) && n > 0) ||
      new Set(claims).size !== claims.length)
      throw new Error(label + '의 관련 청구항은 중복 없는 양의 정수로 입력해 주세요.');
    result.relatedClaims = claims;
  }
  for (const { key, label: field } of bibliographyFields) {
    const value = text(item[key], field, 2000);
    if (!value) continue;
    if (key !== 'publicationDate' && result.kind === 'patent')
      throw new Error(label + '의 ' + field + ' 항목은 비특허문헌에만 입력할 수 있습니다.');
    if ((key === 'publicationDate' || key === 'acquiredDate') && !validDate(value, result.kind === 'npl'))
      throw new Error(label + '의 ' + field + '을 확인해 주세요. ' +
        (result.kind === 'npl' ? 'YYYY, YYYY-MM, YYYY-MM-DD' : 'YYYY-MM-DD'));
    result[key] = value;
  }
  if (result.kind === 'patent') {
    result.documentNumber = patentNumber(text(item.documentNumber, '특허 문헌번호', 60, true));
    if (!/^[A-Z]{2}(?=.*\d)[A-Z0-9]{5,35}$/.test(result.documentNumber))
      throw new Error(label + '의 특허 문헌번호를 확인해 주세요. 예) KR20100001234A');
    if (item.bibliography) throw new Error(label + '의 특허문헌에는 bibliography를 사용할 수 없습니다.');
    result.title ||= result.documentNumber;
  } else {
    if (item.documentNumber) throw new Error(label + '의 비특허문헌에는 documentNumber를 사용할 수 없습니다.');
    const legacy = text(item.bibliography, '서지정보', 3000);
    result.bibliography = !legacy || hasStructuredData(result) ? citationText(result) : legacy;
    if (result.bibliography.length > 3000) throw new Error(label + '의 서지정보를 3,000자 이내로 입력해 주세요.');
  }
  return result;
}
