export type AssessmentMode = 'after' | 'latest';
export type ExamEvent = {
  kind: 'notice' | 'grant' | 'refusal';
  date: string; sendNumber: string; title: string;
};
export type NoticeSource = { event: ExamEvent; reasons: string; attachments: string; laws: string };
export type Reference = { kind: 'patent' | 'npl'; name: string };
export type DeliveredCitation = Reference & {
  rank:number; bibliography?:string; publication?:string; publicationDate?:string; volume?:string; issue?:string; pages?:string;
};
export type Delivered = { model: string; version: number; delivered: string; citations: DeliveredCitation[] };
export type FamilyLink = {
  key:string; name:string; basis:'application'|'simple'|'technical'|'review';
  source:string; date?:string; reason?:string; models:string[];
  evidence?:{notice:string; cited:string; supplied:string};
};
export type Finding = Reference & {
  label: string; evidence: string; novelty: boolean | null; noveltyEvidence: string;
  links?:FamilyLink[];
};
export type Analysis = {
  event: ExamEvent; method: 'rules' | 'openai' | 'unavailable';
  source?: 'pdf' | 'awaiting';
  inventiveStep?: boolean | null;
  kind: 'cited' | 'defect' | 'review'; reason: string; findings: Finding[];
};
export type Grade = 'full' | 'partial' | 'none' | 'review' | 'pending' | 'awaiting';
export const utilizationFilters = {
  full:'전부활용', partial:'일부활용', none:'미활용', pending:'미착수', error:'조회 오류',
  stale:'재평가 필요', unchecked:'미조회',
};
export const utilizationLabels = {
  ...utilizationFilters, review:utilizationFilters.error, awaiting:utilizationFilters.error,
};
export type AssessmentSummary = { mode: AssessmentMode; grade: Grade; novelty: boolean | null; stale: boolean; reason?:string };
export const manualReasons = {
  fullMatch:'진보성 통지', directGrant:'착수등록', noInventive:'진보성 인정(기재불비 통지 등)',
};
export type ManualGrade = 'full' | 'partial' | 'none';
export type ManualReference = {
  citationId:string; documentNumber:string; title:string;
  sources:{model:string;rank:number}[];
};
export type ManualDecision = {
  grade:ManualGrade; basis:keyof typeof manualReasons | null; citationIds:string[];
  primaryModels:string[]; models:{model:string;grade:ManualGrade;ranks:number[]}[];
};
export type ManualState = {
  deliveryRevision:number; revision:string|null; updated:string|null; started:boolean;
  decision:ManualDecision|null; documents:ManualReference[];
};
type Plan = { history: ExamEvent[]; selected: ExamEvent[]; grade?: 'full' | 'review' | 'pending'; reason: string };

export const afterGrantReason = '의뢰일 이후 의견제출통지나 거절결정 없이 등록결정만 발송되어 착수등록으로 판정했습니다.';

export function selectHistory(history: ExamEvent[], mode: AssessmentMode, requested: string): Plan {
  const sorted = [...history].sort((a,b) => a.date.localeCompare(b.date) || a.sendNumber.localeCompare(b.sendNumber));
  const scope = mode === 'after' ? sorted.filter(e => e.date > requested) : sorted;
  const notices = scope.filter(e => e.kind === 'notice');
  const plan: Plan = { history:sorted, selected:[], reason:'' };
  if (mode === 'after' && sorted.some(e => e.date === requested)) {
    return {...plan, grade:'review', reason:'의뢰 당일 발송 건이 있어 날짜만으로 선후관계를 확인할 수 없습니다.'};
  }
  if (!scope.length) return {...plan, grade:'pending', reason:mode === 'after'
    ? '의뢰일 이후 발송된 통지서나 결정서가 없습니다.' : '발송된 통지서나 결정서가 없습니다.'};
  if (notices.length) {
    const target = mode === 'after' ? notices[0] : notices[notices.length - 1];
    if (notices.filter(e => e.date === target.date).length > 1)
      return {...plan, grade:'review', reason:'기준일에 통지서가 여러 건입니다. 발송 순서 확인이 필요합니다.'};
    return {...plan, selected:mode === 'after' ? notices : [target]};
  }
  if (scope.every(e => e.kind === 'grant')) {
    return {...plan, grade:'full', selected:[mode === 'after' ? scope[0] : scope[scope.length - 1]],
      reason:mode === 'after' ? afterGrantReason : '선행 의견제출통지 없이 바로 등록결정이 발송되었습니다.'};
  }
  return {...plan, grade:'review', reason:'거절결정서가 발송됐지만 평가 기간에 비교할 의견제출통지서가 없습니다.'};
}

