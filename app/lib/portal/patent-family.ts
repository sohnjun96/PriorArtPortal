import { directMatch, patentNumber, type Analysis, type Delivered, type FamilyLink, type Finding } from './utilization';

export type Publication = {key:string; country:string; serial:string; kind:string; name:string};
export type Member = {
  country:string; serial:string; kind:string; application:string; family:string; date:string;
  literature?:string; branch?:boolean;
};
export type Relationship = {basis:'application'|'simple'|'candidate'; source:string; member:Member; anchor:Member};
export type Catalog = {
  korean:(doc:Publication)=>Promise<Member[]>;
  docdb:(doc:Publication)=>Promise<Member[]>;
  related:(doc:Publication,anchor?:Member)=>Promise<Member[]>;
};
export type Verify = (ref:Finding, supplied:Publication, relation:Relationship)=>Promise<FamilyLink['evidence']>;

export function publication(name:string):Publication|undefined {
  const key=patentNumber(name);
  const match=/^([A-Z]{2})(\d+)([A-Z]\d?)?$/.exec(key);
  if (!match) return;
  const [,country,number]=match;
  let serial=number;
  let kind=match[3] || '';
  if (country==='KR' && /^10\d{7}0000$/.test(serial) && (/^B/.test(kind) || /등록/.test(name)))
    serial=serial.slice(2,-4);
  if (!kind && /공개|공표/.test(name)) kind='A';
  if (!kind && /등록/.test(name)) kind='B';
  if (!kind && country==='KR') kind=serial.length===7?'B':serial.length===11?'A':'';
  return {key,country,serial,kind,name};
}

// DOCDB omits the extra zero in many US annual publication numbers.
// LTRTNO uses a four digit year plus eight serial digits for annual publications.
export function docdbSerial(doc:Publication) {
  const {country,serial}=doc;
  return country==='US' && /^(19|20)\d{2}0\d{6}$/.test(serial) ? serial.slice(0,4)+serial.slice(5) : serial;
}
export function literatureNumber(doc:Publication,kind:string) {
  const annual=/^(19|20)\d{2}\d{6,7}$/.test(doc.serial) && !/^B/.test(kind);
  const serial=annual ? doc.serial.slice(0,4)+doc.serial.slice(4).padStart(8,'0') : doc.serial.padStart(12,'0');
  return serial+(/^[AB]$/.test(kind) ? kind+'1' : kind);
}

function corresponds(doc:Publication, row:Member) {
  if (doc.country!==row.country || !row.serial || !row.kind) return false;
  if (doc.kind && doc.kind!==row.kind && !(doc.kind.length===1 && row.kind===doc.kind+'1') &&
      !(row.kind.length===1 && doc.kind===row.kind+'1') &&
      !(!/[A-Z]\d?$/i.test(doc.key) && doc.kind===row.kind[0])) return false;
  const serial=row.serial;
  if (doc.country==='KR') {
    if (serial===doc.serial) return true;
    if (row.kind.startsWith('B')) return serial==='10'+doc.serial || serial==='10'+doc.serial+'0000';
    return serial==='10'+doc.serial;
  }
  return serial===docdbSerial(doc) || serial===doc.serial ||
    (['US','JP','EP'].includes(doc.country) && serial.replace(/^0+/,'')===doc.serial.replace(/^0+/,''));
}

function unique(doc:Publication,rows:Member[]) {
  const matches=rows.filter(r=>corresponds(doc,r));
  const ids=new Set(matches.map(r=>[r.family,r.application,r.kind,r.date].join('/')));
  return ids.size===1 ? matches[0] : undefined;
}

function relationship(doc:Publication, other:Publication, rows:Member[], broad=false):Relationship|undefined {
  const anchor=unique(doc,rows);
  if (!anchor) return;
  const members=rows.filter(row=>broad || row.family===anchor.family);
  const member=unique(other,members);
  if (!member) return;
  if (broad) return {basis:'candidate',source:'KIPRIS 패밀리 연계',member,anchor};
  if (!anchor.application || !member.application) return;
  if (anchor.country===member.country && anchor.application===member.application)
    return {basis:'application',source:'동일 출원 '+anchor.application,member,anchor};
  if (!anchor.family || !/^[1-9]\d*$/.test(anchor.family)) return;
  // DOCDB can group domestic divisions and continuations with a parent.
  // Never transfer a match across two filings in the same jurisdiction.
  const branch=[anchor,member].some(m=>m.branch || members.some(r=>r.country===m.country &&
    (r.branch || !r.application || r.application!==m.application)));
  return {basis:branch?'candidate':'simple',source:'DOCDB '+anchor.family,member,anchor};
}

