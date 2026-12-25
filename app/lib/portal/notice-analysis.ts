import { patentNumber, printedJournal, referenceKey, type Analysis, type Finding, type NoticeSource } from './utilization';

type Interpretation = { kind:'cited' | 'defect' | 'review'; evidence:string; findings:Finding[] };
export type Interpreter = (source: NoticeSource) => Promise<unknown>;
// Only these local descriptions may reach the saved assessment. Provider errors can contain input text.
export class InterpretationError extends Error {
  constructor(status:number|'incomplete') {
    super(status==='incomplete' ? 'ChatGPT가 분석 결과를 끝까지 반환하지 않았습니다. 다시 평가해 주세요.'
      : status===429 ? 'OpenAI 사용 한도에 도달했습니다. 한도를 확인한 뒤 다시 평가해 주세요.'
      : status===401 || status===403 ? 'OpenAI 인증 또는 접근 권한을 확인해 주세요.'
      : status>=500 ? 'OpenAI 서비스가 응답하지 못했습니다. 잠시 후 다시 평가해 주세요.'
      : 'OpenAI 요청이 거절됐습니다. 모델과 요청 설정을 확인해 주세요.');
  }
}

const compact = (s: string) => s.normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
const lawText = (s:string) => compact(s.replaceAll('①','제1항').replaceAll('②','제2항'));
const noveltyLaw = /(?<!\d)29조(?:제?1항|\(1\))/;
const inventiveLaw = /(?<!\d)29조(?:제?2항|\(2\))|제1항(?:및|과|,|·)제?2항/;
const noveltyTerm = /신규성(?:이|의)?(?:없|부정|결여|상실|위반)/;
const hasNovelty = (s:string) => noveltyLaw.test(lawText(s)) || noveltyTerm.test(compact(s));
const labelPattern = /인용\s*(?:발명문헌|발명|문헌|고안|자료)\s*(?:제\s*)?\d+(?!\d)/gu;
const labels = (s:string) => [...s.matchAll(labelPattern)].map(m => m[0]);
const labelId = (s:string) => s.match(/\d+/)?.[0];
// Expand only explicit lists and bounded ranges. A missing intermediate citation must
// block both the rule-based result and an incomplete model extraction.
function citedIds(text:string) {
  const ids=new Set<string>();
  const start=new RegExp(labelPattern);
  const continuation=/\s*(내지|부터|[~～∼]|및|와|과|[,·ㆍ])\s*(?:인용\s*(?:발명문헌|발명|문헌|고안|자료)\s*)?(?:제\s*)?(\d+)(?!\d|\s*[년월일항조])/uy;
  for (let match; (match=start.exec(text));) {
    const first=labelId(match[0])!;
    ids.add(first);
    let previous=Number(first);
    continuation.lastIndex=start.lastIndex;
    for (let next; (next=continuation.exec(text));) {
      start.lastIndex=continuation.lastIndex;
      const n=Number(next[2]);
      if (/내지|부터|[~～∼]/u.test(next[1])) {
        if (!Number.isSafeInteger(n) || n<=previous || n-previous>=50) return;
        for (let i=previous+1;i<n;i++) ids.add(String(i));
      }
      ids.add(next[2]);
      previous=n;
    }
  }
  return ids;
}
const defectWord = /기재(?:가|의)?(?:불비|불명확|미비|불충분)|불명확|명확하게기재|뒷받침되지|기재방법|발명의설명|청구범위의기재/;
const noAttachments = /^(?:(?:첨부|붙임)(?:파일|서류)?[:：]?)?(?:없음|해당없음|없습니다|끝)?[.]?$/;
const sourceText = (s:NoticeSource) => [s.laws,s.reasons,s.attachments].join('\n');

