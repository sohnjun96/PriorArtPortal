// Offline by default. --live additionally checks published examples in an isolated 샘플 context.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import * as xml from 'fast-xml-parser';
import ts from 'typescript';

function load(file,imports={}) {
  const {outputText}=ts.transpileModule(readFileSync('app/lib/'+file+'.ts','utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  });
  const exports={};
  runInThisContext('(function(require,exports){'+outputText+'\n})')(id=>{
    assert.ok(Object.hasOwn(imports,id),id);
    return imports[id];
  },exports);
  return exports;
}
const common=load('portal/common');
let live=false;
const env={envValue:name=>live ? process.env[name]?.trim() : 'sandbox-key'};
const kipris=load('portal/kipris',{
  'fast-xml-parser':xml,'@/app/lib/patent-number':load('patent-number'),
  '@/app/lib/patent-document':load('patent-document',{'fast-xml-parser':xml}),
  '@/app/lib/db':{recordApiUsage:async()=>{},WORKSPACE_USER_ID:'샘플'},
  '@/app/lib/kipris-usage':{recordKiprisApiCall(){}},'@/app/lib/runtime-env':env,
  './common':common,'./claim-history':load('portal/claim-history',{'./common':common}),
});
const scoring=load('portal/utilization');
const family=load('portal/patent-family',{'./utilization':scoring});
const {familyCatalog,docdbMembers,domesticMembers}=load('portal/family-catalog',{
  './common':common,'./kipris':kipris,'./patent-family':family,
});
const {groundedComparison,correctCover}=load('portal/family-evidence',{
  './kipris':kipris,'./patent-family':family,'./notice-openai':{},'@/app/lib/runtime-env':env,
});
const day='2020-01-01';
const finding=name=>({kind:'patent',name,label:'인용발명 1',novelty:true,noveltyEvidence:'',evidence:''});
const deliveries=(...names)=>names.map((name,i)=>({model:['chatgpt','claude'][i],version:1,delivered:'2026-01-03',
  citations:[{rank:1,kind:'patent',name}]}));
const grant='KR102345678B1',pub='KR20190001234A',ep='EP2412099A1',us='US20100244927A1';
const kr={ApplicationNumber:'1020180000001',OpeningNumber:'1020190001234',RegistrationNumber:'1023456780000',
  OpeningDate:'20190501',PublicDate:'20191201'};
const member=(cc,serial,kind,app,group='42343590')=>({
  gazetteCountryCode:cc,gazetteNumber:serial,gazetteKindCode:kind,gazetteDate:'20120505',
  applicationCountryCode:cc,applicationNumber:app,applicationKindCode:'A',familyIdentification:group,
});
const e=member('EP','2412099','A1','10728008');
const u=member('US','2010244927','A1','12345678');
const g=member('US','7965134','B2','12345678');
const branch=member('US','2010999955','A1','98765432');
const calls=[],cache=new Map();
const ctx={bureau:'샘플',first:async(_,key)=>cache.get(key),
  sql:(_,key,expires,metadata)=>({run:async()=>cache.set(key,{metadata,expires})})};
const tag=(name,row)=>'<'+name+'>'+Object.entries(row).map(([k,v])=>'<'+k+'>'+v+'</'+k+'>').join('')+'</'+name+'>';
const dispatch=async send=>{calls.push('pace');return send();};
const no=async()=>assert.fail('unnecessary extra lookup');
const original=globalThis.fetch;
let failure=false;
try {
  globalThis.fetch=async(input,init)=>{
    const url=new URL(input);
    assert.equal(url.origin,'https://plus.kipris.or.kr');
    assert.equal(init.redirect,'manual');
    const op=url.pathname.split('/').at(-1);
    const query=url.searchParams;
    assert.equal(query.get('accessKey'),'sandbox-key');
    calls.push(op);
    let items;
    if (failure) return new Response('<response><header><resultCode>03</resultCode></header></response>');
    if (op==='familyInfoSearchDOCPubNumber') {
      assert.equal(query.get('gazetteCountryCode'),'US');
      assert.equal(query.get('gazetteNumber'),'2010244927');
      items=[u,g,e].map(r=>tag(op,r)).join('');
    } else {
      assert.ok(['openNumberSearchInfo','registrationNumberSearchInfo'].includes(op));
      assert.equal(query.get('docsStart'),'1');
      if (op==='openNumberSearchInfo') assert.equal(query.get('openNumber'),kr.OpeningNumber);
      else assert.equal(query.get('registerNumber'),kr.RegistrationNumber);
      items=tag('PatentUtilityInfo',kr);
    }
    return new Response('<response><header><resultCode/><resultMsg/></header><body><items>'+items+'</items></body></response>');
  };
  const compare=(a,b,source=familyCatalog(ctx,dispatch),verify=no,cutoff=day)=>
    family.compareFamily(finding(a),deliveries(b),cutoff,source,verify);
  assert.deepEqual(await compare(pub,pub),[]);
  assert.equal(calls.length,0);
  assert.equal((await compare(grant,pub))[0].basis,'application');
  assert.equal((await compare(pub,grant))[0].source,'동일 출원 KR1020180000001');
  assert.equal((await compare('미국 공개특허공보 제2010/0244927호',ep))[0].basis,'simple');
  assert.equal((await compare(us,'US7965134B2'))[0].basis,'application');
  assert.equal((await compare(grant,pub,undefined,no,'2019-05-01'))[0].basis,'review');
  assert.deepEqual(calls,['pace','registrationNumberSearchInfo','pace','openNumberSearchInfo','pace','familyInfoSearchDOCPubNumber']);
  assert.ok(!JSON.stringify([...cache]).includes('sandbox-key'));
  assert.deepEqual(domesticMembers([kr,{...kr,ApplicationNumber:'1020180000002'}],kr.OpeningNumber,false),[]);
  const source=(rows,others=[])=>({docdb:async()=>docdbMembers(rows),korean:no,related:async()=>docdbMembers(others)});
  for (const rows of [[e],[u,{...e,familyIdentification:'37'}],[u,{...e,gazetteKindCode:'B1'}],[u,e,{...u,familyIdentification:'18'}]])
    assert.deepEqual(await compare(us,ep,source(rows)),[]);
  const proof={supported:true,notice:'인용발명 1의 조명 제어부가 실내 조도에 따라 전원 전압을 제어합니다.',
    cited:'도 3의 제어부는 광센서의 측정값에 대응하여 전원 전압을 제어한다.',
    supplied:'FIG. 3 illustrates voltage control according to the measured light intensity.'};
  const grounded=result=>groundedComparison(result,'인용발명 1',result.notice,proof.cited,proof.supplied);
  assert.ok(grounded(proof));
  assert.equal(grounded({...proof,supported:false}),undefined);
  assert.equal(grounded({...proof,notice:proof.notice.replace('1','10')}),undefined);
  assert.equal(grounded({...proof,cited:proof.cited+'허위 근거'}),undefined);
  assert.ok(correctCover('US 2010/0244927 A1',family.publication(us),'A1'));
  assert.equal(correctCover('US 2010/0244927 B2',family.publication(us),'A1'),false);
  for (const catalog of [source([e,u,branch]),source([u],[e,u])]) {
    assert.equal((await compare(us,ep,catalog,async()=>undefined))[0].basis,'review');
    const [link]=await compare(us,ep,catalog,async()=>grounded(proof));
    assert.equal(link.basis,'technical');
    assert.equal(link.evidence.supplied,proof.supplied);
  }
  const event={kind:'notice',date:'2026-01-02',sendNumber:'1'};
  const plan=scoring.selectHistory([event],'after','2026-01-01');
  const delivery=deliveries(us,ep);
  const notice={kind:'cited',findings:[finding(us)],event};
  const enriched=await family.enrichNotice(notice,delivery,day,source([e,u]),no);
  const result=scoring.evaluate(plan,[enriched],delivery);
  assert.deepEqual(result.models.map(m=>[m.grade,m.novelty]),[['full',true],['full',true]]);
  assert.deepEqual([result.grade,result.matched,result.total],['full',1,1]);
  assert.equal(result.notices[0].findings[0].matches[1].link,0);
  const uncertain=await family.enrichNotice(notice,delivery,day,source([e,u,branch]),async()=>undefined);
  assert.deepEqual(scoring.evaluate(plan,[uncertain],delivery).models.map(m=>m.grade),['full','none']);
  failure=true;
  await assert.rejects(compare('DE1000009A1',us));
  assert.equal(cache.size,3);
  console.log('Passed same application, DOCDB, branch and extended evidence, page identity, cache, pacing and model credit.');
} finally {globalThis.fetch=original;}

// Only identifiers from the public examples for openNumberSearchInfo and
// familyInfoSearchDOCPubNumber. Do not log response bodies, URLs or credentials.
if (process.argv.includes('--live')) {
  live=true;
  cache.clear();
  const read=familyCatalog(ctx,async send=>{
    await new Promise(resolve=>setTimeout(resolve,100));
    return send();
  });
  let stage='domestic';
  try {
    const a='KR20230010262A',b='KR102507904B1';
    for (const [left,right] of [[a,b],[b,a]]) {
      const [hit]=await family.compareFamily(finding(left),deliveries(right),'2026-01-01',
        {korean:read.korean,docdb:no,related:no},no);
      assert.equal(hit?.basis,'application');
    }
    console.log('PASS 샘플 KR publication and registration, both directions.');
    stage='DOCDB';
    const [hit]=await family.compareFamily(finding(ep),deliveries('WO2010111542A1'),'2026-01-01',
      {korean:no,docdb:read.docdb,related:no},no);
    assert.equal(hit?.basis,'simple');
    console.log('PASS 샘플 DOCDB EP and WO family.');
  } catch {
    console.error('샘플 KIPRIS Plus check failed at '+stage);
    process.exitCode=1;
  }
}
