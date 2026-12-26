import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';

function load(name, dependencies = {}) {
  const source = readFileSync('app/lib/portal/' + name + '.ts','utf8');
  const js = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  const result = {};
  runInThisContext('(function(require,exports){' + js.outputText + '\n})')(key => {
    assert.ok(Object.hasOwn(dependencies,key),key);
    return dependencies[key];
  },result);
  return result;
}

const scoring = load('utilization');
const {selectHistory,evaluate,patentNumber} = scoring;
const analysis = load('notice-analysis',{'./utilization':scoring});
const {analyzeNotice} = analysis;
const {sampleHistory} = load('assessment-sample');
const requested = '2026-02-10';
const patent = {kind:'patent',name:'KR20190001234A',rank:1};
const paper = {kind:'npl',name:'주변 밝기에 따른 조명 제어 실습',rank:2};
const delivered = (model,...citations) => ({model,version:1,delivered:'2026-02-11T00:00:00Z',citations});
const deliveries = [delivered('chatgpt',patent,paper),delivered('claude',{...patent,name:'JP2020000123A'})];
async function score(example,mode='after',first=patent) {
  const {history,texts} = sampleHistory(example,requested,first);
  const plan = selectHistory(history.reverse(),mode,requested);
  const notices = plan.selected.filter(e => e.kind === 'notice').map(e => texts.find(s => s.event === e));
  return evaluate(plan,await Promise.all(notices.map(n => analyzeNotice(n))),deliveries);
}

const first = await score('sequence');
assert.deepEqual([first.grade,first.novelty,first.matched,first.total],['partial',true,1,2]);
assert.deepEqual(first.notices.map(n => n.grade),['partial','full']);
assert.deepEqual(first.models.map(m => m.grade),['partial','none']);
assert.equal(first.notices[0].inventiveStep,false);
assert.equal((await score('defect')).notices[0].inventiveStep,false);
const inventiveOnly=await score('inventive');
assert.deepEqual([inventiveOnly.grade,inventiveOnly.novelty,inventiveOnly.notices[0].inventiveStep],['full',false,true]);
const noveltyOnly=await score('novelty');
assert.deepEqual([noveltyOnly.grade,noveltyOnly.novelty,noveltyOnly.notices[0].inventiveStep],['full',true,false]);
for (const mode of ['after','latest']) {
  const combined=await score('mixed',mode);
  assert.deepEqual([combined.grade,combined.novelty,combined.notices[0].inventiveStep],['full',true,true]);
}
assert.equal((await score('sequence','latest')).grade,'full');
assert.equal((await score('sequence','latest',paper)).grade,'full');
const priorNotice = await score('before');
const [oldNotice,grant] = priorNotice.history;
assert.deepEqual([priorNotice.grade,priorNotice.selected,priorNotice.notices,priorNotice.novelty],
  ['full',[grant.sendNumber],[],false]);
