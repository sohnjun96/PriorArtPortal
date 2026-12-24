// Isolated /샘플 integration check. Only --live contacts the two providers.
// The Worker, D1, test adapter and response cache live only in this process.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { createHash } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';

const live = process.argv.includes('--live');
const bureau = '샘플', number = '1020200093844';
const first = '952025071682793', last = '952026056648249';
const sampleDocs = ['US20090178295','US20110203131','WO2018015214'];
const dates = ['2025-07-01','2026-01-05','2026-11-01','2025-07-29'];
const log = (...items) => console.log('[notice-sample]', ...items);
const hash = data => createHash('sha256').update(data).digest('hex').slice(0,16);
const clean = s => String(s || '').replace(/[^A-Za-z0-9_.-]/g,'').slice(0,36);
const ids = s => [...new Set(s.match(/\d[\d,/-]{4,}\d/g) || [])].slice(0,24);
const books = ['getBibliographyDetailInfoSearch','bibliographicInfo','rejectDecisionInfo','additionRejectInfo','examineResultInfo'];
const cache = new Map(), models = new Map();
const env = process.env;

async function checkModels() {
  if (!live) return '';
  const configured = env.OPENAI_MODEL?.trim();
  const candidates = ['gpt-5.4-mini','gpt-6.1-terra','gpt-6-luna','gpt-5.4-nano','gpt-4.1-mini','gpt-4o-mini','gpt-5.4','gpt-5.2'];
  try {
    const res = await fetch('https://api.openai.com/v1/models',{redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer ' + env.OPENAI_API_KEY}});
    const allowed = (await res.json()).data?.map(m=>m.id) || [];
    const options = candidates.filter(id=>allowed.includes(id));
    log('model list',res.status,options.join(','),'configured override',!!configured);
    if (!configured && options.length && options[0]!==candidates[0]) {
      log('test model',options[0]);
      return options[0];
    }
  } catch { log('model list unavailable'); }
  return configured || '';
}

// Read printed numbers from the public sample XML independently of model output.
function printedNumbers(text) {
  const docs = new Set();
  for (const m of text.matchAll(/(?:(미국|일본|중국|유럽|국제|대한민국|한국)\s*)?(?:공개|등록|특허|공보|공표|문헌|명세서|\s){2,}(?:제\s*|특개\s*)?(\d[\d,/-]{4,}\d)\s*호|(?:\b(KR|JP|US|WO|CN|EP)\s*)(\d[\d,/-]{4,}\d)([A-Z]\d?)?/gu)) {
    const country = m[3] || ({미국:'US',일본:'JP',중국:'CN',유럽:'EP',국제:'WO'})[m[1]] || 'KR';
    const kind = m[5] || (country==='KR' ? (/등록/.test(m[0]) ? 'B' : /공개/.test(m[0]) ? 'A' : '') : '');
    docs.add(country+(m[2] || m[4]).replace(/\D/g,'')+kind);
  }
  return [...docs];
}

async function checkPdf(sendNumber) {
  const url = new URL('https://plus.kipris.or.kr/openapi/rest/IntermediateDocumentOPService/pdfInfoV2');
  url.searchParams.set('applicationNumber',number);
  url.searchParams.set('sendNumber',sendNumber);
  const {bytes} = await vendor('pdfInfoV2',url);
  const xml = new XMLParser({parseTagValue:false}).parse(bytes.toString());
  const info = [xml.response?.body?.items?.pdfInfoV2].flat().find(row =>
    row?.applicationNumber?.replace(/\D/g,'')===number && row.sendNumber?.replace(/\D/g,'')===sendNumber);
  const file = new URL(info.filePath.replace(/^http:/,'https:'));
  assert(file.origin==='https://plus.kipris.or.kr' && !file.username && !file.password &&
    file.pathname==='/openapi/fileToss.jsp' && file.searchParams.has('arg'));
  const res = await fetch(file,{redirect:'error',signal:AbortSignal.timeout(20000)});
  const pdf = Buffer.from(await res.arrayBuffer());
  assert(res.ok && pdf.toString('ascii',0,5)==='%PDF-');
  log('PDF',sendNumber,pdf.length,hash(pdf));
  const {extractText} = await import('unpdf');
  const {text,totalPages} = await extractText(new Uint8Array(pdf),{mergePages:true});
  const compact = text.replace(/\s/g,'');
  const digits = text.replace(/\D/g,'');
  const present = sampleDocs.filter(doc=>digits.includes(doc.replace(/\D/g,'')));
  log('PDF text',sendNumber,totalPages,'pages',text.length,'application',digits.includes(number),
    'dispatch',digits.includes(sendNumber),'docs',present.join(','),'novelty basis',/29조제?1항/.test(compact));
  const terms=compact.match(/29조제?[12]항|인용(?:발명|문헌)\d+|동일|신규성|진보성|용이|쉽게/g);
  log('PDF evidence order',sendNumber,terms?.slice(0,48).join(' ') || '-');
  return {present,novelty:/29조제?1항/.test(compact)};
}

function offline(op, body) {
  const xml = data => '<response><header><resultCode>00</resultCode></header><body><items>' + data + '</items></body></response>';
  const ref = n => 'KR2019000123' + n + 'A';
  const title = n => '인용발명 ' + n + ' : ' + ref(n);
  const novelty = '인용발명 1과 동일하여 신규성이 없습니다.';
  if (op === 'responses') {
    const {reasons} = JSON.parse(JSON.parse(body).input);
    const findings = (reasons.includes(novelty) ? [1,2] : [3]).map(n => ({
      kind:'patent', label:'인용발명 ' + n, name:ref(n), evidence:title(n),
      novelty:n===1, noveltyEvidence:n===1 ? novelty : '',
    }));
    return JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',
      text:JSON.stringify({kind:'cited',evidence:'',findings})}]}]});
  }
  const application = '<applicationNumber>' + number + '</applicationNumber>';
  if (op===books[0]) return xml('<item><biblioSummaryInfo>' + application +
    '<openDate>20220204</openDate></biblioSummaryInfo><legalStatusInfo><documentName>출원서</documentName></legalStatusInfo></item>');
  return xml([last,first].map(id => {
    const one = id===first;
    const fields = {
      bibliographicInfo:'<sendDate>' + (one ? '20250729' : '20260623') + '</sendDate>',
      rejectDecisionInfo:'<rejectionContentDetail>' + (one ? novelty + title(1) + '\n' + title(2) : title(3)) +
        '</rejectionContentDetail><attachmentfileContent>' + (one ? ref(1) + '\n' + ref(2) : ref(3)) + '</attachmentfileContent>',
      examineResultInfo:'<refusalLawTabularstatement>특허법 제29조 제' + (one ? 1 : 2) + '항</refusalLawTabularstatement>',
      additionRejectInfo:'',
    };
    return '<' + op + '>' + application + '<sendNumber>' + id + '</sendNumber>' + fields[op] + '</' + op + '>';
  }).join(''));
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
      signal:AbortSignal.timeout(model ? 64000 : 19500)});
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
        [f.label.match(/\d+/)?.[0],f.name.replace(/[^A-Z0-9가-힣., /-]/g,'').slice(0,58),f.novelty,
          source.includes(compact(f.evidence)),compact(f.evidence).includes(compact(f.name)),
          compact(f.evidence).includes(compact(f.label)),source.includes(compact(f.noveltyEvidence))])));
    }
  } else {
    const code = bytes.toString('ascii',0,1000).match(/<resultCode>\s*([A-Za-z0-9_-]+)/)?.[1];
    log(op,status,code || '-',bytes.length,hash(bytes));
  }
  return {bytes,status,headers:{'Content-Type':model ? 'application/json' : 'application/xml'}};
}

