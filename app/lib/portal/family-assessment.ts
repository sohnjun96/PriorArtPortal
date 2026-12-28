import { iso, PortalError } from './common';
import { familyCatalog } from './family-catalog';
import { technicalVerifier } from './family-evidence';
import { examinationNoticePdf, examinationNotices } from './kipris';
import { paceNoticeCall } from './notice-checks';
import { readNoticePdf } from './notice-pdf';
import { enrichNotice, type Catalog, type Member } from './patent-family';
import type { Ctx } from './store';
import { evaluate, selectHistory, type Assessment, type Delivered, type NoticeSource } from './utilization';

// Synthetic pairs for the sandbox. Never share the public metadata cache with a demo.
const practice:Catalog={
  async korean(doc) {
    if (!['KR20190009991A','KR2999991B'].includes(doc.key)) return [];
    const base={country:'KR',application:'KR1020180099991',family:'',date:'2019-02-01'};
    return [{...base,serial:'20190009991',kind:'A'},{...base,serial:'2999991',kind:'B'}];
  },
  async docdb(doc) {
    const family:Member[]=[
      {country:'US',serial:'20160099987',kind:'A1',application:'US10000001',family:'99999901',date:'2016-02-01'},
      {country:'KR',serial:'20190009991',kind:'A',application:'KR1020180099991',family:'99999901',date:'2019-02-01'},
      {country:'WO',serial:'2015999991',kind:'A1',application:'WO10000001',family:'99999901',date:'2015-01-01'},
    ];
    return family.some(m=>m.country===doc.country && m.serial===doc.serial) ? family : [];
  },
  async related() { return []; },
};

export function familyFailure(error:unknown) {
  if (error instanceof PortalError && [429,503].includes(error.status)) return error;
  return new PortalError(502,'공보·패밀리 관계를 확인하지 못해 기존 판정을 유지했습니다.','FAMILY_LOOKUP_FAILED');
}

// Old assessments already contain the selected dispatch, all citation labels and
// the novelty findings. Only a possible technical match needs the original reasons.
export async function withFamilies(c:Ctx,row:{number:string;referenceDate:string},base:Assessment,
  deliveries:Delivered[],sources?:NoticeSource[]):Promise<Assessment> {
  const plan=selectHistory(base.history,base.mode,base.requested);
  const pace=(send:()=>Promise<Response>)=>paceNoticeCall(c.db,send);
  const catalog=base.sample ? practice : familyCatalog(c,pace);
  const analyses=[];
  for (const [index,notice] of base.notices.entries()) {
    if (!sources && index>0) { analyses.push(notice); continue; }
    const verify=base.sample ? async()=>undefined : technicalVerifier(catalog,pace,async()=>{
      const source=sources?.[index] ?? (await examinationNotices(row.number,[notice.event],pace))[0];
      if (source.reasons.trim()) return source.reasons;
      const bytes=await examinationNoticePdf(row.number,notice.event,pace);
      return bytes ? (await readNoticePdf(bytes,row.number,source))?.reasons ?? '' : '';
    });
    analyses.push(await enrichNotice(notice,deliveries,row.referenceDate,catalog,verify));
  }
  const score=evaluate(plan,analyses,deliveries);
  return {...base,...score,family:{version:1,checked:iso(),before:base.grade}};
}