assert.deepEqual(priorNotice.models.map(m=>[m.grade,m.novelty]),[['full',false],['full',false]]);
const latestPrior = await score('before','latest');
assert.deepEqual([latestPrior.selected,latestPrior.novelty],[[oldNotice.sendNumber],true]);
assert.deepEqual(latestPrior.models.map(m=>m.grade),['full','none']);
const priorRefusal = {...oldNotice,kind:'refusal',sendNumber:'old-refusal'};
const nextGrant = {...grant,date:'2026-04-01',sendNumber:'next-grant'};
const direct = selectHistory([nextGrant,priorRefusal,grant,oldNotice],'after',requested);
assert.deepEqual([direct.grade,direct.selected,direct.history.length],['full',[grant],4]);
assert.equal(selectHistory([priorRefusal,grant],'latest',requested).grade,'review');
assert.equal(selectHistory([priorRefusal,oldNotice],'after',requested).grade,'pending');
assert.equal(selectHistory([{...oldNotice,date:requested},grant],'after',requested).grade,'review');
assert.equal(selectHistory([{...priorRefusal,date:'2026-02-11'},grant],'after',requested).grade,'review');
assert.equal(selectHistory([grant,{...priorRefusal,date:'2026-04-01'}],'after',requested).grade,'review');
assert.deepEqual(selectHistory([{...oldNotice,date:'2026-02-11'},grant],'after',requested).selected.map(e=>e.kind),['notice']);
assert.equal((await score('pending')).grade,'pending');
assert.equal((await score('sameDay')).grade,'review');
assert.equal((await score('sameDay','latest')).grade,'full');
for (const mode of ['after','latest']) {
  for (const example of ['none','grant','defect']) {
    const r = await score(example,mode);
    assert.equal(r.grade,example === 'none' ? 'none' : 'full');
    assert.equal(r.novelty,false);
  }
}
const event = first.notices[0].event;
const refusal = {...event,kind:'refusal',sendNumber:'refuse',date:'2026-08-01'};
assert.equal(selectHistory([refusal],'latest',requested).grade,'review');
assert.equal(selectHistory([event,refusal],'latest',requested).selected[0].sendNumber,event.sendNumber);
assert.equal(selectHistory([event,{...event,sendNumber:'other'}],'after',requested).grade,'review');
assert.throws(() => evaluate(selectHistory([event],'after',requested),[],deliveries));
assert.equal(patentNumber('대한민국 공개특허공보 제10-2019-0001234호'),patentNumber('KR1020190001234A1'));
assert.equal(patentNumber('한국 등록특허공보 제10-2345678호'),patentNumber('KR102345678B1'));
assert.equal(patentNumber('미국 특허공보 05711271호'),patentNumber('US5,711,271'));
assert.equal(patentNumber('국제공개공보 제2015/002233호'),patentNumber('WO2015002233'));
assert.equal(patentNumber('미국 특허출원공개공보 US2009/0178295호'),'US20090178295');
assert.equal(patentNumber('미국 특허출원공개공보 US2011/0203131호'),'US20110203131');
assert.equal(patentNumber('국제공개공보 WO2018/015214'),'WO2018015214');
assert.equal(patentNumber('한국 등록특허공보 제KR10-2345678호'),'KR2345678B');
assert.equal(patentNumber('공개특허공보 제10-2019-0001234호 (A)'),patentNumber('KR20190001234A1'));
assert.equal(patentNumber('미국 특허출원공개공보 US 2016/0099987 A1호'),patentNumber('US20160099987A1'));
assert.equal(patentNumber('미국 특허출원공개공보 JP2009/0178295호'),'');
assert.equal(patentNumber('일본 공개특허공보 특개평06-279311호'),patentNumber('JPH6279311'));
assert.equal(patentNumber('일본 공개특허공보 특개소58-12345호'),patentNumber('JPS58012345A').slice(0,-1));
assert.notEqual(patentNumber('일본 공개특허공보 특개소58-12345호'),patentNumber('JPS5812345'));
assert.equal(patentNumber('공고특허 제1994-0001420호'),patentNumber('KR940001420B1'));
assert.equal(patentNumber('대한민국 특허공고공보 제94-0001420호'),patentNumber('KR1019940001420B1'));
assert.notEqual(patentNumber('공고특허 제1994-0001420호'),patentNumber('KR19940001420A'));
assert.equal(patentNumber('공고특허 제1994-0001420호 A1'),'');
assert.equal(patentNumber('등록실용신안공보 제20-0318818호'),patentNumber('KR200318818Y1'));
assert.notEqual(patentNumber('등록실용신안공보 제20-0318818호'),patentNumber('KR200318818U'));
assert.notEqual(patentNumber('EP0001234A1'),patentNumber('EP0001234B1'));
assert.notEqual(patentNumber('KR20190001234A'),patentNumber('US20190001234A'));
const s = {
  event, laws:'특허법 제29조 제2항',
  reasons:'청구항 1은 인용발명 1과 인용발명 2로부터 쉽게 발명할 수 있습니다.',
  attachments:'첨부1 인용발명 1: 대한민국 공개특허공보 제10-2019-0001234호(2019.03.12.) 1부.\n첨부2 인용발명 2: 일본 공개특허공보 특개2020-000123호 1부. 끝.',
};
const a = await analyzeNotice(s);
assert.equal(a.method,'rules');
const copyCount = {...s, reasons:'인용발명 1에 의해 진보성이 부정됩니다.',
  attachments:'인용발명 1: 국제공개공보 WO2018/015214 1부. 끝.'};
assert.equal((await analyzeNotice(copyCount)).method,'rules');
assert.equal((await analyzeNotice({...copyCount,reasons:copyCount.reasons+' WO2018/015215'})).kind,'review');
assert.equal((await analyzeNotice({...s,reasons:s.reasons + ' 추가로 WO2015/999987도 인용합니다.'})).kind,'review');
const plan = selectHistory([event],'after',requested);
const article='Park, J., Sample Journal 5(2): p. 1-9 (2020.03.01.)';
const journalSource={...s, reasons:'인용발명 4 : '+article+'\n인용발명 4로부터 쉽게 발명할 수 있습니다.',
  attachments:'첨부 4 '+article+' 끝.'};