// Direct matches preserve country, kind and serial. Family evidence is verified separately.
export function patentNumber(raw: string) {
  const input = raw.normalize('NFKC').toUpperCase().trim()
    .replace(/^(대한민국|한국|국내)/,'KR').replace(/^미국/,'US').replace(/^일본/,'JP')
    .replace(/^국제/,'WO').replace(/^유럽/,'EP').replace(/^중국/,'CN');
  // A Korean publication title may repeat the same country code before the serial.
  // Keep the publication descriptor for KR kind inference and reject conflicting prefixes.
  const compact = input.replace(/\s/g,'')
    // Preserve a printed era-year boundary before removing punctuation. Without
    // this step S58-12345 is misread as S5-812345.
    .replace(/((?:특개|JP|공보|제)(?:평성?|소화?|H|S)\d{1,2})[\-‐‑–—/](\d{1,6})(?!\d)/,
      (_,year:string,serial:string)=>year+serial.padStart(6,'0'))
    .replace(/[,./·\-‐‑–—]/g,'')
    .replace(/(\d)호?\(([A-Z]\d?)\)호?$/,'$1$2').replace(/(\d[A-Z]\d?)호$/,'$1')
    .replace(/^([A-Z]{2})([가-힣]*)\1(?=\d|[HS]\d)/,'$1$2');
  // Older Japanese publications may retain the era year in both the notice and the delivered number.
  const era = /^JP(?:공개|등록|특허|실용신안|공보|특개|제)*(평성?|소화?|H|S)(\d{7,8})호?([A-Z]\d?)?$/.exec(compact);
  if (era) {
    const year = Number(era[2].slice(0,-6));
    if (!year) return '';
    const prefix = /^(평|H)/.test(era[1]) ? 'H' : 'S';
    return 'JP' + prefix + year + era[2].slice(-6) + (era[3] || '').replace(/^A1$/,'A');
  }
  const parsed = /^(?:([A-Z]{2}))?((?:공개|공고|등록|특허|실용신안|출원|공표|공보|문헌|특개|명세서|번역문|제)*)(\d{5,16})호?([A-Z]\d?)?$/.exec(compact);
  if (!parsed) return '';
  const country = parsed[1] || (parsed[2] && /특허|실용신안/.test(parsed[2]) ? 'KR' : '');
  if (!country) return '';
  let serial = parsed[3];
  let kind = parsed[4] || '';
  if (country === 'KR') {
    const utility=/실용신안/.test(parsed[2]);
    const announced=/공고/.test(parsed[2]);
    if (announced && (/공개/.test(parsed[2]) || /^A/.test(kind))) return '';
    if (/^10(?:19|20)\d{9}$/.test(serial) || /^10\d{7}$/.test(serial)) serial = serial.slice(2);
    if (!kind && (announced || /등록/.test(parsed[2]))) kind=utility ? 'Y' : 'B';
    if (!kind && /공개/.test(parsed[2])) kind=utility ? 'U' : 'A';
    // Old Korean examined publications may use a two-digit year. Keep
    // the B kind distinct from A, and utility-model registrations from both.
    if (/^[89]\d{8}$/.test(serial) && (announced || /^B/.test(kind))) serial='19'+serial;
    if (/^Y1?$/.test(kind)) {
      if (/^\d{7}$/.test(serial)) serial='20'+serial;
      kind='Y';
    }
  }
  if (country === 'US' && serial.length <= 9) serial = serial.replace(/^0+(?=\d)/,'');
  if (kind === 'A1' || kind === 'B1') kind = kind[0];
  return country + serial + kind;
}

const titleKey=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu,'');
// Untitled journal references have an independent identity. A volume or page
// number by itself must never establish a match with a delivered paper.
function journalKey(publication:string,year:string,volume:string,issue:string,pages:string) {
  const journal=titleKey(publication);
  const v=/^(?:vol(?:ume)?\.?|제)?\s*(\d{1,5})\s*권?$/i.exec(volume.trim());
  const i=/^(?:no\.?|issue|제)?\s*(\d{1,4})\s*호?$/i.exec(issue.trim());
  const p=/^(?:pp?\.?|pages?)?\s*(\d{1,6})\s*[-‐‑–—~∼]\s*(\d{1,6})\s*쪽?$/i.exec(pages.trim());
  if (journal.length<2 || !/^(?:19|20)\d{2}$/.test(year) || !v || !i || !p || Number(p[2])<Number(p[1])) return '';
  return ['npl:journal',journal,year,v[1],i[1],p[1],p[2]].join('/');
}

// Preserve the original spelling as evidence, including the year. No invented paper title.
export function printedJournal(value:string) {
  const entry=/^(.{2,240},\s*[^,]{2,100}?)\s*(\d{1,5})\s*\(\s*(\d{1,4})\s*\)\s*[:：]\s*((?:pp?\.?\s*)?\d{1,6}\s*[-‐‑–—~∼]\s*\d{1,6})\s*\.?\s*\(\s*((?:19|20)\d{2})(?:\s*[.\/-]\s*\d{1,2}){0,2}\s*\.?\s*\)/iu.exec(value.trim());
  if (!entry) return;
  const publication=entry[1].slice(entry[1].lastIndexOf(',')+1);
  const key=journalKey(publication,entry[5],entry[2],entry[3],entry[4]);
  if (key) return {name:entry[0],key};
}

