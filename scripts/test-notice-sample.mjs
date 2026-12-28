// Isolated /샘플 integration check. Only --live contacts the two providers.
// The Worker, D1, test adapter and response cache live only in this process.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { createHash } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';

const live = process.argv.includes('--live');
const historyOnly = process.argv.includes('--history-only');
const recovery = ['body','references','legacy','grounds'].find(name=>process.argv.includes('--recovery='+name)) || '';
const bureau = '샘플', number = recovery==='body' ? '1020220029540' : recovery==='references' ? '1020250048312'
  : recovery==='grounds' ? '1020240178680' : historyOnly || recovery==='legacy' ? '1020240008919' : '1020200093844';
const first = '952025071682793', last = '952026056648249';
const sampleDocs = ['US20090178295','US20110203131','WO2018015214'];
const dates = ['2025-07-01','2026-01-05','2026-11-01','2025-07-29'];
const log = (...items) => console.log('[notice-sample]', ...items);
const hash = data => createHash('sha256').update(data).digest('hex').slice(0,16);
const clean = s => String(s || '').replace(/[^A-Za-z0-9_.-]/g,'').slice(0,36);
const reviewCategory = reason => ['통지서 PDF','인용번호','발췌','명확하지','ChatGPT','OpenAI','납품 문헌']
  .find(text=>reason.includes(text)) || 'unknown';
const ids = s => [...new Set(s.match(/\d[\d,/-]{4,}\d/g) || [])].slice(0,24);
const books = ['getBibliographyDetailInfoSearch','bibliographicInfo','rejectDecisionInfo','additionRejectInfo','examineResultInfo'];
const cache = new Map(), models = new Map();
let pdfFallback=false;
let recoveredPdf;
const env = process.env;

// Artificial references only. Match the spelling in a notice against independently
// formatted delivery IDs, without embedding real citations in the fixture.
const legacyRefs=[
  ['공개특허공보 제10-2019-0001234호','KR20190001234A'],
  ['공고특허 제1994-0001420호','KR940001420B1'],
  ['일본 공개특허공보 특개평06-123456호','JPH6123456A'],
  ['중국 특허공개공보 123456789','CN123456789A'],
  ['등록실용신안공보 제20-0318818호','KR200318818Y1'],
  ['미국 특허공보 US 00123456','US123456A'],
];
function printedNumbers(text) {
  const compact=text.toUpperCase().replace(/[\s,/.-]/g,'');
  return sampleDocs.filter(doc=>compact.includes(doc));
}

async function checkPdf(sendNumber) {
  const url = new URL('https://plus.kipris.or.kr/openapi/rest/IntermediateDocumentOPService/pdfInfoV2');
  url.searchParams.set('applicationNumber',number);
  url.searchParams.set('sendNumber',sendNumber);
  const meta=await vendor('pdfInfoV2',url);
  if (recovery) cache.set('pdfInfoV2',meta);
  const {bytes}=meta;
  const xml = new XMLParser({parseTagValue:false}).parse(bytes.toString());
  const info = [xml.response?.body?.items?.pdfInfoV2].flat().find(row =>
    row?.applicationNumber?.replace(/\D/g,'')===number && row.sendNumber?.replace(/\D/g,'')===sendNumber);
  if (recovery && !info?.filePath) { log('No matching PDF metadata'); return; }
  const file = new URL(info.filePath.replace(/^http:/,'https:'));
  assert(file.origin==='https://plus.kipris.or.kr' && !file.username && !file.password &&
    file.pathname==='/openapi/fileToss.jsp' && file.searchParams.has('arg'));
  const res = await fetch(file,{redirect:'error',signal:AbortSignal.timeout(20000)});
  const pdf = Buffer.from(await res.arrayBuffer());
  assert(res.ok && pdf.toString('ascii',0,5)==='%PDF-');
  if (!recovery) log('PDF',sendNumber,pdf.length,hash(pdf));
  const {extractText} = await import('unpdf');
  const {text,totalPages} = await extractText(new Uint8Array(pdf),{mergePages:true});
  const compact = text.replace(/\s/g,'');
  const digits = text.replace(/\D/g,'');
  if (recovery) {
    assert(digits.includes(number) && digits.includes(sendNumber));
    recoveredPdf={url:file.href,bytes:pdf};
    log('verified PDF',totalPages,'pages');
    return;
  }
  const present = printedNumbers(text);
  log('PDF text',sendNumber,totalPages,'pages',text.length,'application',digits.includes(number),
    'dispatch',digits.includes(sendNumber),'docs',present.join(','),'novelty basis',/29조제?1항/.test(compact));
  assert(digits.includes(number) && digits.includes(sendNumber));
  assert.deepEqual(present,sampleDocs);
  assert.equal(/29조제?1항/.test(compact),sendNumber===first);
  if (sendNumber===first) {
    const section=compact.split('29조제1항').pop().split('29조제2항')[0];
    assert(section.includes('인용발명1') && section.includes('동일') && !/인용발명[23]/.test(section));
  }
}

