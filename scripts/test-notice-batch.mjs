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
const stats={total:{delivered:19,checked:0},waiting:0,retryable:2,awaiting:2};
const posts=[], pages=[];
let active=0, peak=0, respond;
async function sampleFetch(path,options) {
  const url=new URL(path,'http://localhost');
  assert.equal(url.searchParams.get('bureau'),bureau);
  if (options.method==='GET') {
    pages.push(url.searchParams);
    return Response.json(url.searchParams.has('cursor')
      ? {items:items.slice(10),cursor:''} : {items:items.slice(0,10),cursor:'more'});
  }
  const id=url.pathname.split('/').at(-2);
  posts.push({id,path:url.pathname,query:url.searchParams,body:JSON.parse(options.body)});
  peak=Math.max(peak,++active);
  await new Promise(resolve=>setImmediate(resolve));
  active--;
  const outcome=respond(id);
  return typeof outcome==='number' ? Response.json({error:'조회 오류'},{status:outcome}) : Response.json({outcome});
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
  const fileName=name+'.tsx';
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
const common=component('common',{'@/app/components/app-icon':{},'@/app/lib/portal/job-states':{jobStateNames:{}}});
const {useNoticeBatch:batchHook,NoticeBatch}=component('notice-batch',{
  './common':common,'@/app/lib/portal/assessment-sample':{examples:{sequence:'샘플'}},
});
function render(query=filter) {
  cursor=0;
  return batchHook(query);
}
const label=button=>[button.props.children].flat().join('');
function retryButton() {
  const panel=NoticeBatch({stats,batch:render()});
  const buttons=panel.props.children[0].props.children.filter(child=>child?.type==='button');
  return buttons.find(button=>label(button).includes('건만 재조회'));
}

for (const review of [false,true,'family']) {
  const family=review==='family';
  if (family) items[0].mode='latest';
  pages.length=posts.length=peak=0;
  const failed=items.slice(6);
  respond=id=>failed.some(item=>item.requestId===id) ? 502 : 'waiting';
  render().start(review);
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
  assert.equal(label(retryButton()),'실패 13건만 재조회');

  let expected=failed;
  if (review) {
    // A quota error stops new work. Keep the original failures that never got a retry.
    posts.length=0;
    respond=id=>id===failed[0].requestId ? 429 : 'skipped';
    retryButton().props.onClick();
    await task;
    assert.equal(posts.length,2);
    assert.equal(render().progress.phase,'stopped');
    assert.equal(render().progress.skipped,1);
    assert.equal(label(retryButton()),'실패 12건만 재조회');
    expected=failed.filter(item=>item!==failed[1]);
  }

  posts.length=0;
  respond=()=> 'full';
  retryButton().props.onClick();
  await task;
  assert.deepEqual(posts.map(p=>p.id),expected.map(item=>item.requestId));
  assert.equal(peak,2);
  assert.equal(pages.length,2,'Retries must not reload all eligible requests');
  for (const [i,{path,query,body}] of posts.entries()) {
    const item=expected[i];
    assert.equal(path,'/api/v1'+(item.demo ? '/admin/deliveries' : '')+'/requests/'+item.requestId+'/utilization');
    assert.equal(query.get('batch'),'1');
    assert.equal(query.get('retry'),family ? 'family' : review ? 'review' : null);
    assert.equal(body.lastChecked,item.lastChecked);
  }
  assert.equal(render().progress.failed,0);
  assert.equal(retryButton(),undefined);
}
console.log('Passed sample batch concurrency, failed-only retries, interruption, review and family modes, and scope checks.');