// Classify the grounds of this notice independently of which references a model found.
// A novelty citation does not rule out a separate inventive-step rejection.
export function inventiveStep(s:NoticeSource):boolean|null {
  const article = /(?<!\d)29조(?:제?1항(?:제?\d+호)?(?:및|과|,|·|ㆍ|\/))?(?:제?2항|\(2\))/;
  const rejection = /진보성(?:이|을|의|은)?(?:없|부정|결여|위반|인정되지|인정할수없)|(?:쉽게|용이하게)발명할수있/;
  const excluded = /진보성(?:이|은|을)?(?:인정되(?!지)|인정됩|있|미통지|부정할수없|부정되지않)|(?:거절이유|진보성)(?:가|를|이)?(?:해소|철회)|(?:해당|적용)하지않/;
  const laws = lawText(s.laws);
  if (!excluded.test(laws) && (article.test(laws) || rejection.test(laws))) return true;
  for (const line of s.reasons.split(/\n|(?<=다\.)\s*/)) {
    const text = lawText(line);
    if (!excluded.test(text) && !/(?:종전|이전|기)통지/.test(text) && (article.test(text) || rejection.test(text))) return true;
  }
  const grounds = laws + lawText(s.reasons);
  if (article.test(grounds) || /진보성/.test(grounds) && !excluded.test(grounds)) return null;
  return /제?\d+조제?\d+항/.test(grounds) || hasNovelty(grounds) ? false : null;
}

// A missing list is never positive evidence for the description-only exception.
function defectOnly(s:NoticeSource, interpreted = false) {
  const laws = compact(s.laws);
  const body = compact(s.reasons);
  const combined = (laws + ' ' + body).replace(/시행령제?5조/g,'');
  const articles = [...combined.matchAll(/(?:제)?(\d+)조(의\d+)?/g)].map(m => m[1] + (m[2] ?? ''));
  if (!noAttachments.test(compact(s.attachments)) || !body || !defectWord.test(body) || missingNumber(s,[]) ||
      /인용(?:발명|문헌|고안)|신규성|진보성|선출원|산업상이용|단일성|신규사항|특허공보|특허문헌|선행기술/.test(body + laws) ||
      articles.some(n => !['42','63'].includes(n))) return false;
  const basis = /42조제?[3458]항/;
  return basis.test(combined) && (interpreted || basis.test(laws));
}

function printedReference(value:string) {
  if (value.length > 600) return;
  const entry=value.replace(/^[\s:：.·\-]+/,'');
  const paper=printedJournal(entry);
  if (paper && /^(?:\s*\d+\s*부)?[\s.]*(?:끝[.]?)?\s*$/.test(entry.slice(paper.name.length)))
    return {kind:'npl' as const,name:paper.name};
  const clean = entry
    .replace(/(?:\s*[,.(]?\s*\d{4}\s*[.년/-]\s*\d{1,2}\s*[.월/-]\s*\d{1,2}\s*[.일]?\s*\)?[\s.,]*)?(?:\s*\d+\s*부)?[\s.]*?(?:끝[.]?)?\s*$/,'')
    .trim();
  if (!clean || clean.length > 300) return;
  const title = /^(?:비특허문헌\s*)?[“「"]([^”」"]+)[”」"]$/.exec(clean);
  const ref = title ? {kind:'npl' as const, name:title[1]} : {kind:'patent' as const, name:clean};
  if (referenceKey(ref)) return ref;
}

function attachmentRows(s:NoticeSource) {
  // An attachment number is not a citation label. Link an unlabelled attachment by its document key.
  if (noAttachments.test(compact(s.attachments))) return [];
  return s.attachments.replace(/(?:첨부|붙임)\s*\d+\s*[.)：:]?\s*/g,'\n')
    .replace(labelPattern,'\n$&')
    .split('\n').map(line => line.trim()).filter(line => line && !/^(?:첨부|붙임|끝)[.:：]?$/.test(line))
    .map(line => {
      const label = labels(line)[0] || '';
      const ref = printedReference(label ? line.slice(label.length) : line.replace(/^\d+[.)]\s*/,''));
      if (ref && line.startsWith(label)) return {...ref, label, evidence:line};
    });
}

function bodyRows(s:NoticeSource) {
  const rows=[];
  // XML and PDF may have lost the line breaks between consecutive definitions.
  const lines=s.reasons.replace(/인용\s*(?:발명문헌|발명|문헌|고안|자료)\s*(?:제\s*)?\d+\s*[:：]/gu,'\n$&');
  for (const line of lines.split(/\n|(?<=다\.)\s*/)) {
    const evidence=line.trim().replace(/^(?:[•·※○\-*]|\d+[.)])\s*/,'');
    const label=labels(evidence)[0];
    if (!label || !evidence.startsWith(label)) continue;
    const tail=evidence.slice(label.length);
    if (!/^\s*[:：.\-]/.test(tail)) continue;
    const ref=printedReference(tail);
    rows.push(ref && {...ref,label,evidence});
  }
  return rows;
}