function offline(op, body) {
  const xml = data => '<response><header><resultCode>00</resultCode></header><body><items>' + data + '</items></body></response>';
  const ref = n => ['미국 특허출원공개공보 US2009/0178295호','미국 특허출원공개공보 US2011/0203131호','국제공개공보 WO2018/015214'][n-1];
  const title = n => '인용발명 ' + n + ' : ' + ref(n);
  const novelty = '인용발명 1과 동일하여 신규성이 없습니다.';
  if (op === 'responses') {
    const {reasons} = JSON.parse(JSON.parse(body).input);
    const findings = [1,2,3].map(n => ({
      kind:'patent', label:'인용발명 ' + n, name:ref(n), evidence:title(n),
      novelty:n===1 && reasons.includes(novelty), noveltyEvidence:n===1 && reasons.includes(novelty) ? novelty : '',
    }));
    return JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',
      text:JSON.stringify({kind:'cited',evidence:'',findings})}]}]});
  }
  const application = '<applicationNumber>' + number + '</applicationNumber>';
  if (op===books[0]) return xml('<item><biblioSummaryInfo>' + application +
    '<openNumber>1020220014141</openNumber><openDate>20220204</openDate></biblioSummaryInfo><legalStatusInfo><documentName>출원서</documentName></legalStatusInfo></item>');
  if (recovery==='body' && op!=='bibliographicInfo') return xml('');
  if (recovery==='legacy' || recovery==='grounds') {
    const both=recovery==='grounds';
    const old=legacyRefs.slice(0,both ? 2 : 6).map(([name])=>name);
    const fields={
      bibliographicInfo:'<sendDate>20261119</sendDate>',
      rejectDecisionInfo:'<rejectionContentDetail>'+old.map((v,i)=>'인용발명 '+(i+1)+' : '+v).join('\n')+
        (both ? '\n청구항 1은 인용발명 1과 동일하여 특허법 제29조 제1항에 해당합니다.' : '')+
        '\n인용발명 1 내지 '+old.length+'로부터 쉽게 발명할 수 있어 특허법 제29조 제2항에 해당합니다.</rejectionContentDetail><attachmentfileContent>'+
        old.map((v,i)=>'첨부 '+(i+1)+' '+v+' 1부.').join('\n')+'</attachmentfileContent>',
      examineResultInfo:'<refusalLawTabularstatement>'+(both ? '특허법 제29조 제1항, ' : '')+
        '특허법 제29조 제2항</refusalLawTabularstatement>',additionRejectInfo:'',
    };
    return xml('<'+op+'>'+application+'<sendNumber>'+last+'</sendNumber>'+fields[op]+'</'+op+'>');
  }
  if (recovery==='references') {
    const paper='Park, J., Sample Journal 5(2): p. 1-9 (2020.03.01.)';
    const fields={
      bibliographicInfo:'<sendDate>20260623</sendDate>',
      rejectDecisionInfo:'<rejectionContentDetail>'+[1,2,3].map(title).join('\n')+'\n인용발명 4 : '+paper+
        '\n인용발명 1 내지 4로부터 쉽게 발명할 수 있습니다.</rejectionContentDetail><attachmentfileContent>'+
        [...[1,2,3].map(ref),paper].map((s,i)=>'첨부 '+(i+1)+' '+s+(i===3 ? ' 끝.' : ' 1부.')).join('\n')+'</attachmentfileContent>',
      examineResultInfo:'<refusalLawTabularstatement>제29조 제2항</refusalLawTabularstatement>',additionRejectInfo:'',
    };
    return xml('<'+op+'>'+application+'<sendNumber>'+last+'</sendNumber>'+fields[op]+'</'+op+'>');
  }
  return xml([last,first].map(id => {
    const one = id===first;
    const fields = {
      bibliographicInfo:'<sendDate>' + (one ? '20250729' : '20260623') + '</sendDate>',
      rejectDecisionInfo:'<rejectionContentDetail>' + (one ? novelty : '') + [1,2,3].map(title).join('\n') +
        '</rejectionContentDetail><attachmentfileContent>' + [1,2,3].map(ref).join('\n') + '</attachmentfileContent>',
      examineResultInfo:'<refusalLawTabularstatement>특허법 ' + (one ? '제29조 제1항, ' : '') + '제29조 제2항</refusalLawTabularstatement>',
      additionRejectInfo:'',
    };
    return '<' + op + '>' + application + '<sendNumber>' + id + '</sendNumber>' + fields[op] + '</' + op + '>';
  }).join(''));
}

// Show only the shape of the public dispatch timeline. The digest ties the two indexes together.
function historyTrace(op,bytes) {
  const list=v=>[v ?? []].flat();
  const body=new XMLParser({parseTagValue:false}).parse(bytes.toString()).response?.body;
  const data=body?.items ?? body;
  const item=list(data?.item ?? data)[0];
  const legal=op===books[0];
  const rows=legal ? list(item?.legalStatusInfoArray?.legalStatusInfo ?? item?.legalStatusInfo)
    : list(data?.bibliographicInfo ?? item?.bibliographicInfo);
  const events=rows.flatMap(r=>{
    const kind=legal ? /의견제출통지서/.test(r.documentName) ? 'notice' : /거절결정서/.test(r.documentName)
      ? 'refusal' : /(?:등록|특허)결정서/.test(r.documentName) ? 'grant' : '' : 'notice';
    if (!kind) return [];
    const id=String((legal ? r.receiptNumber : r.sendNumber) ?? '').replace(/[\s-]/g,'');
    const date=String((legal ? r.receiptDate : r.sendDate) ?? '').replace(/\D/g,'').slice(0,8);
    return [[kind,hash(id),/^\d{10,20}$/.test(id),date]];
  });
  log('history',op,'rows',rows.length,'dispatches',JSON.stringify(events));
}

