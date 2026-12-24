import { referenceKey, type Analysis, type Finding, type NoticeSource } from './utilization';

type Interpretation = { kind:'cited' | 'defect' | 'review'; evidence:string; findings:Finding[] };
export type Interpreter = (source: NoticeSource) => Promise<unknown>;

const compact = (s: string) => s.normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
const lawText = (s:string) => compact(s.replaceAll('①','제1항').replaceAll('②','제2항'));
const noveltyLaw = /(?<!\d)29조(?:제?1항|\(1\))/;
const inventiveLaw = /(?<!\d)29조(?:제?2항|\(2\))|제1항(?:및|과|,|·)제?2항/;
const noveltyTerm = /신규성(?:이|의)?(?:없|부정|결여|상실|위반)/;
const hasNovelty = (s:string) => noveltyLaw.test(lawText(s)) || noveltyTerm.test(compact(s));
const labelPattern = /인용(?:발명|문헌|고안|자료|발명문헌)\s*(?:제\s*)?\d+(?!\d)/gu;
const labels = (s:string) => [...s.matchAll(labelPattern)].map(m => m[0]);
const labelId = (s:string) => s.match(/\d+/)?.[0];
const defectWord = /기재(?:가|의)?(?:불비|불명확|미비|불충분)|불명확|명확하게기재|뒷받침되지|기재방법|발명의설명|청구범위의기재/;
const noAttachments = /^(?:(?:첨부|붙임)(?:파일|서류)?[:：]?)?(?:없음|해당없음|없습니다|끝)?[.]?$/;
const sourceText = (s:NoticeSource) => [s.laws,s.reasons,s.attachments].join('\n');

// Classify the grounds of this notice independently of which references a model found.
// A novelty citation does not rule out a separate inventive-step rejection.
function inventiveStep(s:NoticeSource):boolean|null {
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
  const clean = value.replace(/^[\s:：.·\-]+/,'')
    .replace(/(?:\s*[,.(]?\s*\d{4}\s*[.년/-]\s*\d{1,2}\s*[.월/-]\s*\d{1,2}\s*[.일]?\s*\)?[\s.,]*)?(?:\s*\d+\s*부)?[\s.]*?(?:끝[.]?)?\s*$/,'')
    .trim();
  if (!clean || clean.length > 300) return;
  const title = /^(?:비특허문헌\s*)?[“「"]([^”」"]+)[”」"]$/.exec(clean);
  const ref = title ? {kind:'npl' as const, name:title[1]} : {kind:'patent' as const, name:clean};
  if (referenceKey(ref)) return ref;
}

function attachmentRows(s:NoticeSource) {
  // Prefer a complete numbered attachment list. Irregular entries require contextual extraction.
  return s.attachments.replace(/(첨부|붙임)\s*\d+\s*[.)]?\s*(?=인용)/g,'\n')
    .replace(/(?=인용(?:발명|고안|문헌|자료)\s*(?:제\s*)?\d+)/g,'\n')
    .split('\n').map(line => line.trim()).filter(line => line && !/^(?:첨부|붙임|끝)[.:：]?$/.test(line))
    .map(line => {
      const label = labels(line)[0] || '';
      const ref = printedReference(line.slice(label.length));
      if (ref && label && line.startsWith(label)) return {...ref, label, evidence:line};
    });
}

function assignedNovelty(s: NoticeSource, label: string) {
  const text = s.reasons + '\n' + s.laws;
  const clauses = s.reasons.split(/\n|(?<=다\.)\s+/).filter(line => {
    const mentions = labels(line);
    return line.length <= 500 && mentions.length === 1 && labelId(mentions[0]) === labelId(label);
  });
  const clause = clauses.find(line =>
    hasNovelty(line) && !inventiveLaw.test(lawText(line)) && !/진보성|해당하지|아니라|인정되/.test(line));
  if (clause) return {novelty:true, noveltyEvidence:clause.trim()};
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
  const numbers = body.match(/(?:kr|jp|us|cn|ep|wo)\d[\d,/-]{4,}\d|공보제?\d[\d,/-]{4,}\d/gu) ?? [];
  const listed = findings.filter(f => f.kind === 'patent').map(f => compact(f.name).replace(/\D/g,''));
  return numbers.some(number => !listed.some(name => name.includes(number.replace(/\D/g,''))));
}