const journalAnalysis=await analyzeNotice(journalSource);
assert.equal(journalAnalysis.method,'rules');
assert.deepEqual(journalAnalysis.findings.map(f=>[f.kind,f.name]),[['npl',article]]);
const issue={publication:'Sample Journal',publicationDate:'2020-03-01',volume:'제5권',issue:'제2호',pages:'pp. 1–9'};
const journalGrade=details=>evaluate(plan,[journalAnalysis],[delivered('chatgpt',{...paper,...details})]).grade;
assert.equal(journalGrade(issue),'full');
assert.equal(journalGrade({bibliography:article}),'full');
for (const mismatch of [{publication:'Another Journal'},{publicationDate:'2021'},{volume:'4'},{issue:'1'},{pages:'1-8'},{pages:''}])
  assert.equal(journalGrade({...issue,...mismatch}),'none');
assert.equal((await analyzeNotice({...journalSource,attachments:journalSource.attachments.replace('1-9','1-5')})).kind,'review');

const {noticeFromText}=load('notice-pdf');
const pdfSource={...s,event:{...event,sendNumber:'952026001234501'},reasons:'',attachments:''};
const cover='의견제출통지서\n수신자 비공개\n발송번호 95-2026-001234501\n출원번호 10-2020-0093844';
const pdfText=cover+'\n[구체적인 거절이유]\n'+s.reasons+'\n1 / 2\n10-2020-0093844\n[첨부]\n'+s.attachments+
  '\n2026. 3. 1.\n지 식 재 산 처\n담당 심사관 비공개\n전화번호 비공개';
const fromPdf=text=>noticeFromText(text,'1020200093844',pdfSource);
assert.deepEqual(fromPdf(pdfText),{...s,event:pdfSource.event});
assert.deepEqual(fromPdf(pdfText.replace('끝.','끝.\n[안내]\n전화번호 비공개\n첨부 5. 안내서')),{...s,event:pdfSource.event});
assert.equal(fromPdf(pdfText.split('\n2026.')[0]).attachments,s.attachments);
for (const altered of [pdfText.replace('4501','45010'),pdfText.replace('0093844','0093845'),
  pdfText.replace('통지서','결정서'),pdfText.replace('구체적인','일반적인'),pdfText.replace('거절이유]','거절이유]\n수신자'),
  pdfText.split('[첨부]')[0]]) assert.equal(fromPdf(altered),undefined);