// Keep real credentials on the client side of the test runner. Never log vendor URLs or response bodies.
async function vendor(op,url,body) {
  const model = op==='responses';
  let bytes, status = 200;
  if (live) {
    const headers = {};
    if (model) {
      headers.Authorization = 'Bearer ' + env.OPENAI_API_KEY;
      headers['Content-Type'] = 'application/json';
    } else {
      url.searchParams.set(op===books[0] ? 'ServiceKey' : 'accessKey',
        op===books[0] ? env.KIPRIS_SERVICE_KEY || env.KIPRIS_API_KEY : env.KIPRIS_API_KEY);
    }
    const res = await fetch(url,{method:model ? 'POST' : 'GET',headers,body,redirect:'error',
      signal:AbortSignal.timeout(model ? 64_000 : books.slice(0,2).includes(op) ? 39_500 : 19_500)});
    status = res.status;
    bytes = Buffer.from(await res.arrayBuffer());
  } else bytes = Buffer.from(offline(op,body));
  if (model) {
    const result = JSON.parse(bytes.toString());
    log(op,status,clean(result.model),clean(result.status),clean(result.error?.code || result.error?.type),
      'tokens',result.usage?.total_tokens ?? 0,'input',hash(JSON.parse(body).input));
    const part = result.output?.find(item => item.type==='message')?.content?.[0];
    if (result.status==='completed' && part?.type==='output_text') {
      const result = JSON.parse(part.text);
      models.set(hash(JSON.parse(body).input),result);
      const input=JSON.parse(JSON.parse(body).input);
      const compact=s=>s.normalize('NFKC').replace(/\s/g,'').toLowerCase();
      const source=compact([input.laws,input.reasons,input.attachments].join('\n'));
      log('model evidence',clean(result.kind),JSON.stringify(result.findings.map(f =>
        [f.label.match(/\d+/)?.[0],recovery ? clean(f.kind) : f.name.replace(/[^A-Z0-9가-힣., /-]/g,'').slice(0,58),f.novelty,
          source.includes(compact(f.evidence)),compact(f.evidence).includes(compact(f.name)),
          compact(f.evidence).includes(compact(f.label)),source.includes(compact(f.noveltyEvidence)),
          f.noveltyEvidence.length,compact(f.noveltyEvidence).includes(compact(f.label)),
          /동일|신규성|29조제?1항/.test(compact(f.noveltyEvidence))])));
    }
  } else {
    const code = bytes.toString('ascii',0,1000).match(/<resultCode>\s*([A-Za-z0-9_-]+)/)?.[1];
    if (recovery) {
      log(op,status,code || '-',bytes.length);
      if (op===books[0]) {
        const xml=new XMLParser({parseTagValue:false}).parse(bytes.toString());
        const data=xml.response?.body?.items ?? xml.response?.body;
        const item=[data?.item ?? data].flat()[0];
        const summary=[item?.biblioSummaryInfoArray?.biblioSummaryInfo ?? item?.biblioSummaryInfo].flat()[0];
        assert.equal(summary?.applicationNumber?.replace(/\D/g,''),number);
        assert.match(summary?.openNumber?.replace(/\D/g,'') || '',/^10\d{11}$/);
        assert.match(summary?.openDate?.replace(/\D/g,'') || '',/^\d{8}$/);
        assert(summary.openDate.replace(/\D/g,'')<=new Date().toISOString().slice(0,10).replaceAll('-',''));
        log('publication verified');
      }
    } else log(op,status,code || '-',bytes.length,hash(bytes));
    if (historyOnly && status===200) historyTrace(op,bytes);
  }
  return {bytes,status,headers:{'Content-Type':model ? 'application/json' : 'application/xml'}};
}

const callTimes=[];
let rejectNext=false;
let pendingHistory=false;
let familyOffline=false;
let missingHistory=false;
let laterGrant=false;
let dispatchFailures=0;
async function outbound(req) {
  try {
    const url = new URL(req.url);
    if (recoveredPdf && url.href===recoveredPdf.url && req.method==='GET')
      return new Response(recoveredPdf.bytes,{headers:{'Content-Type':'application/pdf'}});
    const model = req.method==='POST' && url.href==='https://api.openai.com/v1/responses';
    const op = model ? 'responses' : url.pathname.split('/').pop();
    // This fixture isolates the history and notice services. Never send its
    // artificial citation pairs to a live family endpoint.
    if (req.method==='GET' && url.origin==='https://plus.kipris.or.kr' &&
        ['familyInfoSearchDOCPubNumber','familyInfo','patentFamilyInfo','openNumberSearchInfo','registrationNumberSearchInfo'].includes(op))
      return familyOffline ? new Response(null,{status:502}) :
        new Response('<response><header><resultCode>00</resultCode></header><body><items/></body></response>');
    if (historyOnly) assert(books.slice(0,2).includes(op));
    let body, key = op;
    if (model) {
      body = await req.text();
      const payload = JSON.parse(body);
      assert.equal(payload.store,false);
      assert.equal(payload.text.format.name,'notice_evidence');
      assert.deepEqual(Object.keys(JSON.parse(payload.input)).sort(),['attachments','laws','reasons']);
      key += hash(body);
      if (!cache.has(key)) assert([...cache.keys()].filter(k=>k.startsWith(op)).length<2);
    } else {
      assert(req.method==='GET' && url.origin==='https://plus.kipris.or.kr' && (books.includes(op) || recovery && op==='pdfInfoV2'));
      assert.equal(url.searchParams.get('applicationNumber'),number);
      if (recovery && pdfFallback && [books[2],books[3]].includes(op))
        return new Response('<response><header><resultCode>00</resultCode></header><body><items/></body></response>');
      if (!live) {
        callTimes.push(performance.now());
        if (missingHistory && op===books[0]) return new Response(offline(op).replace(/<legalStatusInfo>.*?<\/legalStatusInfo>/,''));
        if (laterGrant && op===books[0]) return new Response(offline(op).replace('</item>',
          '<legalStatusInfo><documentName>특허등록결정서</documentName><commonCodeName>발송</commonCodeName>'+
          '<receiptDate>20261102</receiptDate><receiptNumber>999999900000001</receiptNumber></legalStatusInfo></item>'));
        if (dispatchFailures && op==='bibliographicInfo') {
          dispatchFailures--;
          return new Response(null,{status:503});
        }
        if (pendingHistory && op==='bibliographicInfo')
          return new Response('<response><header><resultCode>00</resultCode></header><body><items/></body></response>');
        if (rejectNext) {
          rejectNext=false;
          return new Response(null,{status:429});
        }
      }
    }
    // Let the isolated history check exercise a real second read on transient failure.
    if (historyOnly || !cache.has(key)) cache.set(key,vendor(op,url,body));
    const {bytes,status,headers} = await cache.get(key);
    return new Response(bytes,{status,headers});
  } catch (error) {
    log('provider failure',clean(error.name),clean(error.cause?.code));
    return new Response(null,{status:502});
  }
}