function rules(s:NoticeSource): Analysis | undefined {
  if (defectOnly(s)) return {event:s.event, method:'rules', kind:'defect', findings:[],
    reason:'기재불비만 통지했습니다. ' + s.laws.slice(0,220)};
  const rows = attachmentRows(s);
  if (!rows.length || rows.length > 50 || rows.some(r => !r) || !s.reasons ||
      !/29조|신규성|진보성/.test(compact(s.laws + s.reasons))) return;
  const findings = rows.flatMap(r => r ? [{...r, ...assignedNovelty(s,r.label)}] : []);
  const ids = new Set(findings.map(f => labelId(f.label)));
  if (missingNumber(s,findings) || ids.size !== findings.length || labels(s.reasons).some(label => !ids.has(labelId(label))) ||
      /참고(?:자료|문헌)|이전통지|종전통지|선행통지|기통지/.test(compact(s.reasons)) ||
      /인용(?:발명|문헌|고안)\s*\d+\s*(?:내지|~|부터|,|및|와|과)\s*\d/.test(s.reasons)) return;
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
  for (const f of data.findings) {
    if (!f || !['patent','npl'].includes(f.kind) || typeof f.name !== 'string' || !f.name.trim() ||
        f.name.length > 350 || !referenceKey(f) || typeof f.label !== 'string' || f.label.length > 60 ||
        !grounded(f.evidence) || !compact(f.evidence).includes(compact(f.name)) ||
        (f.label && !compact(f.evidence).includes(compact(f.label))) ||
        ![true,false,null].includes(f.novelty)) return;
    let novelty = f.novelty;
    if (novelty && (!grounded(f.noveltyEvidence) || !hasNovelty(sourceText(s)) ||
        !compact(f.noveltyEvidence).includes(compact(f.label || f.name)) ||
        (labelId(f.label) && !labels(f.noveltyEvidence).some(l => labelId(l) === labelId(f.label))) ||
        (!hasNovelty(f.noveltyEvidence) && !/신규성|동일/.test(f.noveltyEvidence)) ||
        (inventiveLaw.test(lawText(f.noveltyEvidence)) && !hasNovelty(f.noveltyEvidence)))) novelty = null;
    findings.push({label:f.label, kind:f.kind, name:f.name, evidence:f.evidence,
      novelty, noveltyEvidence:novelty ? f.noveltyEvidence : ''});
  }
  // Do not allow a partial list (or an invented identifier) to become a confident match.
  const ids = new Set(findings.map(f => labelId(f.label)));
  const rows = attachmentRows(s);
  if (missingNumber(s,findings) || labels(sourceText(s)).some(label => !ids.has(labelId(label))) ||
      rows.some(ref => ref && !findings.some(f => labelId(f.label) === labelId(ref.label) && referenceKey(f) === referenceKey(ref)))) return;
  if (hasNovelty(sourceText(s)) && !findings.some(f => f.novelty)) {
    for (const f of findings) f.novelty = null;
  }
  return {event:s.event, method:'openai', kind:'cited', findings, reason:''};
}

async function extractNotice(s:NoticeSource, interpret?:Interpreter): Promise<Analysis> {
  const review = (reason:string):Analysis => ({event:s.event, method:'unavailable', kind:'review', reason, findings:[]});
  if (!s.reasons.trim()) return review('거절이유 본문이 없어 원문 확인이 필요합니다.');
  if (sourceText(s).length > 100_000) return review('통지서가 길어 자동 분석하지 않았습니다. 원문을 확인해 주세요.');
  const known = rules(s);
  if (known && !known.findings.some(f => f.novelty === null)) return known;
  // A complete attachment list still permits grading when only the novelty link is uncertain.
  if (!interpret) return known ?? review('통지서 해석에 필요한 OpenAI 연결을 확인해 주세요.');
  try {
    return checkInterpretation(s, await interpret(s)) ?? known ?? review('인용목록이나 적용 근거를 원문과 대조할 수 없습니다.');
  } catch {
    return known ?? review('ChatGPT 분석을 완료하지 못했습니다. 연결 설정을 확인하고 다시 평가해 주세요.');
  }
}

export async function analyzeNotice(s:NoticeSource, interpret?:Interpreter): Promise<Analysis> {
  const analysis = await extractNotice(s,interpret);
  return {...analysis,inventiveStep:analysis.kind==='defect' ? false : inventiveStep(s)};
}