function listedReferences(s:NoticeSource) {
  const attachments=attachmentRows(s);
  const labelled=new Map<string,Pick<Finding,'kind'|'name'|'label'|'evidence'>>();
  for (const ref of [...bodyRows(s),...attachments]) {
    if (!ref) return;
    if (!ref.label) continue;
    const id=labelId(ref.label)!;
    const old=labelled.get(id);
    if (old && referenceKey(old)!==referenceKey(ref)) return;
    labelled.set(id,ref);
  }
  if (!labelled.size || labelled.size>50) return;
  const refs=[...labelled.values()];
  if (attachments.length) {
    const keys=new Set(attachments.map(ref=>referenceKey(ref!)));
    if (refs.some(ref=>!keys.has(referenceKey(ref))) || keys.size!==new Set(refs.map(referenceKey)).size) return;
  }
  return refs;
}

const negatedNovelty = /동일(?:하지는?(?:않|아니|못)|하다고볼수없|하나|하지만)|신규성(?:을|이|은)?(?:인정되(?!지)|인정함|부정할수없|부정되지않|있)|(?:종전|이전)통지|거절이유(?:가|를)?(?:해소|철회)/;

// KIPRIS sometimes separates the statutory heading, comparison table and conclusion
// onto different lines. Link them only inside a single unambiguous Article 29(1) ground.
function noveltySection(s:NoticeSource,label:string) {
  const id=labelId(label);
  if (!id || !hasNovelty(s.laws)) return;
  const headings=[...s.reasons.matchAll(/(?<!\d)(?:제\s*)?29\s*조\s*(?:제?\s*[12]\s*항|[①②]|\(\s*[12]\s*\))/gu)];
  for (const [i,heading] of headings.entries()) {
    if (!hasNovelty(heading[0])) continue;
    const section=s.reasons.slice(heading.index,headings[i+1]?.index);
    if (section.length>3500) continue;
    const text=lawText(section);
    const ids=citedIds(section);
    if (ids?.size!==1 || !ids.has(id) || inventiveLaw.test(text) || /진보성|쉽게발명|용이하게발명/.test(text)
        || negatedNovelty.test(text) || !/동일(?:하|한|합|함|$)|신규성(?:이)?(?:없|부정)/.test(text)) continue;
    if (section.length<=600) return section.trim();
    // Keep long tables out of the assessment. Mark each gap between verbatim excerpts.
    const reference=section.search(labelPattern);
    const conclusion=section.search(/동\s*일|신\s*규\s*성/);
    if (reference<0 || conclusion<0) continue;
    const excerpts:string[]=[];
    let end=0;
    for (const offset of [0,reference,conclusion].sort((a,b)=>a-b)) {
      const start=Math.max(end,offset-50);
      if (offset+140<=end) continue;
      if (start>end) excerpts.push(' … ');
      end=offset+140;
      excerpts.push(section.slice(start,end));
    }
    return excerpts.join('').trim();
  }
}

function assignedNovelty(s: NoticeSource, label: string) {
  const text = s.reasons + '\n' + s.laws;
  const clauses = s.reasons.split(/\n|(?<=다\.)\s+/).filter(line => {
    if (line.length>500) return false;
    const mentions = citedIds(line);
    return mentions?.size===1 && mentions.has(labelId(label)!);
  });
  const clause = clauses.find(line =>
    hasNovelty(line) && !inventiveLaw.test(lawText(line)) && !negatedNovelty.test(compact(line))
      && !/진보성|해당하지|아니라|인정되/.test(line));
  if (clause) return {novelty:true, noveltyEvidence:clause.trim()};
  const section=noveltySection(s,label);
  if (section) return {novelty:true,noveltyEvidence:section};
  if (hasNovelty(text) || /신규성/.test(text)) {
    const inventive = clauses.find(line =>
      inventiveLaw.test(lawText(line)) && !/신규성/.test(line) && !hasNovelty(line));
    if (!inventive) return {novelty:null, noveltyEvidence:''};
  }
  return {novelty:false, noveltyEvidence:''};
}