// The deployed app always uses fictional histories in 샘플. Substitute only the sample data
// selector in an in-memory build. No runtime flag, database override or remotely callable test route.
async function start() {
  const worker = await build({
    write:false, bundle:true, platform:'browser', format:'esm', target:'es2022', tsconfig:'tsconfig.json',
    conditions:['workerd','worker','browser','import'],external:['cloudflare:workers','node:*'],
    stdin:{resolveDir:process.cwd(),contents:
      'import {GET,POST,PUT} from "./app/api/v1/[...path]/route.ts";' +
      'import {examinationHistory,examinationNotices} from "./app/lib/portal/kipris.ts";' +
      'import {paceNoticeCall} from "./app/lib/portal/notice-checks.ts";' +
      'import {noticeInterpreter} from "./app/lib/portal/notice-openai.ts";' +
      'export default {async fetch(r,env){const u=new URL(r.url);' +
      'if(u.hostname!=="localhost"||u.searchParams.get("bureau")!=="샘플")return new Response(null,{status:403});' +
      'if(u.pathname==="/api/v1/sample-sources"){' +
      'const number="' + number + '";' +
      (historyOnly
        ? 'try{return Response.json({events:await examinationHistory(number,s=>paceNoticeCall(env.DB,s))})}' +
          'catch(e){return Response.json({error:e.code||"UNKNOWN"})}'
        : 'const h=await examinationHistory(number);' +
          'const sources=await examinationNotices(number,h.filter(e=>e.kind==="notice"));' +
          'return Response.json(sources);') + '}' +
      'if(u.pathname==="/api/v1/sample-crosscheck"){await noticeInterpreter()(await r.json());return Response.json({});}' +
      'return ({GET,POST,PUT})[r.method](r)}};'},
    plugins:[{name:'sample-sources',setup(b){
      b.onResolve({filter:/^\.\/assessment-sample$/},args => args.importer.endsWith('assessments.ts')
        ? {path:'test-only',namespace:'fixed-sample'} : undefined);
      b.onLoad({filter:/.*/,namespace:'fixed-sample'},()=>({contents:
        'export const examples={sequence:true}; export function sampleHistory(){throw Error()}' +
        'export function isPracticeAssessment(c){if(c.demo || c.bureau!=="샘플")throw Error();return false;}'}));
    }}],
  });
  return new Miniflare({
    modules:true,script:worker.outputFiles[0].text,d1Databases:['DB'],compatibilityDate:'2026-05-15',
    compatibilityFlags:['nodejs_compat'],outboundService:outbound,bindings:{
      KIPRIS_API_KEY:'test-adapter',KIPRIS_SERVICE_KEY:'test-adapter',OPENAI_API_KEY:'test-adapter',
      OPENAI_MODEL:live && env.OPENAI_MODEL?.trim() || '',
    },
  });
}

function client(sandbox) {
  let cookie;
  return async (path,method='GET',body,expected=200) => {
    const url = new URL('/api/v1' + path,'http://localhost');
    url.searchParams.set('bureau',bureau);
    const headers = {'Content-Type':'application/json'};
    if (method!=='GET') headers['Idempotency-Key']=crypto.randomUUID();
    if (cookie) headers.Cookie=cookie;
    const res = await sandbox.dispatchFetch(url,{method,body:JSON.stringify(body),headers});
    if (res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0];
    if (res.status!==expected) log('sample API',path.split('/').pop(),res.status);
    assert.equal(res.status,expected);
    return res.json();
  };
}