const emptyNotice=evaluate(plan,[await analyzeNotice({...s,reasons:''})],deliveries);
assert.deepEqual([emptyNotice.grade,emptyNotice.novelty,...emptyNotice.models.map(m=>m.grade)],['awaiting',null,'awaiting','awaiting']);
const cross = evaluate(plan,[a],deliveries);
assert.equal(cross.grade,'full');
assert.equal(cross.novelty,false);
assert.deepEqual(cross.models.map(m => m.grade),['partial','partial']);
assert.equal(evaluate(plan,[a],[delivered('empty')]).grade,'none');
// An attachment index is not an invention number. Test reversed order, body-only
// definitions, explicit lists, abbreviated ranges and incomplete extractions.
const kr='대한민국 공개특허공보 제10-2019-0001234호';
const jp='일본 공개특허공보 특개2020-000123호';
const definition='인용발명 1 : '+kr+'\n인용발명 2 : '+jp+'\n';
const usage='인용발명 1 및 2로부터 쉽게 발명할 수 있습니다.';
const body={...s,reasons:definition+usage,attachments:'첨부 1. '+jp+' 1부.\n첨부 2. '+kr+'(2019.03.12.) 1부. 끝.'};
let calls=0;
const interpreter=async()=>{ calls++; return {kind:'review',findings:[]}; };
for (const source of [body,{...body,attachments:''},{...body,attachments:'해당 없음'},
  ...['1, 2','1 및 2','1과 2','1 내지 2','1 ~ 2','1부터 인용발명 2까지'].map(range=>
    ({...s,reasons:'인용발명 '+range+'에 따라 진보성이 부정됩니다.'}))]) {
  const notice=await analyzeNotice(source,interpreter);
  assert.equal(notice.method,'rules');
  const result=evaluate(plan,[notice],deliveries);
  assert.equal(result.grade,'full');
  assert.deepEqual(result.notices[0].findings.map(f=>[f.label,f.key]),[['인용발명 1','KR20190001234A'],['인용발명 2','JP2020000123']]);
  assert.equal(evaluate(plan,[notice],deliveries.slice(0,1)).grade,'partial');
  assert.equal(evaluate(plan,[notice],[delivered('other',{...patent,name:'US20190001234A'})]).grade,'none');
}
assert.equal(calls,0);
const broken=await analyzeNotice({...s,reasons:'인용발명 1 내지 3의 결합입니다.'},async()=>a);
assert.equal(broken.kind,'review');
assert.match(broken.reason,/인용번호 3/);
const conflicting=await analyzeNotice({...s,reasons:definition.replace(kr,jp)+usage},async()=>a);
assert.equal(conflicting.kind,'review');
assert.match(conflicting.reason,/서로 다른 문헌/);
for (const other of [
  {...body,reasons:usage}, {...body,attachments:'첨부 1. '+kr}, {...body,attachments:body.attachments+'\n첨부 3. US20190001234A'},
  {...s,reasons:'인용발명 1 ~ 30000으로부터 쉽게 발명할 수 있습니다.'},
  {...s,reasons:s.reasons+' 추가로 US20190001234A를 인용합니다.'},
  {...s,reasons:'참고자료로만 제시한 인용발명 1과 2입니다.'},
]) assert.equal((await analyzeNotice(other,interpreter)).kind,'review');
const unreadable=evaluate(plan,[a],[delivered('chatgpt',patent,{kind:'patent',name:'번호 누락',rank:2})]);
assert.equal(unreadable.grade,'review');
assert.match(unreadable.reason,/chatgpt 2위/);
const ambiguous=await analyzeNotice({...s,laws:'제29조 제1항',reasons:'인용발명 1과 2에 의해 신규성이 부정됩니다.'});
assert.equal(evaluate(plan,[ambiguous],deliveries).novelty,null);
const duplicate = evaluate(plan,[{...a,findings:[a.findings[0],a.findings[0]]}],deliveries);
assert.deepEqual([duplicate.grade,duplicate.matched,duplicate.total],['full',1,1]);
const mixed = {...s,laws:'특허법 제29조 제1항 제2호, 제29조 제2항',
  reasons:'인용발명 1과 동일하여 신규성이 없습니다. 인용발명 2는 진보성 판단에만 적용됩니다.'};
const output = {kind:'cited',evidence:'',findings:a.findings.map((f,i) =>
  ({...f,novelty:!i,noveltyEvidence:i ? '' : '인용발명 1과 동일하여 신규성이 없습니다.'}))};
const mixedResult = await analyzeNotice(mixed,async () => output);
assert.equal(mixedResult.method,'openai');
assert.deepEqual(evaluate(plan,[mixedResult],deliveries).models.map(m => m.novelty),[true,false]);
// A model may quote only the conclusion beneath a comparison table. Independently
// verify the section in the source, without assigning its novelty to another ground.
const split={...mixed,reasons:'제29조 제1항 제2호에 따른 거절이유입니다.\n인용발명 1과 청구항 1을 대비합니다.\n'
  +'구성요소 대비표\n'.repeat(100)+'양 발명은 실질적으로 동일합니다.\n제29조 제2항\n인용발명 1과 2로부터 쉽게 발명할 수 있습니다.'};
const shortQuote={...output,findings:output.findings.map((f,i)=>i ? f : {...f,noveltyEvidence:'양 발명은 실질적으로 동일합니다.'})};
const linked=await analyzeNotice(split,async()=>shortQuote);
assert.deepEqual(linked.findings.map(f=>f.novelty),[true,false]);
assert.match(linked.findings[0].noveltyEvidence,/인용발명 1[\s\S]*동일합니다/);
assert.ok(linked.findings[0].noveltyEvidence.length<=600);
assert.equal(evaluate(plan,[linked],deliveries).novelty,true);
for (const reasons of [split.reasons.replace('인용발명 1과 청구항','인용발명 1 및 2와 청구항'),
  split.reasons.replace('동일합니다','동일하지 않습니다'),split.reasons.replace('제29조 제1항','제29조 제2항')])
  assert.equal(evaluate(plan,[await analyzeNotice({...split,reasons},async()=>shortQuote)],deliveries).novelty,null);
const disputed = await analyzeNotice(mixed,async () => ({...output,findings:output.findings.map(f =>
  ({...f,noveltyEvidence:'없는 문장'}))}));