// The rejection may cite an extra patent in the body without a numbered attachment.
function missingNumber(s:NoticeSource, findings:Finding[]) {
  // Keep an attachment count ("1부") separate from a preceding number without a kind code.
  const body = compact((s.reasons + '\n' + s.attachments).replace(/\s+(?=\d+\s*부(?:[.\s]|$))/g,'|'));
  const numbers = body.match(/(?:kr|jp|us|cn|ep|wo|공보제?)\d[\d,/-]{4,}\d/gu) ?? [];
  const listed = findings.filter(f => f.kind === 'patent').map(f => ({
    serial:referenceKey(f).replace(/[A-Z]\d?$/,''),
    printed:compact(f.name).replace(/호?(?:\(?[a-z]\d?\)?)?호?$/,'').replace(/\D/g,''),
  }));
  return numbers.some(number => {
    if (number.startsWith('공보')) return !listed.some(f=>f.printed===number.replace(/\D/g,''));
    const key=patentNumber(number);
    return !key || !listed.some(f=>f.serial===key);
  });
}

function rules(s:NoticeSource): Analysis | undefined {
  if (defectOnly(s)) return {event:s.event, method:'rules', kind:'defect', findings:[],
    reason:'기재불비만 통지했습니다. ' + s.laws.slice(0,220)};
  const rows = listedReferences(s);
  if (!rows || !s.reasons ||
      !/29조|신규성|진보성/.test(compact(s.laws + s.reasons))) return;
  const findings = rows.map(r => ({...r, ...assignedNovelty(s,r.label)}));
  const ids = new Set(findings.map(f => labelId(f.label)));
  const required=citedIds(s.reasons);
  if (missingNumber(s,findings) || !required || [...required].some(id => !ids.has(id)) ||
      /참고(?:자료|문헌)|이전통지|종전통지|선행통지|기통지/.test(compact(s.reasons))) return;
  if (hasNovelty(sourceText(s)) && findings.every(f => f.novelty === false)) return;
  return {event:s.event, method:'rules', kind:'cited', findings, reason:''};
}

function checkInterpretation(s: NoticeSource, raw: unknown): Analysis | undefined {
  const data = raw as Interpretation;
  const text = compact(sourceText(s));
  const grounded = (quote: string) => typeof quote === 'string' && quote.length <= 600 &&
    !!compact(quote) && text.includes(compact(quote));
  if (!data || !Array.isArray(data.findings)) return;
  if (data.kind === 'defect' && !data.findings.length && grounded(data.evidence) && defectOnly(s,true))
    return {event:s.event, method:'openai', kind:'defect', findings:[], reason:'기재불비만 통지했습니다. ' + data.evidence};
  if (data.kind !== 'cited' || !data.findings.length || data.findings.length > 50) return;
  const findings: Finding[] = [];
  const ids = new Set<string>();
  for (const f of data.findings) {
    if (!f || !['patent','npl'].includes(f.kind) || typeof f.name !== 'string' || !f.name.trim() ||
        f.name.length > 350 || !referenceKey(f) || typeof f.label !== 'string' || f.label.length > 60 ||
        !grounded(f.evidence) || !compact(f.evidence).includes(compact(f.name)) ||
        (f.label && !compact(f.evidence).includes(compact(f.label))) ||
        ![true,false,null].includes(f.novelty)) return;
    const id=labelId(labels(f.label)[0] || '');
    if (id) {
      if (ids.has(id) || !labels(f.evidence).some(l=>labelId(l)===id)) return;
      ids.add(id);
    }
    let novelty = f.novelty;
    let noveltyEvidence = novelty ? f.noveltyEvidence : '';
    if (novelty && (!grounded(noveltyEvidence) || !hasNovelty(sourceText(s)) ||
        !compact(noveltyEvidence).includes(compact(f.label || f.name)) ||
        (labelId(f.label) && !labels(noveltyEvidence).some(l => labelId(l) === labelId(f.label))) ||
        (!hasNovelty(noveltyEvidence) && !/신규성|동일/.test(noveltyEvidence)) ||
        negatedNovelty.test(compact(noveltyEvidence)) ||
        (inventiveLaw.test(lawText(noveltyEvidence)) && !hasNovelty(noveltyEvidence)))) {
      noveltyEvidence=noveltySection(s,f.label) || '';
      novelty=noveltyEvidence ? true : null;
    }
    findings.push({label:f.label, kind:f.kind, name:f.name, evidence:f.evidence,
      novelty, noveltyEvidence});
  }
  // Do not allow a partial list (or an invented identifier) to become a confident match.
  const rows = [...attachmentRows(s),...bodyRows(s)];
  const required=citedIds(sourceText(s));
  if (missingNumber(s,findings) || !required || [...required].some(id => !ids.has(id)) ||
      rows.some(ref => ref && !findings.some(f => (!ref.label || labelId(f.label) === labelId(ref.label)) && referenceKey(f) === referenceKey(ref)))) return;
  if (hasNovelty(sourceText(s)) && !findings.some(f => f.novelty)) {
    for (const f of findings) f.novelty = null;
  }
  return {event:s.event, method:'openai', kind:'cited', findings, reason:''};
}

