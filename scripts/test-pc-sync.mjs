// Run after build:pages. No deployed service, real bureau or external AI is involved.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Miniflare } from 'miniflare';

const root = 'dist/pages/_worker.js';
const files = (await readdir(root,{recursive:true})).filter(f=>f.endsWith('.js') && f!=='index.js');
const modules = await Promise.all(['index.js',...files].map(async file=>({
  type:'ESModule', path:join(root,file), contents:await readFile(join(root,file),'utf8'),
})));
const sandbox = new Miniflare({
  host:'127.0.0.1', modules, modulesRoot:root, d1Databases:['DB'], d1Persist:false,
  compatibilityDate:'2026-05-15', compatibilityFlags:['nodejs_compat'],
  outboundService:()=>new Response(null,{status:503}),
});
const bureau = '샘플';
const sync = '/v2/assignments/sync';
const upload = (item,index=0)=>'/v2/assignments/'+item.assignmentId+'/jobs/'+item.models[index].jobId+'/deliveries';
function client(key) {
  let cookie;
  return async (path,body,expected=200,method=body?'POST':'GET',replay=crypto.randomUUID())=>{
    const link = !path.startsWith('/');
    const url = link ? new URL(path) : new URL('/api'+path,'http://localhost');
    if (!link) url.searchParams.set('bureau',bureau);
    assert.equal(url.origin,'http://localhost');
    assert.deepEqual(url.searchParams.getAll('bureau'),[bureau]);
    const headers = {'Content-Type':'application/json','Idempotency-Key':replay};
    if (key) headers.Authorization='Bearer '+key;
    if (cookie) headers.Cookie=cookie;
    const response = await sandbox.dispatchFetch(url,{method,headers,body:JSON.stringify(body)});
    if (response.headers.has('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
    if (expected===200 && link) {
      assert.equal(response.status,200);
      assert.equal(response.headers.get('content-type'),'application/pdf');
      assert.match(response.headers.get('content-disposition'),/^attachment; .*\.pdf"/);
      assert.match(response.headers.get('cache-control'), /no-store/);
      assert(!response.headers.has('location'));
      const pdf = Buffer.from(await response.arrayBuffer());
      assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
      return pdf;
    }
    const data = await response.json();
    assert.equal(response.status,expected,path+' '+response.status+' '+(data.code||'')+' '+(data.error||''));
    return data;
  };
}

async function pcClient(key, requests, packaged=false) {
  const {origin, hostname} = await sandbox.ready;
  assert.equal(hostname,'127.0.0.1');
  const out = await mkdtemp(join(tmpdir(),'portal-pc-'));
  const kit = join(out,'조사 프로그램');
  const json = async path => JSON.parse(await readFile(path,'utf8'));
  const cycle = async (limit=1, skipPdf=false, checkReports=false) => {
    const windows = process.platform === 'win32';
    const command = packaged ? (windows ? 'powershell.exe' : 'pwsh') : 'python';
    const args = packaged
      ? ['-NoProfile','-NonInteractive','-File',join(kit,'pc_sync.ps1'),'-Once','-Limit',String(limit),
        ...(skipPdf ? ['-NoPdf'] : []),...(checkReports ? ['-CheckReports'] : [])]
      : ['-B','-X','utf8','frontier/pc_sync.py','--url',origin,'--bureau',bureau,'--out',out,
        '--once','--limit',String(limit),...(skipPdf ? ['--no-pdf'] : [])];
    const {stdout} = await promisify(execFile)(command,args,
      {env:{...process.env,PRIOR_ART_API_KEY:packaged?'ignored':key,NO_PROXY:hostname},windowsHide:true});
    assert(!stdout.includes(key));
    const root = packaged ? join(kit,'work') : join(out,(await readdir(out))[0]);
    const page = await json(join(root,'queue.json'));
    assert(!JSON.stringify(page).includes(key));
    const counts = stdout.trim().split('\n').at(-1);
    return {root,items:page.items,research:page.research,pdfs:JSON.parse(counts.slice(counts.indexOf('{'))).pdfs};
  };
  try {
    if (packaged) {
      await mkdir(join(kit,'work'),{recursive:true});
      for (const file of ['pc_sync.ps1','start.cmd']) await copyFile('frontier/'+file,join(kit,file));
      await copyFile('frontier/portal-prior-art/SKILL.md',join(kit,'work','RESEARCH.md'));
      await writeFile(join(kit,'pc-settings.json'),JSON.stringify({url:origin,bureau,apiKey:key}));
    }
    assert.deepEqual((await cycle(0)).items,[]);
    const links = await cycle(1,true);
    assert.equal(links.items[0].publicationFile,null);
    assert.equal(links.pdfs,0);
    assert.deepEqual(links.research,{chatgpt:[],claude:[]});
    const beforeDownload = await readdir(dirname(join(links.root,links.items[0].inputFile)));
    assert(!beforeDownload.includes('publication.pdf'));
    const {root,items,pdfs,research} = await cycle();
    assert.equal(pdfs,1);
    assert.equal(items.length,1);
    const item = items[0], folder = join(root,item.applicationNumber);
    assert.equal(item.requestId,requests[0].requestId);
    assert.equal(item.inputFile, item.applicationNumber+'/input.json');
    const input = await json(join(root,item.inputFile));
    assert.equal(item.publicationUrl,origin+'/api/v2/assignments/'+item.assignmentId+'/publication?bureau='+encodeURIComponent(bureau));
    assert.equal(input.publicationUrl,item.publicationUrl);
    assert.equal(item.publicationFile,'publication.pdf');
    assert.equal(input.publicationFile,item.publicationFile);
    const publication = await readFile(join(folder,input.publicationFile));
    assert(publication.toString().startsWith('%PDF-') && publication.includes(item.applicationNumber));
    assert.deepEqual(input.models.map(m=>m.name),['chatgpt','claude']);
    assert.deepEqual(input.models.map(m=>m.resultFile),['chatgpt.json','claude.json']);
    assert(!('targetClaimNumbers' in input || 'prompts' in input));
    assert.equal(input.applicationNumber,requests[0].applicationNumber);
    assert(input.claims[0].text && input.maxDocuments);
    const [first,last]=input.models;
    for (const model of [first,last]) {
      assert.deepEqual(research[model.name],[{inputFile:item.inputFile,
        publicationFile:item.applicationNumber+'/publication.pdf',
        resultFile:item.applicationNumber+'/'+model.resultFile}]);
    }
    const stale = join(folder,'chatgpt.tmp'), live = join(folder,'claude.tmp');
    await writeFile(stale,'interrupted');
    await writeFile(live,'in progress');
    const old = new Date(Date.now() - (3 * 60 * 60 + 5) * 1000);
    await utimes(stale,old,old);
    const recovered = await cycle();
    assert.deepEqual(recovered.research,research);
    assert(!(await readdir(folder)).includes('chatgpt.tmp'));
    assert.equal(await readFile(live,'utf8'),'in progress');
    await copyFile('frontier/examples/upload.json',stale);
    await rename(stale,join(folder,first.resultFile));
    const partial = await cycle(1,false,packaged);
    assert.equal(partial.pdfs,0);
    assert.equal(partial.items[0].assignmentId,item.assignmentId);
    assert.deepEqual(partial.items[0].models.map(m=>m.assigned),[false,true]);
    assert.deepEqual(partial.research,{chatgpt:[],claude:research.claude});
    assert.equal((await json(join(folder,'chatgpt.receipt.json'))).jobId,first.jobId);
    assert(!(await readdir(root)).includes('완료된 건'));
    await copyFile('frontier/examples/upload-empty.json',live);
    await rename(live,join(folder,last.resultFile));
    const refilled = await cycle();
    assert.equal(refilled.pdfs,1);
    assert.equal(refilled.items.length,1);
    assert.equal(refilled.items[0].requestId,requests[1].requestId);
    const archived = join(root,'완료된 건',item.applicationNumber);
    assert(!(await readdir(root)).includes(item.applicationNumber));
    assert.equal((await json(join(archived,'input.json'))).assignmentId,item.assignmentId);
    assert.deepEqual(await readFile(join(archived,'publication.pdf')),publication);
    for (const m of [first,last]) {
      assert.equal((await json(join(archived,m.name+'.receipt.json'))).jobId,m.jobId);
      assert(Array.isArray((await json(join(archived,m.resultFile))).documents));
    }
    const next = refilled.items[0], model = next.models[0];
    const nextFolder = dirname(join(root,next.inputFile));
    await copyFile('frontier/examples/upload-minimal.json',join(nextFolder,model.resultFile));
    const minimal = await cycle(0);
    assert.deepEqual(minimal.items[0].models.map(m=>m.assigned),[false,true]);
    assert.equal((await json(join(nextFolder,'chatgpt.receipt.json'))).jobId,model.jobId);
    assert.deepEqual(await readdir(join(root,'outbox')),[]);
    if (packaged) {
      const logs = join(kit,'logs');
      const names = await readdir(logs);
      assert(names.length && names.every(n => /^sync-\d{4}-\d\d-\d\d\.log$/.test(n)));
      const log = (await Promise.all(names.map(n=>readFile(join(logs,n),'utf8')))).join('\n');
      for (const event of ['의뢰 수신','공개공보 저장','전송 대기','납품 완료','임시 파일 정리','완료 폴더 이동','동기화']) {
        assert(log.includes('['+event+']'),event);
      }
      assert(!log.includes('[ERROR]'));
      const example = await json('frontier/examples/upload.json');
      for (const value of [key,item.applicationNumber,input.claims[0].text,example.overallReportMd]) {
        assert(value && !log.includes(value));
      }
    }
  } finally {
    assert.equal(dirname(resolve(out)),resolve(tmpdir()));
    await rm(out,{recursive:true,force:true});
  }
}

try {
  const admin=client(),front=client(),owner=client();
  for (const [who,sampleRole] of [[admin,'admin'],[front,'frontier'],[owner,'examiner']])
    await who('/v1/auth/login',{sampleRole});
  const issue = ()=>front('/v1/me/api-keys',{},201);
  const first = await issue(), second = await issue();
  const a = client(first.key), b = client(second.key);
  await owner(sync,{},403);
  await front(sync,{},403);
  await client()(sync,{},401);
  await a(sync,{limit:6},400);
  await a(sync,{limit:-1},400);
  await a(sync,{limit:null},400);
  await a(sync,{knownAssignmentIds:['wrong']},400);
  await a(sync,{keyId:second.id},400);
  await a(sync,undefined,404,'GET');
  assert.deepEqual((await a(sync,{})).items,[]);
  const policy = '/v1/admin/bureaus/'+encodeURIComponent(bureau)+'/policy';
  const prompt = {model:'chatgpt',version:'v1',modelVersion:'test',content:'샘플 원문',selected:true,effectiveDate:''};
  await admin(policy,{version:0,limit:30,prompts:[prompt]},200,'PUT');
  async function submit(n) {
    const input = await owner('/v1/applications/lookup',{applicationNumber:'10-2024-'+String(n).padStart(7,'0')});
    return owner('/v1/requests',{lookupId:input.lookupId,claimSetId:input.claimSets[0].claimSetId});
  }
  const requestPath = row => '/v1/requests/'+row.requestId;
  const cancelled = await submit(20);
  assert.equal(cancelled.canCancel,true);
  await front(requestPath(cancelled)+'/cancel',{},409);
  await owner(requestPath(cancelled)+'/cancel',{});
  assert.equal((await owner(requestPath(cancelled))).canCancel,false);

  // A stale list cannot cancel a PC's assignment, even after one of two models is recalled.
  const queued = await submit(22);
  const queueList = () => owner('/v1/requests?overview=1&status=searching');
  const cancelPath = requestPath(queued)+'/cancel';
  assert.equal((await queueList()).items[0].canCancel,true);
  const [assigned] = (await a(sync,{limit:1})).items;
  assert.equal(assigned.requestId,queued.requestId);
  for (const model of assigned.models) {
    const row = (await queueList()).items[0];
    assert.equal(row.state,'in_progress');
    assert.equal(row.canCancel,false);
    await owner(cancelPath,{},409);
    const {assignmentRevision} = await admin('/v1/jobs/'+model.jobId);
    await admin('/v1/admin/jobs/'+model.jobId+'/recall',{assignmentRevision});
  }
  const returned = await owner(requestPath(queued));
  assert.equal(returned.canCancel,true);
  assert(returned.jobs.every(job=>job.state==='queued'));
  await owner(cancelPath,{});
  await owner(cancelPath,{},409);
  assert.deepEqual((await a(sync,{})).items,[]);
  assert.equal((await queueList()).used,0);
  console.log('Passed owner cancellation before PC assignment, protection during search and cancellation after full recall.');

  const manual = await submit(21);
  await front('/v1/jobs/'+manual.jobs[0].jobId+'/claim',{});
  const requests = [];
  for (let n=1;n<=13;n++) requests.push(await submit(n));
  await admin(policy,{version:1,prompts:[]},200,'PUT');
  assert.deepEqual((await a(sync,{limit:0})).items,[]);
  const [one,two] = await Promise.all([a(sync,{}),a(sync,{})]);
  assert.deepEqual(one,two);
  assert.equal(one.items.length,5);
  const ids = page=>page.items.map(item=>item.requestId);
  assert.deepEqual(ids(one),requests.slice(0,5).map(r=>r.requestId));
  const saved = one.items[0];
  const pdfUrl=saved.publicationUrl;
  assert.equal(pdfUrl,'http://localhost/api/v2/assignments/'+saved.assignmentId+'/publication?bureau='+encodeURIComponent(bureau));
  assert((await a(pdfUrl)).includes(saved.applicationNumber));
  await a(pdfUrl,{},404);
  await client()(pdfUrl,undefined,401);
  await front(pdfUrl,undefined,403);
  await b(pdfUrl,undefined,404);
  await a(pdfUrl+'&number=10-2024-0000002',undefined,400);
  assert.equal(saved.applicationNumber,requests[0].applicationNumber);
  assert.equal(saved.input.claimSetId,requests[0].claimSetId);
  assert(!('prompts' in saved.input || 'targetClaimNumbers' in saved.input));
  assert(!JSON.stringify(one).includes(prompt.content));
  assert.equal((await front('/v1/jobs/'+saved.models[0].jobId)).prompt.content,prompt.content);
  assert(!('prompt' in await a('/v1/jobs/'+saved.models[0].jobId)));
  assert.match(saved.input.claims[0].text,/재실 센서/);
  assert.deepEqual(saved.models.map(m=>m.name),['chatgpt','claude']);
  assert(one.items.every(r=>r.models.every(m=>m.assigned&&m.state==='in_progress')));
  const knownAssignmentIds=one.items.map(item=>item.assignmentId);
  const cached = await a(sync,{knownAssignmentIds});
  assert.equal(cached.items[0].publicationUrl,pdfUrl);
  assert(cached.items.every(item=>!item.input));
  assert.deepEqual(ids(cached),ids(one));
  assert.deepEqual(ids(await a(sync,{limit:0,knownAssignmentIds})),ids(one));
  const next = await b(sync,{});
  assert.deepEqual(ids(next),requests.slice(5,10).map(r=>r.requestId));
  assert.equal((await b('/v1/jobs/'+saved.models[0].jobId)).mine,false);
  await b('/v1/jobs/'+saved.models[0].jobId+'/claims',undefined,403);
  await b('/v1/jobs/'+saved.models[0].jobId+'/release',{leaseId:saved.assignmentId},409);
  await b(upload(saved),{documents:[]},404);
  await a(upload(saved),{documents:[],prompts:[prompt]},400);
  await a(upload(saved),{documents:[{kind:'patent',number:'KR20100001234A',relatedClaims:[2]}]},400);
  const body = {documents:[{kind:'patent',number:'KR20100001234A',relatedClaims:[1],reportMarkdown:'문헌 분석'},
    {kind:'non-patent',title:'연습 논문',publicationDate:'2020-03'}],overallReportMd:'종합 보고서'};
  const replay=crypto.randomUUID();
  const send=()=>a(upload(saved),body,201,'POST',replay);
  const [left,right]=await Promise.all([send(),send()]);
  assert.deepEqual(left,right);
  await a(upload(saved),{documents:[]},409,'POST',replay);
  assert.equal(left.jobId,saved.models[0].jobId);
  const result=await owner('/v1/results/'+left.jobId);
  assert.equal(result.resultVersionId,left.deliveryId);
  assert.equal(result.payload.methodVersion,prompt.version);
  assert.equal(result.payload.overallReportMd,body.overallReportMd);
  assert.equal(result.payload.citations[0].reportMd,'문헌 분석');
  assert.equal(result.payload.citations[1].kind,'npl');
  const partial = await a(sync,{knownAssignmentIds});
  assert.deepEqual(ids(partial),ids(one));
  assert.deepEqual(partial.items[0].models.map(m=>m.assigned),[false,true]);
  assert((await a(pdfUrl)).includes(saved.applicationNumber));
  await a(upload(saved,1),{documents:[]},201);
  await a(pdfUrl,undefined,404);
  const refill = await a(sync,{knownAssignmentIds});
  assert.deepEqual(ids(refill),[...ids(one).slice(1),requests[10].requestId]);
  assert.deepEqual(refill.items.map(item=>!!item.input),[false,false,false,false,true]);
  assert.deepEqual(await send(),left);
  const released=one.items[1];
  for (const model of released.models) {
    const state = await admin('/v1/jobs/'+model.jobId);
    await admin('/v1/admin/jobs/'+model.jobId+'/recall',{assignmentRevision:state.assignmentRevision});
  }
  const renewed=(await a(sync,{})).items[0];
  assert.equal(renewed.requestId,released.requestId);
  assert.notEqual(renewed.assignmentId,released.assignmentId);
  await a(released.publicationUrl,undefined,404);
  assert((await a(renewed.publicationUrl)).includes(released.applicationNumber));
  await a(upload(released),{documents:[]},409);
  await front('/v1/me/api-keys/'+second.id,{},200,'DELETE');
  await b(sync,{},401);
  await b(next.items[0].publicationUrl,undefined,401);
  await pcClient((await issue()).key,requests.slice(11));
  console.log('Passed scoped publication links, active assignment checks, PDF opt-out, download and reuse.');
  const remaining = [await submit(14),await submit(15)];
  const pcs = [client((await issue()).key),client((await issue()).key)];
  const race = await Promise.all(pcs.map(pc=>pc(sync,{limit:1})));
  assert.deepEqual(race.flatMap(ids).sort(),remaining.map(r=>r.requestId).sort());
  // A recalled, partially delivered request must only reassign unfinished models.
  const mixed = race[0].items[0];
  await pcs[0](upload(mixed),body,201);
  const last = mixed.models[1].jobId;
  const {assignmentRevision}=await admin('/v1/jobs/'+last);
  await admin('/v1/admin/jobs/'+last+'/recall',{assignmentRevision});
  assert.equal((await owner(requestPath(mixed))).canCancel,false);
  await owner(requestPath(mixed)+'/cancel',{},409);
  const resumed = (await pcs[1](sync,{})).items.find(item=>item.requestId===mixed.requestId);
  assert.deepEqual(resumed.models.map(m=>[m.state,m.assigned]),[['delivered',false],['in_progress',true]]);
  await pcs[0](upload(mixed,1),{documents:[]},409);
  await pcs[1](upload(resumed,1),{documents:[]},201);
  assert.deepEqual((await pcs[0](sync,{})).items,[]);
  const adminKey = await admin('/v1/me/api-keys',{},201);
  await pcClient(adminKey.key,[await submit(16),await submit(17)],true);
  console.log('Passed PowerShell sync, PDF download, delivery, archiving and daily logs with an administrator-issued key.');
  console.log('Passed Python download, restart, all three JSON examples, refill, simultaneous PCs and partial reassignment.');
  console.log('Passed FIFO request assignment, concurrent limits, PC isolation, frozen inputs, partial deliveries, replay, refill, recall and revocation.');
} finally {
  await sandbox.dispose();
}
