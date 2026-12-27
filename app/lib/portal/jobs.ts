import { conflict, id, required, value } from './common';
import { jobStates } from './job-states';
import { deliveryDraft } from './delivery-drafts';
import { getJob, jobSelect, jobView, listPagination, notFound, type Ctx, type JobRow } from './store';
import { publicationPdf } from './kipris';

export async function listJobs(c:Ctx) {
  c.allow(c.staff);
  const states = [...new Set(c.query.getAll('state').flatMap(value => value ? value.split(',') : []))];
  required(states.every(state => jobStates.includes(state)), '조사 상태를 확인해 주세요.');
  const model = c.query.get('model') || '';
  const {size,cursor,numbered,offset} = listPagination(c);
  const q = value(c.query.get('q'), 120, true);
  const number = q.replace(/[\s-]/g, '');
  const filter = ` WHERE r.bureau=? AND (?='' OR j.model=?)
    ${states.length ? `AND j.state IN (${states.map(() => '?').join(',')})` : ''}
    ${q ? "AND (instr(lower(r.title),lower(?))>0 OR (?<>'' AND instr(replace(r.number,'-',''),?)>0))" : ''}`;
  const args = [c.bureau,model,model,...states,...(q ? [q,number,number] : [])];
  const rows = await c.all<JobRow>(jobSelect({ includeDeliveryDraft: c.manager }) + filter + `
    AND (?='' OR r.created||j.id>?) ORDER BY r.created,j.id LIMIT ? OFFSET ?`,...args,cursor,cursor,size+1,offset);
  let pages: number | undefined;
  if (numbered) {
    const total = rows.length <= size && (rows.length || !offset) ? offset + rows.length
      : (await c.first<{n:number}>(
        'SELECT COUNT(*) AS n FROM portal_jobs j JOIN portal_requests r ON r.id=j.request_id' + filter,...args))!.n;
    pages = Math.ceil(total/size);
  }
  // Model names must cover this bureau's full history, even after the policy or page changes.
  const models = c.query.get('includeModels') === '1'
    ? (await c.all<{model:string}>(`SELECT DISTINCT j.model FROM portal_jobs j
        JOIN portal_requests r ON r.id=j.request_id WHERE r.bureau=? ORDER BY j.model COLLATE NOCASE`, c.bureau)).map(row => row.model)
    : undefined;
  return {items:rows.slice(0,size).map(row=>jobView(row,c.actor)), models, pages,
    nextCursor:rows.length>size ? rows[size-1].created+rows[size-1].id : undefined};
}

export function activeLease(c:Ctx, row:JobRow) {
  if (row.assignee !== c.actor.id || !row.lease || row.lease !== c.body.leaseId || row.state !== 'in_progress' ||
      (c.actor.via === 'key' && row.pc_key && row.pc_key !== c.actor.keyId))
    throw conflict('현재 담당 중인 작업인지 확인해 주세요.');
}

export async function claim(c:Ctx, jobId:string) {
  c.allow(c.staff);
  return c.once(async () => {
    const row = await getJob(c,jobId);
    const leaseId = id();
    return { statements:[
      c.sql(`UPDATE portal_jobs SET state='in_progress',assignee=?,lease=?,expires=NULL,failure=NULL,revision=revision+1
        WHERE id=? AND revision=? AND state='queued'`,c.actor.id,leaseId,row.id,row.revision),
      c.guard(), c.event(jobId),
    ],response:{jobId,leaseId} };
  });
}

export async function changeJob(c:Ctx, jobId:string, action:string) {
  const recall = action === 'recall';
  c.allow(action === 'retry' || recall ? c.admin : c.staff);
  const row = await getJob(c, jobId);
  if (action === 'retry' || recall) {
    // Never recall a new assignment from a stale list.
    if (recall && c.body.assignmentRevision !== row.revision) throw conflict();
    await c.commit([
      c.sql(`UPDATE portal_jobs SET state='queued',assignee=NULL,lease=NULL,expires=NULL,failure=NULL,revision=revision+1
        WHERE id=? AND revision=? AND state=?`,jobId,row.revision,recall ? 'in_progress' : 'failed'), c.guard(),
      c.sql('DELETE FROM portal_delivery_drafts WHERE job_id=?',jobId),c.event(jobId),
    ]);
    return {jobId,state:'queued'};
  }
  activeLease(c,row);
  const state = action==='failure' ? 'failed' : 'queued';
  const reason = action==='failure' ? value(c.body.reason,500) : null;
  await c.commit([
    c.sql(`UPDATE portal_jobs SET state=?,assignee=NULL,lease=NULL,expires=NULL,failure=?,revision=revision+1
      WHERE id=? AND revision=? AND state='in_progress' AND lease=?`,
      state,reason,jobId,row.revision,row.lease),
    c.guard(),c.sql('DELETE FROM portal_delivery_drafts WHERE job_id=?',jobId),c.event(jobId,reason || ''),
  ]);
  return {jobId,state};
}

// A self-contained, visibly synthetic PDF for exercising external clients without sending sample data upstream.
function samplePdf(number:string) {
  const label = number.replace(/[^0-9-]/g,'');
  const stream = 'BT /F1 19 Tf 55 735 Td (SAMPLE PUBLICATION - TRAINING ONLY) Tj 0 -34 Td /F1 13 Tf ('+
    label+') Tj 0 -28 Td (Sensor-based lighting controller) Tj 0 -32 Td (1. The controller adjusts light output using an illuminance sensor.) Tj 0 -22 Td (2. The controller of claim 1 also uses occupancy signals.) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let pdf = '%PDF-1.4\n', offsets = '0000000000 65535 f \n';
  objects.forEach((entry,i) => {
    offsets += String(pdf.length).padStart(10,'0')+' 00000 n \n';
    pdf += (i+1)+' 0 obj\n'+entry+'\nendobj\n';
  });
  pdf += 'xref\n0 6\n'+offsets+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF\n';
  return new Response(pdf,{headers:{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="sample-'+label+'.pdf"'}});
}

// Call only after checking the current job or PC assignment.
export function jobPublication(bureau:string, number:string) {
  return bureau === '샘플' ? samplePdf(number) : publicationPdf(number);
}

export async function jobDetails(c:Ctx,jobId:string,part?:string) {
  c.allow(c.staff);
  const row = await getJob(c,jobId), job = jobView(row,c.actor);
  if (!part) return job;
  c.allow(c.admin || (job.mine && job.state==='in_progress'));
  if (part === 'publication') return jobPublication(c.bureau,row.number);
  const record = await c.first<{claims:string}>('SELECT claims FROM portal_requests WHERE id=?',row.request_id);
  if (!record) throw notFound();
  return {...JSON.parse(record.claims),searchReferenceDate:job.searchReferenceDate,searchNotes:job.searchNotes};
}

export async function jobRoute(c:Ctx,jobId:string,part?:string) {
  if (part==='draft' && ['GET','PUT'].includes(c.method)) return deliveryDraft(c,jobId);
  if (c.method==='GET' && (!part || part==='publication' || part==='claims')) return jobDetails(c,jobId,part);
  if (c.method==='POST' && part==='claim') return claim(c, jobId);
  if (c.method==='POST' && part && ['release','failure'].includes(part)) return changeJob(c,jobId,part);
  throw notFound();
}