function evidenceProblem(s:NoticeSource, raw:unknown) {
  const ids=citedIds(s.reasons);
  if (!ids) return '본문의 인용번호 범위를 확인해 주세요.';
  const listed=new Map<string,string>();
  for (const row of [...bodyRows(s),...attachmentRows(s)]) {
    if (!row?.label) continue;
    const id=labelId(row.label)!;
    const key=referenceKey(row);
    if (listed.has(id) && listed.get(id)!==key)
      return '같은 인용번호 '+id+'에 서로 다른 문헌이 적혀 있습니다. 본문과 첨부를 대조해 주세요.';
    listed.set(id,key);
  }
  if (listed.size) {
    const missing=[...ids].filter(id=>!listed.has(id));
    if (missing.length) return '본문의 인용번호 '+missing.slice(0,5).join(', ')+'에 해당하는 문헌을 확인할 수 없습니다.';
  }
  if ((raw as Interpretation|null)?.kind==='review')
    return '이번 거절이유에 사용된 인용문헌이나 기재불비 단독 통지 여부가 명확하지 않습니다.';
  return '추출한 인용문헌의 번호·제목 또는 발췌 근거가 통지서와 일치하는지 확인해 주세요.';
}

async function extractNotice(s:NoticeSource, interpret?:Interpreter): Promise<Analysis> {
  const review = (reason:string):Analysis => ({event:s.event, method:'unavailable', kind:'review', reason, findings:[]});
  if (!s.reasons.trim()) return {...review('발송 이력은 있지만 KIPRIS Plus에서 거절이유 본문과 PDF를 제공하지 않았습니다. 나중에 원문을 다시 조회해 주세요.'),source:'awaiting'};
  if (sourceText(s).length > 100_000) return review('통지서가 길어 자동 분석하지 않았습니다. 원문을 확인해 주세요.');
  const known = rules(s);
  if (known && !known.findings.some(f => f.novelty === null)) return known;
  // A complete attachment list still permits grading when only the novelty link is uncertain.
  if (!interpret) return known ?? review('통지서 해석에 필요한 OpenAI 연결을 확인해 주세요.');
  try {
    const raw=await interpret(s);
    return checkInterpretation(s,raw) ?? known ?? review(evidenceProblem(s,raw));
  } catch (error) {
    if (known) return known;
    if (error instanceof InterpretationError) return review(error.message);
    if (error instanceof Error && error.name==='TimeoutError')
      return review('ChatGPT 분석 시간이 초과됐습니다. 잠시 후 다시 평가해 주세요.');
    return review('ChatGPT 분석을 완료하지 못했습니다. 연결 설정을 확인하고 다시 평가해 주세요.');
  }
}

export async function analyzeNotice(s:NoticeSource, interpret?:Interpreter): Promise<Analysis> {
  const analysis = await extractNotice(s,interpret);
  return {...analysis,inventiveStep:analysis.kind==='defect' ? false : inventiveStep(s)};
}
