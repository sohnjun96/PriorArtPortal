import { bibliographyFields } from './citations';
import { id, integer, iso, object, required } from './common';
import { jobPublication } from './jobs';
import { deliver } from './results';
import { notFound, type Ctx } from './store';

const capacity = 5;
// Find active jobs first so the cost of polling does not grow with delivery history.
const active = `a.id IN (SELECT lease FROM portal_jobs WHERE state='in_progress' AND assignee=?)`;
const from = `FROM portal_pc_assignments a JOIN portal_requests r ON r.id=a.request_id`;
const scope = `a.key_id=? AND r.bureau=? AND r.cancelled IS NULL AND ${active}`;

type Assigned = {
  assignmentId:string; requestId:string; applicationNumber:string; requestedAt:string;
  jobId:string; model:string; state:string; assigned:number;
};
type InputRow = {
  assignmentId:string; claims:string; referenceDate:string; notes:string; maxDocuments:number;
};
type ClaimSet = {claimSetId:string;versionLabel:string;claims:{number:number;text:string}[]};

function requestInput(row:InputRow) {
  const source = JSON.parse(row.claims) as ClaimSet;
  return {
    claimSetId:source.claimSetId,versionLabel:source.versionLabel,claims:source.claims,
    searchReferenceDate:row.referenceDate,searchNotes:row.notes,maxDocuments:row.maxDocuments,
  };
}

// One D1 batch serializes the capacity check, FIFO selection and all model claims.
// A retry reconciles the key's active set instead of claiming another N requests.
export async function syncAssignments(c:Ctx, keyId:string, origin:string) {
  const {limit:requested=capacity, knownAssignmentIds:known=[]} = c.body;
  const limit = integer(requested,0,capacity);
  required(Array.isArray(known) && known.length<=capacity &&
    known.every(v => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v)) &&
    Object.keys(c.body).every(k => k === 'limit' || k === 'knownAssignmentIds'),'동기화 옵션을 확인해 주세요.');
  const batch = id(), time = iso();
  const args = [keyId,c.bureau,c.actor.id];
  const writes = limit ? [
    c.sql(`INSERT INTO portal_pc_assignments(id,request_id,key_id,batch_id,created)
      SELECT lower(hex(randomblob(16))),r.id,?,?,?
      FROM (SELECT DISTINCT request_id FROM portal_jobs WHERE state='queued') waiting
      JOIN portal_requests r ON r.id=waiting.request_id
      WHERE r.bureau=? AND r.cancelled IS NULL
        AND NOT EXISTS (SELECT 1 FROM portal_jobs j WHERE j.request_id=r.id AND j.state='in_progress')
        AND EXISTS (SELECT 1 FROM portal_api_keys WHERE id=? AND user_id=? AND bureau=? AND revoked_at IS NULL)
      ORDER BY r.created,r.rowid
      LIMIT max(0,?-(SELECT count(*) FROM portal_pc_assignments a WHERE a.key_id=? AND ${active}))`,
      keyId,batch,time,c.bureau,keyId,c.actor.id,c.bureau,limit,keyId,c.actor.id),
    c.sql(`UPDATE portal_jobs AS j SET state='in_progress',assignee=?,lease=a.id,
      expires=NULL,failure=NULL,revision=j.revision+1
      FROM portal_pc_assignments a WHERE a.batch_id=? AND j.request_id=a.request_id AND j.state='queued'`,
      c.actor.id,batch),
    c.sql(`INSERT INTO portal_events
      SELECT lower(hex(randomblob(16))),?,?,?,a.request_id,?,a.id
      FROM portal_pc_assignments a WHERE a.batch_id=?`,c.actor.id,c.bureau,'POST '+c.path,time,batch),
  ] : [];
  // Do not duplicate large claim sets for each model or return the input again on each poll.
  const queries = [
    c.sql(`SELECT a.id AS assignmentId,r.id AS requestId,r.number AS applicationNumber,r.created AS requestedAt,
      m.id AS jobId,m.model,m.state,m.lease IS a.id AS assigned
      ${from} JOIN portal_jobs m ON m.request_id=r.id WHERE ${scope}
      ORDER BY r.created,r.rowid,m.rowid`,...args),
    c.sql(`SELECT a.id AS assignmentId,r.claims,r.reference_date AS referenceDate,r.notes,
      json_extract(r.policy,'$.maxCitations') AS maxDocuments
      ${from} WHERE ${scope}
      AND a.id NOT IN (SELECT value FROM json_each(?))`,...args,JSON.stringify(known)),
  ];
  const results = await c.db.batch([...writes,...queries]);
  const jobs = results[writes.length].results as Assigned[];
  const inputs = new Map((results[writes.length+1].results as InputRow[])
    .map(row=>[row.assignmentId,requestInput(row)]));
  const items = [...new Set(jobs.map(row=>row.assignmentId))].map(assignmentId=>{
    const group = jobs.filter(row=>row.assignmentId===assignmentId);
    const row = group[0];
    return {
      assignmentId,requestId:row.requestId,applicationNumber:row.applicationNumber,requestedAt:row.requestedAt,
      publicationUrl:`${origin}/api/v2/assignments/${assignmentId}/publication?${new URLSearchParams({bureau:c.bureau})}`,
      models:group.map(m=>({jobId:m.jobId,name:m.model,state:m.state,assigned:!!m.assigned})),
      input:inputs.get(assignmentId),
    };
  });
  return {limit,items};
}