assert.equal(evaluate(plan,[disputed],deliveries).novelty,null);
const unsupported = [
  {kind:'defect',evidence:'신규성이 없습니다.',findings:[]}, {...output,findings:output.findings.slice(0,1)},
  {...output,findings:[{...output.findings[0],name:'KR20190001235A'},output.findings[1]]}, null,
];
for (const value of unsupported) {
  // Known attachments still support comparison. Never take unverified novelty claims from the model.
  const fallback = await analyzeNotice(mixed,async () => value);
  assert.equal(fallback.method,'rules');
  assert.equal(evaluate(plan,[fallback],deliveries).models[1].novelty,null);
  const unstructured = {...mixed,reasons:mixed.reasons + ' 추가 인용발명 3의 표기가 불분명합니다.'};
  assert.equal((await analyzeNotice(unstructured,async () => value)).kind,'review');
}
const mixedRules = {...s,laws:mixed.laws,reasons:'인용발명 1은 특허법 제29조 제2항에 따라 적용합니다. 인용발명 2는 제29조 제1항에 따라 적용합니다.'};
assert.equal((await analyzeNotice(mixedRules)).inventiveStep,true);
for (const laws of ['제29조 제1항 및 제2항','제29조 ②','특허법 제29조(2)']) {
  assert.equal((await analyzeNotice({...s,laws,reasons:'거절이유'})).inventiveStep,true);
}
assert.equal((await analyzeNotice({...s,laws:'',reasons:'인용발명 1'})).inventiveStep,null);
for (const [reasons,expected] of [
  ['진보성이 인정되지 않습니다.',true],['진보성이 인정됩니다.',false],['진보성을 부정할 수 없습니다.',false],
]) assert.equal((await analyzeNotice({...s,laws:'제29조 제1항 제2호',reasons})).inventiveStep,expected);
assert.deepEqual(evaluate(plan,[await analyzeNotice(mixedRules)],deliveries).models.map(m => m.novelty),[false,true]);
const decree = {event,laws:'특허법 제42조 제8항 및 특허법 시행령 제5조',reasons:'청구범위의 기재방법 위반입니다.',attachments:''};
assert.equal((await analyzeNotice(decree)).kind,'defect');
for (const other of [{...s,attachments:''},{...s,reasons:''},{...s,laws:'특허법 제42조 제4항, 제45조',attachments:'',
  reasons:'발명의 설명이 불명확합니다.'}]) assert.equal((await analyzeNotice(other)).kind,'review');

// Simulate the Responses API. Never transmit the request, examiner, AI results or full report.
const originalFetch = globalThis.fetch;
try {
  const {noticeInterpreter} = load('notice-openai',{
    './notice-analysis':analysis,
    '@/app/lib/db':{recordApiUsage:async()=>{},WORKSPACE_USER_ID:'샘플'},
    '@/app/lib/runtime-env':{envValue:n=>n==='OPENAI_API_KEY'?'offline-test':''},
  });
  let status = 'completed';
  globalThis.fetch = async (url,opts) => {
    assert.equal(url,'https://api.openai.com/v1/responses');
    assert.equal(opts.redirect,'manual');
    const body = JSON.parse(opts.body);
    assert.equal(body.model,'gpt-6-luna');
    assert.deepEqual(Object.keys(JSON.parse(body.input)).sort(),['attachments','laws','reasons']);
    assert.equal(body.store,false);
    assert.equal(body.text.format.strict,true);
    return Response.json({status,output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(output)}]}]});
  };
  assert.equal((await analyzeNotice(mixed,noticeInterpreter())).method,'openai');
  status = 'incomplete';
  assert.equal((await analyzeNotice(mixed,noticeInterpreter())).method,'rules');
  const unknown={...mixed,attachments:''};
  const incomplete=await analyzeNotice(unknown,noticeInterpreter());
  assert.equal(incomplete.kind,'review');
  assert.match(incomplete.reason,/끝까지 반환/);
  for (const [status,expected] of [[401,/인증/],[429,/한도/],[503,/서비스/]]) {
    globalThis.fetch=async()=>new Response('private error text',{status});
    const error=await analyzeNotice(unknown,noticeInterpreter());
    assert.equal(error.kind,'review');
    assert.match(error.reason,expected);
    assert.doesNotMatch(error.reason,/private error/);
    assert.equal((await analyzeNotice(mixed,noticeInterpreter())).method,'rules');
  }
} finally { globalThis.fetch = originalFetch; }
console.log('Passed first/latest selection, exceptions, patent and NPL matching, model coverage, novelty evidence and offline Responses checks.');