async function outbound(req) {
  try {
    const url = new URL(req.url);
    const model = req.method==='POST' && url.href==='https://api.openai.com/v1/responses';
    const op = model ? 'responses' : url.pathname.split('/').pop();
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
      assert(req.method==='GET' && url.origin==='https://plus.kipris.or.kr' && books.includes(op));
      assert.equal(url.searchParams.get('applicationNumber'),number);
    }
    if (!cache.has(key)) cache.set(key,vendor(op,url,body));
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
    conditions:['worker','browser','import'],external:['cloudflare:workers','node:*'],
    stdin:{resolveDir:process.cwd(),contents:
      'import {GET,POST,PUT} from "./app/api/v1/[...path]/route.ts";' +
      'import {examinationHistory,examinationNotices} from "./app/lib/portal/kipris.ts";' +
      'import {noticeInterpreter} from "./app/lib/portal/notice-openai.ts";' +
      'export default {async fetch(r){const u=new URL(r.url);' +
      'if(u.hostname!=="localhost"||u.searchParams.get("bureau")!=="샘플")return new Response(null,{status:403});' +
      'if(u.pathname==="/api/v1/sample-sources"){' +
      'const number="' + number + '";const h=await examinationHistory(number);' +
      'const sources=await examinationNotices(number,h.filter(e=>e.kind==="notice"));' +
      'return Response.json(sources);}' +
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
      OPENAI_MODEL:await checkModels(),
    },
  });
}