export async function assignmentPublication(c:Ctx, keyId:string, assignmentId:string) {
  // The client cannot supply an arbitrary application number or a provider URL.
  const current = () => c.first<{number:string}>(`SELECT r.number ${from}
    JOIN portal_api_keys k ON k.id=a.key_id AND k.revoked_at IS NULL
    WHERE a.id=? AND ${scope}`,assignmentId,keyId,c.bureau,c.actor.id);
  const assignment = await current();
  if (!assignment) throw notFound();
  const response = await jobPublication(c.bureau,assignment.number);
  // A recall, key revocation or final delivery may have occurred while fetching the PDF.
  if (!await current()) {
    await response.body?.cancel();
    throw notFound();
  }
  return response;
}

const fields = new Set(['kind','number','title','url','relatedClaims','reportMarkdown',
  ...bibliographyFields.map(field=>field.key)]);

export async function uploadDelivery(c:Ctx, keyId:string, assignmentId:string, jobId:string) {
  // Retain historical assignment IDs for a lost receipt. A new write must still
  // pass deliver()'s current assignee, lease, state and revision checks.
  const job = await c.first<{model:string;claimSetId:string}>(`
    SELECT j.model,r.claim_id AS claimSetId FROM portal_pc_assignments a
    JOIN portal_requests r ON r.id=a.request_id JOIN portal_jobs j ON j.request_id=r.id
    WHERE a.id=? AND a.key_id=? AND r.bureau=? AND j.id=?`,assignmentId,keyId,c.bureau,jobId);
  if (!job) throw notFound();
  const {documents,overallReportMd} = c.body;
  required(Array.isArray(documents) &&
    Object.keys(c.body).every(k => k==='documents' || k==='overallReportMd'),'납품할 documents 배열을 확인해 주세요.');
  const citations = documents.map((doc,index)=>{
    const item = object(doc);
    required(Object.keys(item).every(k=>fields.has(k)) && (item.kind==='patent'||item.kind==='non-patent'),
      (index+1)+'번째 문헌의 종류와 필드를 확인해 주세요.');
    const {kind,number,reportMarkdown,...rest} = item;
    return {...rest,rank:index+1,kind:kind==='patent'?'patent':'npl',documentNumber:number,reportMd:reportMarkdown};
  });
  const body = {leaseId:assignmentId,payload:{...job,citations,overallReportMd}};
  const saved = await deliver({...c,body},jobId);
  return {assignmentId,jobId,deliveryId:saved.resultVersionId,version:saved.version,deliveredAt:saved.deliveredAt};
}