// Run only with the offline adapter. No vendor traffic or persisted portal data.
async function checkBatch(db,worker,examiner,req,setDay) {
  const list='/stats/monthly?detail=notice-targets';
  const stats=async()=> (await worker('/stats/monthly')).noticeStats;
  const path='/requests/'+req.requestId+'/utilization?mode=after';
  const post=(item,expected)=>worker('/requests/'+item.requestId+'/utilization?mode=after&batch=1',
    'POST',{lastChecked:item.lastChecked},expected);
  const initial={requestId:req.requestId,lastChecked:''};
  await examiner(list,'GET',undefined,403);
  await examiner(list+'&retry=review','GET',undefined,403);
  await examiner(path+'&batch=1','POST',{lastChecked:''},403);
  await examiner(path+'&batch=1&retry=review','POST',{lastChecked:''},403);
  await worker(path+'&batch=1','POST',{},400);
  await setDay(dates[0]);
  pendingHistory=true;
  const before=callTimes.length;
  assert.deepEqual((await worker(list)).items,[{...initial,bureau,demo:false,applicationNumber:req.applicationNumber}]);
  assert.deepEqual(await post(initial),{outcome:'waiting'});
  assert.equal(callTimes.length-before,2);
  assert.equal((await stats()).waiting,1);
  assert.deepEqual(await post(initial),{outcome:'skipped'});
  const pending=(await worker(list)).items[0];
  assert.ok(pending.lastChecked);
  pendingHistory=false;
  const pair=await Promise.all([post(pending),post(pending)]);
  assert.deepEqual(pair.map(x=>x.outcome).sort(),['full','skipped']);
  assert.equal(callTimes.length-before,7);
  const combined=(await stats()).total;
  assert.deepEqual([combined.full,combined.fullMatch,combined.noInventive,combined.novelty,combined.primaryMatch],[1,1,0,1,1]);
  assert.equal((await stats()).waiting,0);
  assert.equal((await worker(list)).items.length,0);
  const fixed=(await examiner(path)).assessment;
  assert.deepEqual(await post({...initial,lastChecked:fixed.checked}),{outcome:'skipped'});
  assert.deepEqual(await worker(path+'&batch=1&retry=review','POST',{lastChecked:fixed.checked}),{outcome:'skipped'});
  assert.deepEqual((await examiner(path)).assessment,fixed);
  assert.equal(callTimes.length-before,7);

  // A partial history that dropped the first notice must not silently promote the second.
  const unresolved={...fixed,grade:'review',novelty:null,reason:'거절이유 본문 누락'};
  const legacy={...unresolved,reason:'거절이유 본문이 없어 원문 확인이 필요합니다.'};
  await db.prepare("UPDATE portal_utilization SET assessment=? WHERE request_id=? AND mode='after'")
    .bind(JSON.stringify(legacy),req.requestId).run();
  assert.equal((await examiner(path)).assessment.grade,'awaiting');
  assert.equal((await stats()).awaiting,1);
  assert.equal(callTimes.length-before,7);
  await db.prepare("UPDATE portal_utilization SET assessment=? WHERE request_id=? AND mode='after'")
    .bind(JSON.stringify(unresolved),req.requestId).run();
  const retry=()=>worker(path+'&batch=1&retry=review','POST',{lastChecked:fixed.checked});
  assert.equal((await stats()).retryable,1);
  await setDay(dates[1]);
  const failureCase=await worker(path+'&batch=1&retry=review','POST',{lastChecked:fixed.checked},502);
  assert.equal(failureCase.code,'NOTICE_RECHECK_FAILED');
  assert.deepEqual((await examiner(path)).assessment,unresolved);
  await setDay(dates[0]);
  const results=await Promise.all([retry(),retry()]);
  assert.deepEqual(results.map(r=>r.outcome).sort(),['full','skipped']);
  assert.equal((await stats()).retryable,0);
  const rechecked=(await examiner(path)).assessment;
  assert.equal(rechecked.selected[0],first);

  // A second temporary failure leaves a confirmed grade untouched. A successful retry
  // does not repeat the first read, and every read reserves a fresh slot.
  dispatchFailures=2;
  const original=callTimes.length;
  assert.equal((await examiner(path,'POST',{},502)).code,'NOTICE_SERVER');
  assert.equal(callTimes.length-original,3);
  assert.deepEqual((await examiner(path)).assessment,rechecked);
  assert.equal((await stats()).total.full,1);
  assert.equal((await worker(list)).items.length,0);
  dispatchFailures=1;
  assert.equal((await examiner(path,'POST',{})).assessment.grade,'full');
  assert.equal(callTimes.length-original,3+6);
  const afterRetries=callTimes.length;

  // A manually confirmed last decision must remain protected even with no post-request event.
  await setDay(dates[2]);
  await examiner(path,'POST',{});
  const manual=(await examiner(path.replace('after','latest'),'POST',{})).assessment;
  assert.equal(manual.grade,'full');
  assert.equal((await stats()).total.started,0);
  assert.equal((await stats()).waiting,0);
  assert.deepEqual(await post({...initial,lastChecked:manual.checked}),{outcome:'skipped'});
  assert.equal(callTimes.length-afterRetries,7);

  // A failed manual refresh must not erase a saved result or change the batch selection.
  const saved=await examiner(path);
  missingHistory=true;
  const failure=await examiner(path,'POST',{},502);
  missingHistory=false;
  assert.equal(failure.code,'HISTORY_MISSING');
  assert.ok(failure.requestId && !failure.error.includes(number));
  assert.deepEqual(await examiner(path),saved);
  assert.deepEqual(await examiner(path.replace('after','latest')),{assessment:manual,stale:false});
  assert.equal((await worker(list)).items.length,0);

  // Both notices predate the request. The only new dispatch is a registration decision.
  laterGrant=true;
  const calls=callTimes.length;
  const {assessment:grant}=await examiner(path,'POST',{});
  laterGrant=false;
  assert.deepEqual(grant.history.map(e=>e.kind),['notice','notice','grant']);
  assert.deepEqual([grant.grade,grant.selected,grant.notices,grant.novelty],['full',['999999900000001'],[],false]);
  assert.deepEqual(grant.models.map(m=>m.grade),['full','full']);
  const granted=await stats();
  for (const row of [granted.total,...granted.models])
    assert.deepEqual([row.full,row.directGrant,row.unresolved,row.novelty,row.primaryMatch],[1,1,0,0,0]);
  assert.deepEqual(await examiner(path),{assessment:grant,stale:false});
  assert.deepEqual(await examiner(path.replace('after','latest')),{assessment:manual,stale:false});
  assert.deepEqual(await post({...initial,lastChecked:grant.checked}),{outcome:'skipped'});
  assert.equal(callTimes.length-calls,2);
  log('PASS grant after two earlier notices, no notice content fetched, both model scores full');

  // Different requests sharing the sample application exercise keyset pagination and shared pacing.
  await db.batch([
    db.prepare(`WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<103)
      INSERT INTO portal_requests SELECT printf('batch-%03d',i),owner,bureau,division,number,title,cpc,claim_id||i,
      claims,reference_date,notes,targets,policy,'2025-07-01T01:00:00Z',NULL FROM portal_requests,seq WHERE id=? AND bureau=?`)
      .bind(req.requestId,bureau),
    db.prepare(`INSERT INTO portal_jobs(id,request_id,model,state,result_id,version)
      SELECT id,id,'chatgpt','delivered',id,1 FROM portal_requests WHERE id LIKE 'batch-%' AND bureau=?`).bind(bureau),
    db.prepare(`INSERT INTO portal_results
      SELECT id,id,1,owner,created,created,'','','','' FROM portal_requests WHERE id LIKE 'batch-%' AND bureau=?`).bind(bureau),
  ]);
  const a=await worker(list);
  assert.equal(a.items.length,100);
  assert.equal((await worker(list+'&month=2020-05')).items.length,0);
  assert.equal((await worker(list+'&model=claude')).items.length,0);
  rejectNext=true;
  assert.equal((await post(a.items[0],429)).code,'KIPRIS_RATE_LIMIT');
  assert.equal((await worker(list)).items[0].lastChecked,'');
  callTimes.length=0;
  await Promise.all(a.items.slice(0,18).map(async item=>assert.deepEqual(await post(item),{outcome:'none'})));
  const b=await worker(list+'&cursor='+a.cursor);
  assert.equal(b.items.length,3);
  assert.equal(b.cursor,'');
  assert.equal((await stats()).total.none,18);
  assert.equal(callTimes.length,90);
  const peak=Math.max(...callTimes.map(t=>callTimes.filter(x=>x>=t && x<t+1000).length));
  assert(peak<=50,'KIPRIS calls per rolling second: '+peak);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM portal_notice_checks').first()).n,0);
  log('PASS concurrent batch, paging, confirmed grades, 429 recovery, 90 simulated KIPRIS calls, peak/s',peak);
}