function unresolved(ref:Finding,deliveries:Delivered[]) {
  const docs=new Map<string,Publication & {models:string[]}>();
  if (ref.kind!=='patent') return docs;
  const key=patentNumber(ref.name);
  if (!key) return docs;
  for (const {model,citations} of deliveries) {
    const patents=citations.filter(c=>c.kind==='patent');
    if (patents.some(c=>directMatch(key,patentNumber(c.name)))) continue;
    for (const doc of patents) {
      const candidate=publication(doc.name);
      if (!candidate) continue;
      const known=docs.get(candidate.key);
      if (!known) docs.set(candidate.key,{...candidate,models:[model]});
      else if (!known.models.includes(model)) known.models.push(model);
    }
  }
  return docs;
}

// First bind the exact cited publication to the returned record. A family ID
// floating elsewhere in a search result is never evidence for this citation.
export async function compareFamily(ref:Finding, deliveries:Delivered[], cutoff:string,
  catalog:Catalog, verify:Verify):Promise<FamilyLink[]> {
  const remaining=unresolved(ref,deliveries);
  const doc=publication(ref.name);
  if (!doc || !remaining.size) return [];
  const links:FamilyLink[]=[];
  const covered=new Set<string>();
  async function check(anchor:Publication,rows:Member[], broad=false) {
    for (const [key,other] of remaining) {
      const {models}=other;
      if (models.every(model=>covered.has(model))) continue;
      const relation=relationship(anchor,other,rows,broad);
      if (!relation) continue;
      remaining.delete(key);
      const {basis,source,member}=relation;
      if (basis==='candidate' && !member.date) {
        const dated=other.country==='KR' ? await catalog.korean(other) : await catalog.docdb(other);
        relation.member={...member,date:unique(other,dated)?.date ?? ''};
      }
      const date=relation.member.date;
      const link={key,name:other.name,source,date:date || undefined,models};
      if (date && date>=cutoff) {
        links.push({...link,basis:'review',reason:'납품 공보의 발행일이 검색 기준일보다 앞서지 않습니다.'});
      } else if (basis==='candidate') {
        const evidence=date && date<cutoff ? await verify(ref,other,relation) : undefined;
        links.push(evidence ? {...link,basis:'technical',evidence} :
          {...link,basis:'review',reason:date?'분할·계속출원 또는 연계 문헌의 인용 구성 확인이 필요합니다.':'납품 공보의 발행일을 확인할 수 없습니다.'});
      } else {
        links.push({...link,basis});
      }
      if (links.at(-1)?.basis!=='review') models.forEach(model=>covered.add(model));
    }
    // One confirmed reference is sufficient per model and per cited document.
    for (const [key,d] of remaining) if (d.models.every(model=>covered.has(model))) remaining.delete(key);
  }
  let kr:Member[]=[];
  if (doc.country==='KR' && [...remaining.values()].some(d=>d.country==='KR' && d.kind[0]!==doc.kind[0])) {
    kr=await catalog.korean(doc);
    await check(doc,kr);
  }
  if (!remaining.size) return links;
  const rows=await catalog.docdb(doc);
  await check(doc,rows);
  if (remaining.size) {
    const related=await catalog.related(doc,unique(doc,kr) ?? unique(doc,rows));
    await check(doc,related,true);
  }
  return links;
}

export async function enrichNotice(notice:Analysis,deliveries:Delivered[],cutoff:string,catalog:Catalog,verify:Verify) {
  if (notice.kind!=='cited') return notice;
  const findings:Finding[]=[];
  for (const ref of notice.findings) {
    const links=await compareFamily(ref,deliveries,cutoff,catalog,verify);
    findings.push(links.length ? {...ref,links} : ref);
  }
  return {...notice,findings};
}
