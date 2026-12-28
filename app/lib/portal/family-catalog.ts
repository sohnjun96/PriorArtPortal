import { iso } from './common';
import { familyRecords, type Dispatch } from './kipris';
import { docdbSerial, literatureNumber, type Catalog, type Member, type Publication } from './patent-family';
import type { Ctx } from './store';

type Row=Record<string,unknown>;
const field=(r:Row,key:string)=>String(r[key] ?? r[key[0].toLowerCase()+key.slice(1)] ?? '').trim().toUpperCase();
const digits=(s:string)=>s.replace(/[\s.,/-]/g,'');
const date=(s:string)=>{
  const day=digits(s).replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0,10)===day ? day : '';
};
const valid=(m:Member)=>/^[A-Z]{2}$/.test(m.country) && /^\d{4,16}$/.test(m.serial) && /^[A-Z]\d?$/.test(m.kind);

export function domesticNumber(doc:Publication) {
  if (doc.country!=='KR') return;
  if (/^B/.test(doc.kind) && /^\d{7}$/.test(doc.serial)) return {number:'10'+doc.serial+'0000',registration:true};
  if (/^A/.test(doc.kind) && /^(19|20)\d{9}$/.test(doc.serial)) return {number:'10'+doc.serial,registration:false};
}

export function domesticMembers(rows:Row[],number:string,registration:boolean) {
  const records=rows.map(r=>({
    application:digits(field(r,'ApplicationNumber')),open:digits(field(r,'OpeningNumber') || field(r,'OpenNumber')),
    grant:digits(field(r,'RegistrationNumber') || field(r,'RegisterNumber')),
    published:date(field(r,'OpeningDate')),granted:date(field(r,'PublicDate') || field(r,'RegistrationDate')),
  })).filter(r=>(registration?r.grant:r.open)===number && /^10\d{11}$/.test(r.application));
  if (new Set(records.map(r=>r.application)).size!==1) return [];
  return records.flatMap(r=>{
    const base={country:'KR',application:'KR'+r.application,family:''};
    return [{...base,serial:r.open,kind:'A',date:r.published},{...base,serial:r.grant,kind:'B',date:r.granted}].filter(valid);
  });
}

export function docdbMembers(rows:Row[]):Member[] {
  return rows.map(r=>{
    const country=field(r,'GazetteCountryCode');
    const office=field(r,'ApplicationCountryCode'), number=digits(field(r,'ApplicationNumber'));
    const application=/^[A-Z]{2}$/.test(office) && /^[A-Z0-9]{4,24}$/.test(number) ?
      office+number+'-'+field(r,'ApplicationKindCode') : '';
    return {country,serial:field(r,'GazetteNumber'),kind:field(r,'GazetteKindCode'),
      application,family:field(r,'FamilyIdentification'),date:date(field(r,'GazetteDate')),
      branch:/DIVISION|CONTINUATION|분할|계속출원/.test(field(r,'RelationType'))};
  }).filter(valid);
}

// The broad family services also list related documents outside the simple family.
// Membership here only permits a technical comparison, never automatic credit.
export function relatedMembers(rows:Row[]):Member[] {
  return rows.flatMap(r=>{
    const country=field(r,'CountryCode'), literature=field(r,'LiteratureNumber');
    const kind=field(r,'LiteratureKind') || literature.match(/[A-Z]\d?$/)?.[0] || field(r,'LiteratureCode');
    const number=field(r,'FamilyNumber');
    const serial=number.startsWith(country)?number.slice(2):field(r,'GazetteNumber') || field(r,'OpeningNumber');
    const application=digits(field(r,'ApplicationNumber'));
    const item={country,kind,serial,application:application?country+application:'',family:'',literature,
      date:date(field(r,'GazetteDate') || field(r,/^B/.test(kind)?'RegistrationDate':'OpeningDate'))};
    return valid(item) && /^(?:DOCDB)?FAMILY$/.test(field(r,'FamilyKind')) ? [item] : [];
  });
}

export function familyCatalog(c:Ctx,dispatch:Dispatch):Catalog {
  // Cache only public normalized bibliographic records, never PDFs, keys or examiner data.
  const memo=new Map<string,Promise<Member[]>>();
  function lookup(lookup:string,fetchRows:()=>Promise<Member[]>) {
    const known=memo.get(lookup);
    if (known) return known;
    const result=(async()=>{
      const saved=await c.first<{metadata:string}>('SELECT metadata FROM portal_family_cache WHERE lookup=? AND expires>?',lookup,iso());
      if (saved) return JSON.parse(saved.metadata) as Member[];
      const rows=await fetchRows();
      const data=JSON.stringify(rows);
      if (data.length<300000) {
        await c.sql(`INSERT INTO portal_family_cache(lookup,expires,metadata) VALUES(?,?,?)
          ON CONFLICT(lookup) DO UPDATE SET expires=excluded.expires,metadata=excluded.metadata`,
          lookup,iso((rows.length?14:1)*86400000),data).run();
      }
      return rows;
    })();
    memo.set(lookup,result);
    return result;
  }
  async function korean(doc:Publication) {
    const request=domesticNumber(doc);
    if (!request) return [];
    const {number,registration}=request;
    return lookup('kr/'+doc.key,async()=>{
      const rows=await familyRecords(registration?'registrationNumberSearchInfo':'openNumberSearchInfo',
        {[registration?'registerNumber':'openNumber']:number,docsStart:'1'},dispatch);
      return domesticMembers(rows,number,registration);
    });
  }
  return {
    korean,
    docdb(doc) {
      const gazetteNumber=docdbSerial(doc);
      return lookup('docdb/'+doc.country+gazetteNumber,async()=>{
        const rows=await familyRecords('familyInfoSearchDOCPubNumber',
          {gazetteCountryCode:doc.country,gazetteNumber},dispatch);
        const members=docdbMembers(rows);
        if (rows.length && !members.length) throw new Error('Invalid DOCDB response');
        return members;
      });
    },
    async related(doc,anchor) {
      if (doc.country==='KR') {
        const local=(await korean(doc)).find(m=>m.kind===doc.kind[0]);
        if (!local) return [];
        const applicationNumber=local.application.slice(2);
        const members=await lookup('related/kr/'+applicationNumber,async()=>
          relatedMembers(await familyRecords('patentFamilyInfo',{applicationNumber},dispatch)));
        return [local,...members.filter(m=>m.application!==local.application)];
      }
      const kind=anchor?.kind || doc.kind;
      if (!kind) return [];
      const literature= literatureNumber(doc,kind);
      return lookup('related/'+doc.country+literature,async()=>relatedMembers(
        await familyRecords('familyInfo',{countryCode:doc.country,literatureNumber:literature},dispatch)));
    },
  };
}
