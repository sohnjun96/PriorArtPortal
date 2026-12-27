// Test the actual PC launcher with a previous version's on-disk state. No portal or Python needed.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const bureau = '샘플', apiKey = 'pk_'+'d'.repeat(64);
const assignmentId = 'a'.repeat(32), jobId = crypto.randomUUID();
const applicationNumber = '10-2024-0000123', model = 'chatgpt';
const body = {
  documents:[{kind:'patent',number:'KR20100001234A',relatedClaims:[1],reportMarkdown:'문헌별 비공개\n\\ "<>& 🔬'}],
  overallReportMd:'종합보고서 본문',
};
const input = {assignmentId,requestId:'sample',applicationNumber,claims:[{number:1,text:'청구항 비공개'}],
  models:[{name:model,jobId,assigned:true,state:'in_progress',resultFile:model+'.json'}],maxDocuments:5};
const receipt = {assignmentId,jobId,deliveryId:crypto.randomUUID()};
const digest = s => createHash('sha256').update(s).digest('hex');
// UTF-8 with sorted keys and compact separators, as used for the original delivery token.
const encode = object => JSON.stringify(object,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
const replay = digest(encode([assignmentId,jobId,body]));
const secrets = [apiKey,applicationNumber,input.claims[0].text,'문헌별 비공개',body.overallReportMd,'비공개 응답',replay];
let attempts=0, polls=0;
const server = createServer(async(req,res)=>{
  const url = new URL(req.url,'http://127.0.0.1');
  assert.deepEqual(url.searchParams.getAll('bureau'),[bureau]);
  assert.equal(req.method,'POST');
  assert(req.headers.authorization==='Bearer '+apiKey);
  assert.match(req.headers['user-agent'],/^PriorArtPortal-PC\//);
  req.setEncoding('utf8');
  let raw='';
  for await (const chunk of req) raw+=chunk;
  const reply=(code,value)=>{
    res.writeHead(code,{'Content-Type':'application/json'});
    res.end(JSON.stringify(value));
  };
  if (url.pathname==='/api/v2/assignments/sync') {
    assert.equal(attempts,3);
    assert.deepEqual(JSON.parse(raw),{limit:0,knownAssignmentIds:polls++===0?[assignmentId]:[]});
    return reply(200,{items:[]});
  }
  assert.equal(url.pathname,'/api/v2/assignments/'+assignmentId+'/jobs/'+jobId+'/deliveries');
  assert(req.headers['idempotency-key']===replay && raw===encode(body));
  attempts++;
  if (attempts===1) return reply(403,{code:'FORBIDDEN',message:'비공개 응답 '+apiKey});
  if (attempts===2) return reply(503,{message:'비공개 응답'});
  return reply(201,receipt);
});
const temp=await mkdtemp(join(tmpdir(),'portal-upgrade-'));
const kit=join(temp,'한글 PC'), work=join(kit,'work'), folder=join(work,applicationNumber);
const launch=async (status=0)=>{
  const windows=process.platform==='win32';
  const command=windows?'cmd.exe':'pwsh';
  const args=windows?['/d','/c','start.cmd']:['-NoProfile','-NonInteractive','-File','pc_sync.ps1'];
  const result=await promisify(execFile)(command,[...args,'-Once','-Limit','0'],{cwd:kit,windowsHide:true})
    .catch(e=>e);
  for (const secret of secrets) assert(!(result.stdout+result.stderr).includes(secret));
  assert.equal(result.code??0,status,result.stdout+result.stderr);
  return result.stdout;
};
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  const config=join(kit,'pc-settings.json');
  await mkdir(folder,{recursive:true});
  await mkdir(join(work,'outbox'));
  for (const file of ['pc_sync.ps1','start.cmd']) await copyFile(join('frontier',file),join(kit,file));
  await writeFile(config,encode({url,bureau,apiKey}));
  await writeFile(join(work,'RESEARCH.md'),'sample');
  await writeFile(join(work,'.pc-id'),digest(encode([url+'/api/v2',bureau,apiKey])).slice(0,12));
  const inputFile=applicationNumber+'/input.json';
  await writeFile(join(work,inputFile),encode(input));
  const item={...input,inputFile,inputDigest:digest(encode(input))};
  await writeFile(join(work,'queue.json'),encode({items:[item],research:{}}));
  const pending=join(work,'outbox',assignmentId+'_'+jobId+'.json');
  await writeFile(pending,encode({applicationNumber,model,inputFile,body}));
  await writeFile(join(folder,'chatgpt.json'),encode({documents:[]})); // Subsequent edit must not overwrite the pending upload.
  assert.match(await launch(1),/HTTP 403/);
  assert.equal(attempts,1);
  assert.equal(polls,0);
  assert.deepEqual(JSON.parse(await readFile(pending,'utf8')).body,body);
  assert.match(await launch(),/"uploaded":1/);
  assert.deepEqual(await readdir(join(work,'outbox')),[]);
  const ack=join(work,'완료된 건',applicationNumber,'chatgpt.receipt.json');
  assert.deepEqual(JSON.parse(await readFile(ack,'utf8')),receipt);
  assert.match(await launch(),/"uploaded":0/);
  await writeFile(config,encode({url,bureau,apiKey:'pk_'+'e'.repeat(64)}));
  assert.match(await launch(1),/작업 폴더가 맞지 않습니다/);
  assert.equal(attempts,3);
  assert.equal(polls,2);
  const logs=join(kit,'logs');
  const log=(await Promise.all((await readdir(logs)).sort().map(name=>readFile(join(logs,name),'utf8')))).join('\n');
  for (const secret of secrets) assert(!log.includes(secret));
  assert.match(log,/\[ERROR\] .*HTTP 403/);
  assert.match(log,/\[WARN\] \[재시도\]/);
  assert.match(log,/\[INFO\] \[납품 완료\] 출원 끝자리 0123/);
  assert.match(log,/\[INFO\] \[완료 폴더 이동\]/);
  assert.match(log,/\[ERROR\] \[시작 실패\]/);
  console.log('Passed launcher, legacy retry, 403, restart, stable delivery token, archival, key isolation and log redaction.');
} finally {
  server.close();
  assert.equal(dirname(resolve(temp)),resolve(tmpdir()));
  assert(resolve(temp).startsWith(join(resolve(tmpdir()),'portal-upgrade-')));
  await rm(temp,{recursive:true,force:true});
}