async function run(sandbox) {
  const examiner=client(sandbox), worker=client(sandbox);
  await examiner('/auth/login','POST',{sampleRole:'examiner'});
  if (historyOnly) {
    await examiner('/requests'); // Initialize the temporary D1, including the shared rate limit.
    const {events,error}=await examiner('/sample-sources');
    if (error) {
      log('history error',clean(error));
      throw Error('History check failed');
    }
    assert.deepEqual([...cache.keys()],books.slice(0,2));
    assert.ok(events.some(e=>e.kind==='notice'),'Missing notice from the public sample');
    assert.equal(new Set(events.map(e=>e.sendNumber)).size,events.length);
    log('PASS history',live ? 'live' : 'offline',JSON.stringify(events.map(e=>[e.kind,e.date])));
    return;
  }
  await worker('/auth/login','POST',{sampleRole:'frontier'});
  const sources=(await examiner('/sample-sources')).sort((a,b)=>a.event.date.localeCompare(b.event.date));
  if (recovery) {
    assert.ok(sources.length);
    const s=sources.at(-1);
    if (recovery==='legacy' || recovery==='grounds') {
      log('history and dispatch lookup succeeded',sources.length);
      for (const source of sources) {
        const grounds=(source.laws+'\n'+source.reasons).replace(/\s/g,'');
        log('article flags',/29조제?1항/.test(grounds),/29조제?2항/.test(grounds));
      }
    }
    log('source lengths',s.laws.length,s.reasons.length,s.attachments.length);
    if (live) await checkPdf(s.event.sendNumber);
  } else for (const s of sources) {
    log('dispatch',s.event.sendNumber,s.event.date,'body length',s.reasons.length,
      'attachments',ids(s.attachments).join(','),'body ids',ids(s.reasons).join(','),
      'articles',s.laws.replace(/\s/g,'').match(/\d+조(?:제?\d+항)?/g)?.join(',') || '-');
  }
  if (!recovery) assert.deepEqual(sources.map(s=>[s.event.sendNumber,s.event.date]),[[first,'2025-07-29'],[last,'2026-06-23']]);
  const printed = sources.map(s=>printedNumbers(s.attachments + '\n' + s.reasons));
  if (!recovery) log('printed numbers',JSON.stringify(printed));
  const delivered = sampleDocs;
  if (!recovery) log('synthetic submission',delivered.join(','));
  if (live && !recovery) for (const send of [first,last]) await checkPdf(send);
  const lookup=await examiner('/applications/lookup','POST',{applicationNumber:number});
  const req=await examiner('/requests','POST',{lookupId:lookup.lookupId,
    claimSetId:lookup.claimSets.find(s=>s.source==='publication').claimSetId});
  assert.equal(req.bureau,bureau);
  assert.equal(req.applicationNumber.replaceAll('-',''),number);
  const db=await sandbox.getD1Database('DB');
  const path='/requests/'+req.requestId+'/utilization?mode=';
  const payload=(job,refs)=>({model:job.model,claimSetId:job.claimSetId,
    citations:refs.map((documentNumber,index)=>({rank:index+1,kind:'patent',documentNumber}))});
  for (const [i,job] of req.jobs.entries()) {
    const base='/jobs/'+job.jobId;
    const {leaseId}=await worker(base+'/claim','POST',{});
    const delivery=payload(job,i || recovery ? [] : delivered);
    await worker(base+'/results','POST',{leaseId,payload:delivery});
  }
  const setDay=async requested=>{
    const time=requested+'T01:00:00Z';
    const changed=await db.prepare('UPDATE portal_requests SET created=? WHERE id=? AND bureau=?').bind(time,req.requestId,bureau).run();
    assert.equal(changed.meta.changes,1);
    await db.prepare('UPDATE portal_results SET delivered=?, searched=? WHERE job_id IN (SELECT id FROM portal_jobs WHERE request_id=?)')
      .bind(requested+'T03:00:00Z',requested+'T02:00:00Z',req.requestId).run();
  };
  if (recovery) {
    const latest=sources.at(-1);
    const start=recovery==='legacy' ? sources[0] : recovery==='grounds'
      ? sources.find(s=>s.event.date.endsWith('-11-19')) : latest;
    assert.ok(start);
    const day=new Date(Date.parse(start.event.date)-86400000).toISOString().slice(0,10);
    await setDay(day);
    let references,initial;
    for (const mode of ['after','latest']) {
      const {assessment:a}=await examiner(path+mode,'POST',{});
      const n=a.notices[0];
      log('recovery',recovery,mode,a.grade,n.method,n.findings.map(f=>f.kind).join(','),n.inventiveStep);
      if (a.grade==='review') log('reason category',reviewCategory(a.reason));
      assert.equal(n.event.sendNumber,(mode==='after' ? start : latest).event.sendNumber);
      if (recovery==='legacy' || recovery==='grounds') {
        if (mode==='after') initial=a;
        log('findings',mode,a.total,'novelty references',n.findings.filter(f=>f.novelty).length);
        assert.deepEqual(await examiner(path+mode),{assessment:a,stale:false});
        assert.equal(n.kind,'cited');
        assert.equal(n.inventiveStep,true);
        if (recovery==='legacy') assert.equal(a.total,6);
        if (recovery==='grounds' && mode==='after') assert(n.findings.some(f=>f.novelty));
      }
      if (recovery==='body' && !latest.reasons && !recoveredPdf) {
        assert.equal(a.grade,'awaiting');
        assert.equal(a.novelty,null);
      } else if (recovery==='references') {
        assert.equal(a.total,4);
        assert.equal(n.findings.filter(f=>f.kind==='npl').length,1);
        assert.equal(n.inventiveStep,true);
        assert.equal(a.grade,'none');
        references=n.findings;
      }
    }
    if (initial) {
      const docs=initial.notices[0].findings;
      const numbers=live ? docs.map(f=>{
        assert.equal(f.kind,'patent');
        if (/^KR19\d{9}B$/.test(f.key)) return f.key.replace('KR19','KR')+'1';
        if (/^KR20\d{7}Y$/.test(f.key)) return f.key+'1';
        return f.key;
      }) : legacyRefs.slice(0,docs.length).map(([,num])=>num);
      for (const [i,job] of req.jobs.entries()) {
        const selected=numbers.filter((_,j)=>j%req.jobs.length===i);
        if (selected.length) await worker('/results/'+job.jobId,'PUT',{version:1,payload:payload(job,selected)});
      }
      await setDay(day);
      for (const mode of ['after','latest']) {
        const {assessment:a}=await examiner(path+mode,'POST',{});
        if (a.selected[0]===initial.selected[0]) {
          log('synthetic coverage',mode,a.grade,a.matched+'/'+a.total,'novelty',a.novelty);
          assert.deepEqual([a.grade,a.matched],['full',initial.total]);
          if (recovery==='grounds') assert.equal(a.novelty,true);
        }
      }
      // Simulate the pre-inventiveStep schema in this temporary sample only.
      // Check the real manual action without modifying grades or calling the model again.
      const before=(await examiner(path+'after')).assessment;
      const calls=models.size;
      await db.prepare("UPDATE portal_utilization SET assessment=json_remove(assessment,'$.notices[0].inventiveStep') WHERE request_id=?")
        .bind(req.requestId).run();
      const missing='/stats/monthly?detail=notice-cases&reason=basis';
      const targets=(await worker(missing)).items;
      assert.equal(targets.length,1);
      assert.equal(targets[0].requestId,req.requestId);
      assert.equal((await worker('/stats/monthly?detail=notice-targets&retry=review')).items.length,0);
      assert.deepEqual(await worker(path+'after&basis=1','POST',{checked:targets[0].checked}),{inventiveStep:true});
      assert.deepEqual((await examiner(path+'after')).assessment,before);
      assert.equal(models.size,calls);
      assert.equal((await worker(missing)).items.length,0);
      const counts=(await worker('/stats/monthly')).noticeStats.total;
      assert.deepEqual([counts.fullMatch,counts.noInventive,counts.novelty,counts.primaryMatch],
        [1,0,Number(before.novelty),1]);
      log('PASS manual ground repair','full match',counts.fullMatch,'novelty',counts.novelty,'primary',counts.primaryMatch);
    }
    if (references) {
      // Construct two artificial deliveries from the public notice, only in the temporary DB.
      // No user results or citation identifiers are printed or sent to the interpreter.
      const paper=references.find(f=>f.kind==='npl');
      assert.equal(paper.label.match(/\d+/)?.[0],'4');
      assert.ok(paper.key.startsWith('npl:journal/'));
      const patents=references.filter(f=>f.kind==='patent').map(f=>f.key);
      const [primary,secondary]=req.jobs;
      const journal=payload(secondary,[]);
      journal.citations.push({kind:'npl',rank:1,title:'실습 논문',...(live ? {bibliography:paper.name} :
        {authors:'Park, J.',publication:'Sample Journal',publicationDate:'2020',volume:'Vol. 5',issue:'No. 2',pages:'pp. 1-9'})});
      for (const [job,delivery,grade,count] of [[secondary,journal,'partial',1],[primary,payload(primary,patents),'full',4]]) {
        await worker('/results/'+job.jobId,'PUT',{version:1,payload:delivery});
        await setDay(day);
        for (const mode of ['after','latest']) {
          const {assessment:a}=await examiner(path+mode,'POST',{});
          assert.deepEqual([a.grade,a.matched,a.total,a.novelty],[grade,count,4,false]);
          assert.deepEqual(a.models.map(m=>m.matched),[count-1,1]);
          assert.deepEqual(await examiner(path+mode),{assessment:a,stale:false});
          log('synthetic coverage',mode,a.grade,a.matched+'/'+a.total);
        }
      }
    }
    if (recovery==='references' && recoveredPdf) {
      // Exercise the Worker PDF path with a real notice and artificially absent XML text.
      pdfFallback=true;
      const {assessment:a}=await examiner(path+'after','POST',{});
      log('PDF fallback',a.notices[0].source,a.notices[0].method,a.total,a.grade==='review' ? reviewCategory(a.reason) : 'ok');
      assert.equal(a.notices[0].source,'pdf');
      assert.deepEqual([a.grade,a.matched,a.total],['full',4,4]);
      assert.deepEqual(a.notices[0].findings.map(f=>f.key).sort(),references.map(f=>f.key).sort());
    }
    log('PASS recovery',recovery);
    return;
  }
  if (!live) await checkBatch(db,worker,examiner,req,setDay);
  const checks=[];
  for (const requested of dates) {
    await setDay(requested);
    const modes=[];
    for (const mode of ['after','latest']) {
      const {assessment:a}=await examiner(path+mode,'POST',{});
      assert.equal(a.requested,requested);
      assert.equal(a.mode,mode);
      assert(!a.sample && !a.outstanding);
      log(requested,mode,a.selected[0] || '-',a.grade,a.matched+'/'+a.total,'novelty',a.novelty);
      if (!checks.length && mode==='after') for (const n of a.notices) {
        log('analysis',n.event.sendNumber,n.method,n.kind,JSON.stringify(n.findings.map(f=>[clean(f.key),f.novelty])));
      }
      modes.push(a);
    }
    for (const a of modes) assert.deepEqual(await examiner(path+a.mode),{assessment:a,stale:false});
    checks.push(modes);
  }
  for (const source of sources) {
    const {laws,reasons,attachments}=source;
    const input=JSON.stringify({laws,reasons,attachments});
    if (!models.has(hash(input)) && reasons && [...cache.keys()].filter(k=>k.startsWith('responses')).length<2) {
      log('supplementary model check',source.event.sendNumber);
      await examiner('/sample-crosscheck','POST',source);
    }
  }
  assert.equal(models.size,2);
  assert.deepEqual(checks.map(([a,b])=>[a.selected,b.selected]),[
    [[first,last],[last]],[[last],[last]],[[],[last]],[[],[last]],
  ]);
  assert.equal(checks[3][0].grade,'review');
  if (!checks[2][0].history.some(event=>event.date>dates[2])) assert.equal(checks[2][0].grade,'pending');
  for (const pair of checks) for (const result of pair) {
    if (!result.selected.length) continue;
    assert(['partial','none','full'].includes(result.grade));
    const initial=result.selected[0]===first;
    assert.deepEqual([result.grade,result.matched,result.total,result.novelty],['full',3,3,initial]);
    assert.deepEqual(result.notices.map(n=>n.event.sendNumber),result.selected);
    const fields=({grade,matched,total,novelty})=>({grade,matched,total,novelty});
    assert.deepEqual(fields(result),fields(result.notices[0]));
    if (result.selected[0]===last) assert.deepEqual(fields(result),fields(checks[0][0].notices[1]));
  }
  for (const [i,n] of checks[0][0].notices.entries()) {
    assert.deepEqual(printed[i],sampleDocs);
    assert.deepEqual(n.findings.map(f=>[f.key.replace(/[AB]\d?$/,''),f.novelty]).sort(),
      sampleDocs.map((doc,k)=>[doc,i===0 && k===0]).sort());
  }
  let version=1;
  const job=req.jobs[0];
  const revisions=[[delivered[0]],[delivered[1]],['KR19990000001A']];
  for (const refs of revisions) {
    const edit=await worker('/results/'+job.jobId,'PUT',{version,payload:payload(job,refs)});
    version=edit.version;
    await setDay(dates[0]);
    for (const mode of ['after','latest']) {
      assert.deepEqual(await examiner(path+mode),{stale:true,assessment:null});
      const {assessment:a}=await examiner(path+mode,'POST',{});
      log('revised',mode,refs[0],a.grade,a.matched+'/'+a.total,'novelty',a.novelty);
      const hit=delivered.includes(refs[0]);
      assert.equal(a.grade,hit ? 'partial' : 'none');
      assert.equal(a.matched,Number(hit));
      assert.equal(a.novelty,mode==='after' && refs[0]===delivered[0]);
      assert.deepEqual(await examiner(path+mode),{assessment:a,stale:false});
    }
  }
  if (!live) {
    // Simulate an older unmatched decision and a family product outage.
    await db.prepare("UPDATE portal_utilization SET assessment=json_remove(assessment,'$.family') WHERE mode='after' AND request_id=?")
      .bind(req.requestId).run();
    await db.prepare('DELETE FROM portal_family_cache').run();
    const saved=await examiner(path+'after');
    const before=callTimes.length;
    const again=status=>worker(path+'after&batch=1&retry=family','POST',{lastChecked:saved.assessment.checked},status);
    familyOffline=true;
    assert.equal((await again(502)).code,'FAMILY_LOOKUP_FAILED');
    assert.deepEqual(await examiner(path+'after'),saved);
    familyOffline=false;
    assert.equal((await again(200)).outcome,'none');
    assert.equal((await again(200)).outcome,'skipped');
    assert.equal(callTimes.length,before);
    log('PASS failed family check preserves old decision. Retry reuses the stored notice.');
  }
  log('PASS',live ? 'live' : 'offline',(checks.length+revisions.length)*2,'mode checks and readbacks');
}

async function main() {
  log(live ? 'live' : 'offline',bureau,number);
  if (live) for (const k of historyOnly ? ['KIPRIS_API_KEY'] : ['KIPRIS_API_KEY','OPENAI_API_KEY']) if (!env[k]?.trim()) {
    log('Missing binding',k);
    throw Error('Missing binding');
  }
  const sandbox=await start();
  try {await run(sandbox);} finally {await sandbox.dispose();}
}
if (live) {
  try {await main();} catch (error) {
    log('FAILED',clean(error.name),clean(error.code),error.stack?.match(/test-notice-sample\.mjs:\d+/)?.[0] || '');
    process.exitCode=1;
  }
} else await main();
