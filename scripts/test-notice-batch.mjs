// Run the batch controls with in-memory React state and a sample-only API.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

const bureau='샘플', filter='month=2026-12';
const items=Array.from({length:19},(_,i)=>({
  bureau, requestId:'sample-'+i, applicationNumber:String(1020200000001+i), demo:i%2===0,
  lastChecked:new Date(2026,11,i+1).toISOString(),
}));
const empty={targets:0,retryable:0,familyTargets:0};
let stats, pools;
const posts=[], pages=[];
let active=0, peak=0, respond;
async function sampleFetch(path,options) {
  const url=new URL(path,'http://localhost');
  assert.equal(url.searchParams.get('bureau'),bureau);
  if (options.method==='GET') {
    pages.push(url.searchParams);
    assert.equal(url.searchParams.get('detail'),'notice-targets');
    assert.equal(url.searchParams.get('month'),'2026-12');
    const pool=pools[url.searchParams.get('retry') ?? ''];
    assert.ok(pool,'Empty groups must not be fetched');
    return Response.json(url.searchParams.has('cursor')
      ? {items:pool.slice(10),cursor:''} : {items:pool.slice(0,10),cursor:pool.length>10?'more':''});
  }
  const id=url.pathname.split('/').at(-2);
  posts.push({id,path:url.pathname,query:url.searchParams,body:JSON.parse(options.body)});
  peak=Math.max(peak,++active);
  await new Promise(resolve=>setImmediate(resolve));
  active--;
  const outcome=respond(id);
  return typeof outcome==='number' ? Response.json({error:'조회 오류'},{status:outcome}) :
    Response.json(typeof outcome==='string' ? {outcome} : outcome);
}

let cursor, task;
const values=[];
function useState(initial) {
  const i=cursor++;
  if (!(i in values)) values[i]=initial;
  return [values[i],value=>{values[i]=value;}];
}
const portal={bureau,dataPrefix:'',run(action){task=action();},refresh(){}};
const react={useState,useRef:value=>useState({current:value})[0],useEffect(){},createContext:()=>portal,useContext:v=>v};
function component(name,imports) {
  const fileName=name + (name === 'session' ? '.ts' : '.tsx');
  const source=readFileSync(new URL('../app/portal/'+fileName,import.meta.url),'utf8');
  const {outputText}=ts.transpileModule(source,{fileName,compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,
  }});
  const exports={};
  const modules={react,'react/jsx-runtime':jsx,...imports};
  compileFunction(outputText,['require','exports','fetch'])(key=>{
    assert.ok(Object.hasOwn(modules,key),key);
    return modules[key];
  },exports,sampleFetch);
  return exports;
}
const common=component('common',{'./session':component('session',{}),'@/app/components/app-icon':{},'@/app/lib/portal/job-states':{jobStateNames:{}}});
const {useNoticeBatch:batchHook,NoticeBatch,NoticeBatchButton}=component('notice-batch',{
  './common':common,'@/app/lib/portal/assessment-sample':{examples:{sequence:'샘플'}},
});
function render(query=filter) {
  cursor=0;
  return batchHook(query);
}
function buttons(node) {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!node?.props) return [];
  return node.type==='button' ? [node] : buttons(node.props.children);
}
function action(label) {
  const props={stats,batch:render()};
  const controls=buttons([NoticeBatchButton(props),NoticeBatch(props)]);
  assert.equal(controls.length,label ? 1 : 0);
  if (!label) return;
  assert.equal(controls[0].props.children,label);
  return controls[0].props;
}

