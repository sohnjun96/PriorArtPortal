import { conflict, day, id, integer, iso, object, required, value } from './common';
import { activeLease } from './jobs';
import { getJob, notFound, type Ctx, type JobRow, type Policy } from './store';

type Saved = {id:string;job_id:string;version:number;author:string;delivered:string;searched:string;
  model_version:string;method_version:string;overall_md:string;shortfall:string};
type StoredCitation = {id:string;rank:number;citation:string;report_md:string};
type StoredClaim = {claims:{number:number}[]};

function citationList(input:unknown, max:number, claims:StoredClaim) {
  required(Array.isArray(input) && input.length<=max,'납품할 수 있는 문헌 수를 확인해 주세요.');
  const seen = new Set<string>();
  return input.map((entry, index) => {
    const item = object(entry);
    required(item.rank===index+1,'문헌을 1위부터 순서대로 입력해 주세요.');
    const kind = item.kind;
    required(kind==='patent'||kind==='npl','문헌 구분을 확인해 주세요.');
    const title = value(item.title,600);
    const documentNumber = kind==='patent' ? value(item.documentNumber,60).toUpperCase().replace(/[-\s./]/g,'') : '';
    if (kind==='patent') required(/^[A-Z]{2}(?=.*\d)[A-Z0-9]{5,35}$/.test(documentNumber),'국가코드를 포함한 특허 문헌번호를 입력해 주세요.');
    const bibliography = kind==='npl' ? value(item.bibliography,3000) : '';
    const signature = documentNumber || (title + bibliography).normalize('NFKC').toLowerCase().replace(/\s/g,'');
    required(!seen.has(signature),'같은 모델의 납품 목록 안에 중복 문헌이 있습니다.');
    seen.add(signature);
    const url = value(item.url,2048,true);
    if (url) required(URL.canParse(url) && ['https:','http:'].includes(new URL(url).protocol),'문헌 링크를 확인해 주세요.');
    const relatedClaims = item.relatedClaims ?? [];
    required(Array.isArray(relatedClaims) && relatedClaims.every(n=>claims.claims.some(claim=>claim.number===n)) &&
      new Set(relatedClaims).size===relatedClaims.length,'관련 청구항 번호를 확인해 주세요.');
    return {citationId:id(),rank:index+1,kind,title,documentNumber,bibliography,url,relatedClaims,
      publicationDate:item.publicationDate ? day(item.publicationDate) : '',reportMd:value(item.reportMd,30000)};
  });
}