function deliveredJournal(c:DeliveredCitation) {
  if (c.kind!=='npl') return '';
  return journalKey(c.publication||'',c.publicationDate?.slice(0,4)||'',c.volume||'',c.issue||'',c.pages||'')
    || printedJournal(c.bibliography||'')?.key || '';
}

export function referenceKey(ref: Reference) {
  if (ref.kind === 'patent') return patentNumber(ref.name);
  const journal=printedJournal(ref.name);
  if (journal && journal.name===ref.name.trim()) return journal.key;
  const title = titleKey(ref.name);
  return title ? 'npl:' + title : '';
}

export function directMatch(key: string, other: string) {
  if (!key || !other) return false;
  if (key === other) return true;
  // A publication kind may be absent from the notice. Do not equate explicit A and B.
  return !key.startsWith('npl:') && !other.startsWith('npl:') &&
    (other.replace(/[A-Z]\d?$/,'') === key || key.replace(/[A-Z]\d?$/,'') === other);
}

function compare(notice: Analysis | undefined, deliveries: Delivered[], plan?: Plan) {
  const documents = deliveries.flatMap(d => d.citations.map(c => ({ ...c, model:d.model, key:referenceKey(c),journal:deliveredJournal(c) })));
  const findings = (notice?.findings ?? []).map(f => {
    const key = referenceKey(f);
    const matches = documents.flatMap<{model:string;rank:number;name:string;link?:number}>(({model,rank,name,key:other,journal}) => {
      const hit = {model,rank,name};
      if (directMatch(key,other) || !!journal && journal===key) return [hit];
      const link = f.links?.findIndex(l=>l.key===other && l.models.includes(model) && l.basis!=='review') ?? -1;
      return link<0 ? [] : [{...hit,link}];
    });
    return {...f, key, matches};
  });
  const unique = new Set(findings.map(f => f.key));
  const matched = new Set(findings.filter(f => f.matches.length).map(f => f.key));
  const hit = findings.some(f => f.matches.length && f.novelty);
  const unreadable = documents.filter(d => !d.key && findings.some(f => !f.matches.length && d.kind === f.kind));
  let grade: Grade = 'review';
  let reason = notice?.reason || '인용목록을 확인할 수 없습니다.';
  if (plan?.grade) {
    grade = plan.grade;
    reason = plan.reason;
  } else if (notice?.source==='awaiting') {
    grade = 'awaiting';
  } else if (notice?.kind === 'defect' && !unique.size) {
    grade = 'full';
  } else if (findings.some(f=>!f.key)) {
    reason = '통지서에 적힌 인용문헌의 번호 또는 제목을 확인해 주세요.';
  } else if (unreadable.length) {
    const affected=unreadable.slice(0,5).map(d=>d.model+' '+d.rank+'위').join(', ');
    reason = 'AI 납품 문헌의 번호 또는 제목을 읽지 못했습니다. '+affected+' 문헌을 확인해 주세요.';
  } else if (notice?.kind === 'cited' && unique.size) {
    grade = matched.size === unique.size ? 'full' : matched.size ? 'partial' : 'none';
    reason = '인용문헌 ' + unique.size + '건 중 AI 제공 문헌과 ' + matched.size + '건이 일치합니다.';
  }
  const unknown = grade === 'review' || grade === 'pending' || grade === 'awaiting' || findings.some(f => f.matches.length && f.novelty === null);
  const novelty = hit || (unknown ? null : false);
  return { grade, reason, novelty, total:unique.size, matched:matched.size, findings };
}

export function evaluate(plan: Plan, analyses: Analysis[], deliveries: Delivered[]) {
  const expected = plan.selected.filter(e => e.kind === 'notice');
  if (expected.length !== analyses.length || expected.some((e,i) => e.sendNumber !== analyses[i].event.sendNumber))
    throw new Error('Missing or mismatched notice');
  // Follow-up notices are visible for audit but never affect the representative grade or novelty flag.
  const representative = analyses[0];
  const overall = compare(representative,deliveries,plan);
  return {
    history:plan.history, selected:plan.selected.map(e => e.sendNumber),
    grade:overall.grade, reason:overall.reason, novelty:overall.novelty, matched:overall.matched, total:overall.total,
    models:deliveries.map(d => {
      const {grade, novelty, matched} = compare(representative,[d],plan);
      return {model:d.model, version:d.version, delivered:d.delivered, documents:d.citations.length, grade, novelty, matched};
    }),
    notices:analyses.map((a,i) => ({...a, ...(i ? compare(a,deliveries) : overall)})),
  };
}
export type Assessment = ReturnType<typeof evaluate> & {
  mode: AssessmentMode; requested: string; checked: string; sample: boolean; outstanding: number;
  family?:{version:number; checked:string; before:Grade; pending?:boolean};
  example?: keyof typeof import('./assessment-sample').examples;
};