for (const retry of ['','review','family']) {
  const family=retry==='family';
  stats={...empty,[family?'familyTargets':retry?'retryable':'targets']:items.length};
  pools={[retry]:family ? [{...items[0],mode:'latest'},...items.slice(1)] : items};
  pages.length=posts.length=peak=0;
  const failed=items.slice(6);
  respond=id=>failed.some(item=>item.requestId===id) ? 502 : 'waiting';
  action('일괄 조회 19건').onClick();
  action('조회 중지');
  await task;
  assert.equal(peak,2);
  assert.equal(posts.length,19);
  if (family) {
    assert.ok(pages.every(p=>p.get('retry')==='family'));
    assert.equal(posts[0].query.get('mode'),'latest');
    assert.ok(posts.every(p=>p.query.get('retry')==='family' && !('example' in p.body)));
  }
  assert.equal(render().progress.errors.length,5);
  assert.equal(render('month=2026-11').progress,undefined);
  action('실패 13건만 재조회');

  let expected=failed;
  if (retry) {
    // A quota error stops new work. Keep the original failures that never got a retry.
    posts.length=0;
    respond=id=>id===failed[0].requestId ? 429 : 'skipped';
    action('실패 13건만 재조회').onClick();
    await task;
    assert.equal(posts.length,2);
    assert.equal(render().progress.phase,'stopped');
    assert.equal(render().progress.skipped,1);
    action('실패 12건만 재조회');
    expected=failed.filter(item=>item!==failed[1]);
  }

  posts.length=0;
  respond=()=> 'full';
  action('실패 '+expected.length+'건만 재조회').onClick();
  await task;
  assert.deepEqual(posts.map(p=>p.id),expected.map(item=>item.requestId));
  assert.equal(peak,2);
  assert.equal(pages.length,2,'Retries must not reload all eligible requests');
  for (const [i,{path,query,body}] of posts.entries()) {
    const item=expected[i];
    assert.equal(path,'/api/v1'+(item.demo ? '/admin/deliveries' : '')+'/requests/'+item.requestId+'/utilization');
    assert.equal(query.get('batch'),'1');
    assert.equal(query.get('retry'),retry || null);
    assert.equal(body.lastChecked,item.lastChecked);
  }
  assert.equal(render().progress.failed,0);
  stats=empty;
  action();
}

// A single click combines the three lists. An item moving between pages/groups must run only once.
stats={targets:11,retryable:4,familyTargets:4};
pools={'':items.slice(0,11),review:items.slice(10,15),family:items.slice(15).map(t=>({...t,mode:'latest'}))};
pages.length=posts.length=peak=0;
const failed=[items[1],items[12],items[17]];
respond=id=>failed.some(t=>t.requestId===id) ? 502 : {outcome:'full',changed:id===items[18].requestId};
const all=action('일괄 조회 19건');
assert.match(all.title,/패밀리 재판정 4건/);
all.onClick();
await task;
assert.deepEqual(pages.map(p=>p.get('retry')),[null,null,'review','family']);
assert.deepEqual(posts.map(p=>p.id),items.map(t=>t.requestId));
assert.equal(peak,2);
assert.equal(render().progress.changed,1);
assert.equal(render().progress.total,19);
posts.length=0;
respond=()=> 'full';
action('실패 3건만 재조회').onClick();
await task;
assert.equal(pages.length,4);
assert.deepEqual(posts.map(p=>p.id),failed.map(t=>t.requestId));
assert.deepEqual(posts.map(p=>p.query.get('retry')),[null,'review','family']);
assert.deepEqual(posts.map(p=>p.query.get('mode')),['after','after','latest']);
assert.deepEqual(posts.map(p=>p.body.example),['sequence','sequence',undefined]);
assert.deepEqual(posts.map(p=>p.body.lastChecked),failed.map(t=>t.lastChecked));

// Stop partway through a mixed queue. Only unfinished jobs are resumed.
pages.length=posts.length=0;
respond=id=>id===items[0].requestId ? 429 : 'full';
action('일괄 조회 19건').onClick();
await task;
assert.equal(posts.length,2);
assert.equal(render().progress.phase,'stopped');
posts.length=0;
respond=()=> 'full';
action('이어서 조회 18건').onClick();
await task;
assert.equal(pages.length,4);
assert.deepEqual(posts.map(p=>p.id),items.filter((_,i)=>i!==1).map(t=>t.requestId));
assert.equal(posts.at(-1).query.get('retry'),'family');
assert.equal(render().progress.phase,'done');

// Cancelling the list fetch discards the partial snapshot, leaving one fresh action.
pages.length=posts.length=0;
action('일괄 조회 19건').onClick();
action('조회 중지').onClick();
await task;
assert.equal(posts.length,0);
assert.equal(pages.length,1);
action('일괄 조회 19건');
console.log('Passed single batch control, mixed groups, pagination, duplicate suppression, interruption, failed-only retries, concurrency and scope checks.');