export async function deliver(c:Ctx,jobId:string,edit=false) {
  c.allow(c.staff);
  return c.once(async () => {
    const row = await getJob(c,jobId);
    if (edit) {
      c.allow(row.assignee===c.actor.id);
      if (row.state!=='delivered'||row.version!==c.body.version||row.evaluated)
        throw conflict('평가가 시작되었거나 버전이 변경되어 수정할 수 없습니다.');
    } else activeLease(c,row);
    const data = object(c.body.payload);
    required(data.model===row.model && data.claimSetId===row.claim_id,'작업의 모델과 청구범위가 일치하지 않습니다.');
    const modelVersion = value(data.modelVersion,120), methodVersion = value(data.methodVersion,120);
    const searchedAt = value(data.searchedAt,45);
    required(/^\d{4}-\d{2}-\d{2}T/.test(searchedAt) && Number.isFinite(Date.parse(searchedAt)) &&
      Date.parse(searchedAt)<=Date.now()+300000,'검색 완료 일시를 확인해 주세요.');
    const overallReport = value(data.overallReportMd,120000);
    const claims = await c.first<{claims:string}>('SELECT claims FROM portal_requests WHERE id=?',row.request_id);
    if (!claims) throw notFound();
    const {maxCitations} = JSON.parse(row.policy) as Policy;
    const citations = citationList(data.citations,maxCitations,JSON.parse(claims.claims));
    const shortfall = value(data.shortfallReason,1000,citations.length===maxCitations);
    const version = row.version+1, resultVersionId = id(), deliveredAt = iso();
    const update = edit
      ? c.sql(`UPDATE portal_jobs SET result_id=?,version=version+1,revision=revision+1
        WHERE id=? AND revision=? AND state='delivered' AND assignee=? AND NOT EXISTS
        (SELECT 1 FROM portal_evaluations WHERE result_id=portal_jobs.result_id)`,
        resultVersionId,row.id,row.revision,c.actor.id)
      : c.sql(`UPDATE portal_jobs SET result_id=?,state='delivered',lease=NULL,expires=NULL,version=1,revision=revision+1
        WHERE id=? AND revision=? AND state='in_progress' AND assignee=? AND lease=? AND expires>strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
        resultVersionId,row.id,row.revision,c.actor.id,row.lease);
    return {statements:[update,c.guard(),
      c.sql('INSERT INTO portal_results VALUES(?,?,?,?,?,?,?,?,?,?)',resultVersionId,row.id,version,c.actor.id,deliveredAt,
        new Date(searchedAt).toISOString(),modelVersion,methodVersion,overallReport,shortfall),
      ...citations.map(({citationId,reportMd,...info})=>c.sql('INSERT INTO portal_citations VALUES(?,?,?,?,?)',
        citationId,resultVersionId,info.rank,JSON.stringify(info),reportMd)),
      c.event(resultVersionId,'v'+version),
    ],response:{resultId:row.id,resultVersionId,version,deliveredAt}};
  });
}

async function exportReports(c:Ctx, saved:Saved, citations:StoredCitation[]) {
  const format = c.query.get('format') || 'md', part = c.query.get('part') || 'overall';
  const rank = Number(c.query.get('rank'));
  const documents = [{file:'overall.md',md:saved.overall_md}, ...citations.map(row => ({
    file:'citation-'+row.rank+'.md',md:row.report_md,
  }))];
  const selected = part==='combined' ? documents : part==='overall' ? [documents[0]] :
    part==='citation' && Number.isInteger(rank) && rank>0 && rank<documents.length ? [documents[rank]] : [];
  required(selected.length && ['md','zip'].includes(format),'다운로드 형식이나 문헌 순위를 확인해 주세요.');
  const headers = {'Content-Disposition':'attachment; filename="report-'+saved.job_id+'-v'+saved.version+'-'+
    (part==='citation'?'citation-'+rank:part)+'.'+format+'"'};
  if (format==='zip') {
    const {default:JSZip} = await import('jszip');
    const zip = new JSZip();
    for(const item of selected) zip.file(item.file,item.md);
    return new Response(await zip.generateAsync({type:'arraybuffer'}),{headers:{...headers,'Content-Type':'application/zip'}});
  }
  return new Response(selected.map(item=>item.md).join('\n\n---\n\n'),{headers:{...headers,'Content-Type':'text/markdown; charset=utf-8'}});
}

async function evaluation(c:Ctx, row:JobRow, saved:Saved, citations:StoredCitation[]) {
  c.allow(row.owner===c.actor.id || (c.admin && c.method==='GET'));
  if (c.method==='GET') {
    const evaluation = await c.first<{comment:string;updated:string}>('SELECT comment,updated FROM portal_evaluations WHERE result_id=?', saved.id);
    if (!evaluation) return {evaluation:null};
    const ratings = await c.all<{citationId:string;rank:number;score:number;cited:number|null}>(
      `SELECT c.id AS citationId,c.rank,r.score,r.cited FROM portal_citations c JOIN portal_ratings r ON r.citation_id=c.id
       WHERE c.result_id=? ORDER BY c.rank`,saved.id);
    return {evaluation:{...evaluation,resultVersionId:saved.id,ratings:ratings.map(item=>({...item,cited:item.cited==null?null:!!item.cited}))}};
  }
  if (c.body.resultVersionId!==saved.id||row.result_id!==saved.id) throw conflict('최신 납품본을 다시 열어 평가해 주세요.');
  const input = c.body.ratings;
  required(Array.isArray(input) && input.length===citations.length,'각 문헌의 평가를 입력해 주세요.');
  const ratings = input.map((raw,i)=>{
    const item = object(raw);
    required(item.citationId===citations[i].id && item.rank===citations[i].rank,'문헌별 평가 순서와 식별값을 확인해 주세요.');
    required(item.cited===null||typeof item.cited==='boolean','인용 여부를 확인해 주세요.');
    return {citationId:citations[i].id,score:integer(item.score,1,5),cited:item.cited==null ? null : Number(item.cited)};
  });
  const updated = iso();
  await c.commit([
    c.sql(`INSERT INTO portal_evaluations (result_id,owner,comment,updated)
      SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM portal_jobs WHERE id=? AND result_id=? AND state='delivered')
      ON CONFLICT(result_id) DO UPDATE SET comment=excluded.comment,updated=excluded.updated`,
      saved.id,c.actor.id,value(c.body.comment,6000,true),updated,row.id,saved.id),c.guard(),
    ...ratings.map(r=>c.sql(`INSERT INTO portal_ratings VALUES(?,?,?,?)
      ON CONFLICT(citation_id) DO UPDATE SET score=excluded.score,cited=excluded.cited`,r.citationId,saved.id,r.score,r.cited)),
    c.event(saved.id),
  ]);
  return {resultVersionId:saved.id,updated};
}

export async function resultRoute(c:Ctx, resultId:string, part?:string) {
  // One model job has one logical result. Its immutable versions have independent IDs.
  if (c.method==='PUT' && !part) return deliver(c,resultId,true);
  const row = await getJob(c,resultId);
  c.allow(c.staff || row.owner===c.actor.id);
  if (!row.result_id) throw notFound();
  const version = c.query.has('version') ? integer(Number(c.query.get('version')),1,row.version) : row.version;
  const saved = await c.first<Saved>('SELECT * FROM portal_results WHERE job_id=? AND version=?',row.id,version);
  if (!saved) throw notFound();
  const citations = await c.all<StoredCitation>('SELECT * FROM portal_citations WHERE result_id=? ORDER BY rank',saved.id);
  if (part==='evaluation' && ['GET','PUT'].includes(c.method)) return evaluation(c,row,saved,citations);
  if (c.method!=='GET') throw notFound();
  if (part==='download') return exportReports(c,saved,citations);
  if (part) throw notFound();
  return {resultId,jobId:row.id,version,resultVersionId:saved.id,deliveredAt:saved.delivered,
    canEdit:version===row.version && c.staff && row.assignee===c.actor.id && !row.evaluated,
    canEvaluate:version===row.version && row.owner===c.actor.id,
    payload:{claimSetId:row.claim_id,model:row.model,modelVersion:saved.model_version,methodVersion:saved.method_version,
      searchedAt:saved.searched,overallReportMd:saved.overall_md,shortfallReason:saved.shortfall,
      citations:citations.map(item=>({...JSON.parse(item.citation),citationId:item.id,reportMd:item.report_md}))}};
}