function client(sandbox) {
  let cookie;
  return async (path,method='GET',body) => {
    const url = new URL('/api/v1' + path,'http://localhost');
    url.searchParams.set('bureau',bureau);
    const headers = {'Content-Type':'application/json'};
    if (method!=='GET') headers['Idempotency-Key']=crypto.randomUUID();
    if (cookie) headers.Cookie=cookie;
    const res = await sandbox.dispatchFetch(url,{method,body:JSON.stringify(body),headers});
    if (res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0];
    if (!res.ok) log('sample API',path.split('/').pop(),res.status);
    assert.equal(res.status,200);
    return res.json();
  };
}

async function run(sandbox) {
  const examiner=client(sandbox), worker=client(sandbox);
  await examiner('/auth/login','POST',{sampleRole:'examiner'});
  await worker('/auth/login','POST',{sampleRole:'frontier'});
  const sources=(await examiner('/sample-sources')).sort((a,b)=>a.event.date.localeCompare(b.event.date));
  for (const s of sources) {
    log('dispatch',s.event.sendNumber,s.event.date,'body length',s.reasons.length,
      'attachments',ids(s.attachments).join(','),'body ids',ids(s.reasons).join(','),
      'articles',s.laws.replace(/\s/g,'').match(/\d+조(?:제?\d+항)?/g)?.join(',') || '-');
  }
  assert.deepEqual(sources.map(s=>[s.event.sendNumber,s.event.date]),[[first,'2025-07-29'],[last,'2026-06-23']]);
  const printed = sources.map(s=>printedNumbers(s.attachments + '\n' + s.reasons));
  log('printed numbers',JSON.stringify(printed));
  const delivered = live ? sampleDocs : printed[0];
  log('synthetic submission',delivered.join(','));
  const pdfs = [];
  if (live) for (const send of [first,last]) {
    try { pdfs.push(await checkPdf(send)); } catch (e) { log('PDF not verified',send,clean(e.name)); }
  }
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
    await worker(base+'/results','POST',{leaseId,payload:payload(job,i ? [] : delivered)});
  }
  const setDay=async requested=>{
    const time=requested+'T01:00:00Z';
    const changed=await db.prepare('UPDATE portal_requests SET created=? WHERE id=? AND bureau=?').bind(time,req.requestId,bureau).run();
    assert.equal(changed.meta.changes,1);
    await db.prepare('UPDATE portal_results SET delivered=?, searched=? WHERE job_id IN (SELECT id FROM portal_jobs WHERE request_id=?)')
      .bind(requested+'T03:00:00Z',requested+'T02:00:00Z',req.requestId).run();
  };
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
    assert.deepEqual([result.grade,result.novelty],[live || initial ? 'full' : 'none',initial]);
    assert.deepEqual(result.notices.map(n=>n.event.sendNumber),result.selected);
    const fields=({grade,matched,total,novelty})=>({grade,matched,total,novelty});
    assert.deepEqual(fields(result),fields(result.notices[0]));
    if (result.selected[0]===last) assert.deepEqual(fields(result),fields(checks[0][0].notices[1]));
  }
  if (live) for (const [i,n] of checks[0][0].notices.entries()) {
    assert.deepEqual(printed[i].sort(),[...sampleDocs].sort());
    assert.deepEqual(n.findings.map(f=>f.key.replace(/[AB]\d?$/,'')).sort(),[...sampleDocs].sort());
    assert(n.findings.every(f=>typeof f.novelty==='boolean'));
    if (pdfs.length===2) {
      assert.deepEqual(pdfs[i].present,sampleDocs);
      assert.equal(pdfs[i].novelty,i===0);
    }
  }
  let version=1;
  const job=req.jobs[0];
  for (const refs of [[delivered[0]],['KR19990000001A']]) {
    const edit=await worker('/results/'+job.jobId,'PUT',{version,payload:payload(job,refs)});
    version=edit.version;
    await setDay(dates[0]);
    for (const mode of ['after','latest']) {
      assert.deepEqual(await examiner(path+mode),{stale:true,assessment:null});
      const {assessment:a}=await examiner(path+mode,'POST',{});
      log('revised',mode,refs[0],a.grade,a.matched+'/'+a.total,'novelty',a.novelty);
      const hit=refs[0]===delivered[0] && (live || mode==='after');
      assert.equal(a.grade,hit ? 'partial' : 'none');
      assert.equal(a.matched,Number(hit));
      if (mode==='latest' || !hit) assert.equal(a.novelty,false);
      assert.deepEqual(await examiner(path+mode),{assessment:a,stale:false});
    }
  }
  log('PASS',live ? 'live' : 'offline',checks.length*2+4,'mode checks and readbacks');
}

async function main() {
  log(live ? 'live' : 'offline',bureau,number);
  if (live) for (const k of ['KIPRIS_API_KEY','OPENAI_API_KEY']) if (!env[k]?.trim()) {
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
