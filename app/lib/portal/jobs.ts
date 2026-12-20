import { conflict, id, iso, value } from './common';
import { getJob, jobSelect, jobView, notFound, pageSize, type Ctx, type JobRow, type Policy } from './store';
import { publicationPdf } from './kipris';

export async function listJobs(c:Ctx) {
  c.allow(c.staff);
  const state = c.query.get('state') || '', model = c.query.get('model') || '';
  const cursor = c.query.get('cursor') || '', size = pageSize(c);
  const rows = await c.all<JobRow>(jobSelect + ` WHERE r.bureau=? AND (?='' OR j.model=?)
    AND (?='' OR (CASE WHEN j.state='in_progress' AND j.expires<=? THEN 'queued' ELSE j.state END)=?)
    AND (?='' OR r.created||j.id>?) ORDER BY r.created,j.id LIMIT ?`,
    c.bureau,model,model,state,iso(),state,cursor,cursor,size+1);
  return {items:rows.slice(0,size).map(row=>jobView(row,c.actor)),nextCursor:rows.length>size ? rows[size-1].created+rows[size-1].id : undefined};
}

export function activeLease(c:Ctx, row:JobRow) {
  if (row.assignee !== c.actor.id || row.lease !== c.body.leaseId || row.state !== 'in_progress' || !row.expires || row.expires <= iso())
    throw conflict('담당권이 만료되었거나 다른 담당자에게 배정됐습니다. 작업 목록을 확인해 주세요.');
}

export async function claim(c:Ctx, jobId:string) {
  c.allow(c.staff);
  return c.once(async () => {
    const row = await getJob(c,jobId);
    const leaseId = id(), expiresAt = iso((JSON.parse(row.policy) as Policy).leaseMinutes*60000);
    return { statements:[
      c.sql(`UPDATE portal_jobs SET state='in_progress',assignee=?,lease=?,expires=?,failure=NULL,revision=revision+1
        WHERE id=? AND revision=? AND (state='queued' OR (state='in_progress' AND expires<=strftime('%Y-%m-%dT%H:%M:%fZ','now')))`,
        c.actor.id,leaseId,expiresAt,row.id,row.revision),
      c.guard(), c.event(jobId),
    ],response:{jobId,leaseId,expiresAt} };
  });
}

export async function changeJob(c:Ctx, jobId:string, action:string) {
  c.allow(action === 'retry' ? c.admin : c.staff);
  const row = await getJob(c, jobId);
  if (action === 'retry') {
    await c.commit([
      c.sql(`UPDATE portal_jobs SET state='queued',assignee=NULL,lease=NULL,expires=NULL,revision=revision+1
        WHERE id=? AND revision=? AND state='failed'`,jobId,row.revision), c.guard(),c.event(jobId),
    ]);
    return {jobId,state:'queued'};
  }
  activeLease(c,row);
  const renew = action === 'renew';
  const expiresAt = renew ? iso((JSON.parse(row.policy) as Policy).leaseMinutes*60000) : null;
  const state = renew ? 'in_progress' : action==='failure' ? 'failed' : 'queued';
  const reason = action==='failure' ? value(c.body.reason,500) : null;
  await c.commit([
    c.sql(`UPDATE portal_jobs SET state=?,assignee=?,lease=?,expires=?,failure=?,revision=revision+1
      WHERE id=? AND revision=? AND state='in_progress' AND lease=? AND expires>strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
      state,renew ? c.actor.id : null,renew ? row.lease : null,expiresAt,reason,jobId,row.revision,row.lease),
    c.guard(),c.event(jobId,reason || ''),
  ]);
  return {jobId,state,expiresAt,leaseId:renew ? row.lease : undefined};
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

export async function jobDetails(c:Ctx,jobId:string,part?:string) {
  c.allow(c.staff);
  const row = await getJob(c,jobId), job = jobView(row,c.actor);
  if (!part) return job;
  c.allow(c.admin || (job.mine && job.state==='in_progress'));
  if (part === 'publication') return c.bureau === '샘플' ? samplePdf(row.number) : publicationPdf(row.number);
  const record = await c.first<{claims:string}>('SELECT claims FROM portal_requests WHERE id=?',row.request_id);
  if (!record) throw notFound();
  return {...JSON.parse(record.claims),targetClaimNumbers:job.targetClaimNumbers,searchReferenceDate:job.searchReferenceDate,searchNotes:job.searchNotes};
}

export async function jobRoute(c:Ctx,jobId:string,part?:string) {
  if (c.method==='GET' && (!part || part==='publication' || part==='claims')) return jobDetails(c,jobId,part);
  if (c.method==='POST' && part==='claim') return claim(c, jobId);
  if (c.method==='POST' && part && ['renew','release','failure'].includes(part)) return changeJob(c,jobId,part);
  throw notFound();
}
