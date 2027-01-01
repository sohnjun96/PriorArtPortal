import { managedBureaus } from '@/app/lib/bureaus';
import { validApplicationYear } from '@/app/lib/patent-number';
import { conflict, day, id, integer, iso, object, PortalError, required, value } from './common';
import { promptConflict, promptContentLimit } from './prompts';
import { maxBureauLimit, maxExaminerLimit, pausedMessage, quotaPeriod, requestAvailability, type BureauIntake, type RequestQuota } from './quota';
import { lookupApplication, lookupByteLimit } from './kipris';
import { assessmentSummaries } from './assessments';
import { evaluationSummary, ratingJoins, ratingTotals, type RatingTotals, type RequestEvaluation } from './request-evaluation';
import { defaultPolicy, jobSelect, jobView, listPagination, notFound, type Body, type Ctx, type JobRow, type Policy } from './store';

type Snapshot = Awaited<ReturnType<typeof lookupApplication>>;
type RequestRow = {
  id:string; number:string; title:string; created:string; claim_id:string; bureau:string; division:string;
  cpc:string; version_label:string;
  reference_date:string; notes:string; cancelled:string|null;
};
function sample(number:string): Snapshot {
  const applicationNumber = number.slice(0,2)+'-'+number.slice(2,6)+'-'+number.slice(6);
  return {
    applicationNumber, title:'센서 정보를 이용한 조명 제어 장치', publicationNumber:'DEMO-'+number,
    publicationDate:'2025-07-01',applicationDate:'2024-01-02',cpc:['H05B 47/10'],
    history:[{date:'2025-12-01',title:'명세서 등 보정서 (연습용)'},{date:'2025-07-01',title:'공개공보 발행 (연습용)'}],
    claimSets:[
      {claimSetId:'demo-'+number+'-amendment-1',source:'amendment',sourceDocumentId:'DEMO-'+number+'-A1',
        sourceDate:'2025-12-01',versionLabel:'1차 보정 · 2025-12-01',
        claims:[{number:1,text:'조도 센서와, 재실 센서와, 두 센서의 신호에 따라 조명 출력을 제어하는 제어부를 포함하는 조명 장치.'}]},
      {claimSetId:'demo-'+number,source:'publication',sourceDate:'2025-07-01',versionLabel:'공개공보 기준 · 연습용',
        claims:[{number:1,text:'조도 센서와, 센서값에 따라 조명 출력을 제어하는 제어부를 포함하는 조명 장치.'},
          {number:2,text:'제1항에 있어서, 상기 제어부가 재실 센서의 신호를 함께 이용하는 조명 장치.'}]},
    ],
    warnings:['가상 출원입니다. 실제 특허 자료와 외부 서비스는 사용하지 않습니다.'],
  };
}

export async function lookup(c:Ctx) {
  c.allow(c.actor.bureau === c.bureau || c.admin);
  const parts = /^(?:(10)-?)?(\d{4})-?(\d{1,7})$/.exec(value(c.body.applicationNumber,30).replace(/\s/g,''));
  required(parts,'출원번호를 10-2024-0000001 형식으로 입력해 주세요.');
  required(validApplicationYear(parts[2]),'출원연도 네 자리를 확인해 주세요.');
  const number = (parts[1] || '10') + parts[2] + parts[3].padStart(7,'0');
  const snapshot = c.bureau === '샘플' ? sample(number) : await lookupApplication(number);
  required(snapshot.publicationNumber && snapshot.publicationDate && snapshot.claimSets.length,'공개 여부 및 청구범위를 확인할 수 없습니다.');
  const lookupId = id(), expiresAt = iso(900_000), data = JSON.stringify(snapshot);
  required(new TextEncoder().encode(data).length < lookupByteLimit,'조회 자료가 너무 큽니다. 관리 담당자에게 문의해 주세요.');
  await c.commit([
    c.sql('DELETE FROM portal_lookups WHERE expires <= ?',iso()),
    c.sql('INSERT INTO portal_lookups VALUES(?,?,?,?,?)',lookupId,c.actor.id,c.bureau,data,expiresAt),
  ]);
  return {...snapshot,lookupId,expiresAt,publicationStatus:'published'};
}

function withJobs(row: RequestRow, jobs: ReturnType<typeof jobView>[]) {
  const delivered = jobs.filter(job => job.state === 'delivered').length;
  const evaluated = jobs.filter(job => job.evaluated).length;
  const reviewing = delivered > evaluated && (evaluated > 0 || jobs.some(job => job.draftAt != null));
  const state = row.cancelled ? 'cancelled' : delivered === jobs.length ? 'complete' : delivered ? 'partial'
    : jobs.some(job => job.state === 'in_progress') ? 'in_progress' : jobs.some(job => job.state === 'failed') ? 'failed' : 'pending';
  return { requestId:row.id,applicationNumber:row.number,title:row.title,requestedAt:row.created,
    cpc:JSON.parse(row.cpc) as string[],versionLabel:row.version_label,
    claimSetId:row.claim_id,bureau:row.bureau,division:row.division,searchReferenceDate:row.reference_date,
    searchNotes:row.notes,state,jobs,
    // A returned or recalled job can be queued again with a nonzero revision.
    canCancel:state==='pending' && jobs.every(job=>job.state==='queued' && !job.resultId),
    evaluationState:evaluated === jobs.length ? 'complete' : reviewing ? 'reviewing'
      : evaluated ? 'partial' : delivered ? 'pending' : 'waiting' };
}

const activeInMonth = 'r.cancelled IS NULL AND r.created>=? AND r.created<?';

async function requestQuota(c:Ctx, at = Date.now()):Promise<RequestQuota> {
  const { start, end } = quotaPeriod(at);
  const [{ limit, bureauLimit, requestsPaused }, usage] = await Promise.all([
    c.policy({ includeInactive:true }),
    c.first<{used:number; bureauUsed:number}>(`SELECT count(*) FILTER (WHERE owner=?) AS used, count(*) AS bureauUsed
      FROM portal_requests r WHERE r.bureau=? AND ${activeInMonth}`, c.actor.id, c.workspace, start, end),
  ]);
  return { limit, bureauLimit, requestsPaused, used:usage?.used ?? 0, bureauUsed:usage?.bureauUsed ?? 0 };
}

export async function createRequest(c:Ctx) {
  c.allow(c.actor.bureau === c.bureau || c.admin);
  const at = Date.now();
  let attempted: { number: string; claim_id: string } | undefined;
  return c.once(async () => {
    const lookupId = value(c.body.lookupId);
    const record = await c.first<{snapshot:string}>(
      'SELECT snapshot FROM portal_lookups WHERE id=? AND owner=? AND bureau=? AND expires>?',lookupId,c.actor.id,c.bureau,iso());
    if (!record) throw new PortalError(410,'조회가 만료됐습니다. 출원번호를 다시 조회해 주세요.','LOOKUP_EXPIRED');
    const info: Snapshot = JSON.parse(record.snapshot);
    const selected = info.claimSets.find(set => set.claimSetId === c.body.claimSetId);
    required(selected,'조회에서 확인한 청구범위를 선택해 주세요.');
    required(Object.keys(c.body).every(k=>['lookupId','claimSetId','searchReferenceDate','searchNotes'].includes(k)),
      '의뢰 항목을 확인해 주세요. 선택한 청구범위의 모든 청구항을 조사합니다.');
    const created = new Date(at).toISOString();
    const { start, end } = quotaPeriod(at);
    const policy = await c.policy({ at });
    if (policy.requestsPaused) throw conflict(pausedMessage);
    const row = {id:id(),number:info.applicationNumber,title:info.title,created,claim_id:selected.claimSetId,
      cpc:JSON.stringify(info.cpc),version_label:selected.versionLabel,
      bureau:c.bureau,division:c.actor.division, reference_date:day(c.body.searchReferenceDate || info.applicationDate),
      notes:value(c.body.searchNotes,2000,true),cancelled:null};
    // Check both quotas in the insert. The version guard also covers a pause during submission.
    attempted = row;
    const statements = [
      c.sql(`INSERT INTO portal_requests(id,owner,bureau,division,number,title,cpc,claim_id,claims,reference_date,notes,targets,policy,created)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,'[]',?,?
        WHERE (SELECT COUNT(*) FROM portal_requests r WHERE r.bureau=? AND r.owner=? AND ${activeInMonth}) < ?
        AND (? IS NULL OR (SELECT COUNT(*) FROM portal_requests r WHERE r.bureau=? AND ${activeInMonth}) < ?)
        AND coalesce((SELECT version FROM portal_policies WHERE bureau=?),0)=?
        AND EXISTS(SELECT 1 FROM portal_lookups WHERE id=? AND expires>strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
        row.id,c.actor.id,c.bureau,row.division,row.number,row.title,row.cpc,row.claim_id,
        JSON.stringify({...selected,applicationNumber:info.applicationNumber,publicationNumber:info.publicationNumber,
          publicationDate:info.publicationDate,applicationDate:info.applicationDate}),row.reference_date,row.notes,
        JSON.stringify(policy),row.created,c.bureau,c.actor.id,start,end,policy.limit,
        policy.bureauLimit,c.bureau,start,end,policy.bureauLimit,c.bureau,policy.version,lookupId),
      c.guard(), c.event(row.id),
    ];
    const jobs = policy.models.map(model => {
      const jobId = id();
      statements.push(c.sql("INSERT INTO portal_jobs(id,request_id,model,state) VALUES(?,?,?,'queued')",jobId,row.id,model));
      return {jobId,requestId:row.id,model,claimSetId:row.claim_id,title:row.title,applicationNumber:row.number,
        cpc:info.cpc,versionLabel:row.version_label,prompt:c.staff ? policy.prompts?.find(item=>item.model===model) : undefined,
        requestedAt:row.created,division:row.division,bureau:row.bureau,searchReferenceDate:row.reference_date,searchNotes:row.notes,
        maxCitations:policy.maxCitations,state:'queued',mine:false,evaluated:false,untouched:true,
        leaseId:undefined,assignmentRevision:undefined,resultId:undefined,version:undefined,failureReason:undefined};
    });
    return {statements,response:withJobs(row,jobs)};
  }).catch(async error => {
    if (error instanceof PortalError && error.status === 409 && error.message.startsWith('작업 상태')) {
      // Diagnose the failed insert without exposing requests from another owner or workspace.
      if (attempted && await c.first(`SELECT 1 FROM portal_requests
        WHERE owner=? AND bureau=? AND number=? AND claim_id=? AND cancelled IS NULL`,
        c.actor.id, c.bureau, attempted.number, attempted.claim_id)) {
        throw new PortalError(409, '이미 의뢰한 청구범위입니다.', 'DUPLICATE_REQUEST');
      }
      const { reason } = requestAvailability(await requestQuota(c, at));
      throw conflict(reason || '접수 상태가 바뀌었습니다. 의뢰 내역을 확인해 주세요.');
    }
    throw error;
  });
}

// The tab totals use the same owner/demo scope as the list and ignore the page cursor.
async function requestOverview(c:Ctx, scope:string, args:string[], cursor:string, size:number, offset:number) {
  const q = value(c.query.get('q'), 120, true);
  const number = q.replace(/[\s-]/g, '');
  const month = c.query.get('month') || '';
  const status = c.query.get('status') || '';
  required(!month || /^\d{4}-(0[1-9]|1[0-2])$/.test(month), '의뢰월을 확인해 주세요.');
  required(['', 'searching', 'waiting', 'reviewing', 'evaluated', 'cancelled'].includes(status), '진행 상태를 확인해 주세요.');
  const grouped = `WITH scoped AS (
    SELECT id,created,strftime('%Y-%m',created,'+9 hours') AS month,
      (instr(lower(title),lower(?))>0 OR (?<>'' AND instr(replace(number,'-',''),?)>0)) AS matches
    FROM portal_requests WHERE ${scope}
  ), grouped AS (
    SELECT s.id,s.created,s.month,s.matches,CASE
      WHEN COUNT(j.result_id)>COUNT(e.result_id) THEN
        CASE WHEN COUNT(e.result_id)>0 OR COUNT(w.draft)>0 THEN 'reviewing' ELSE 'waiting' END
      WHEN COUNT(j.id)>0 AND COUNT(j.id)=COUNT(e.result_id) THEN 'evaluated'
      ELSE 'searching' END AS status
    FROM scoped s LEFT JOIN portal_jobs j ON j.request_id=s.id
    LEFT JOIN portal_evaluations e ON e.result_id=j.result_id
    LEFT JOIN portal_evaluation_work w ON w.result_id=j.result_id AND e.result_id IS NULL GROUP BY s.id
  )`;
  const bindings = [q,number,number,...args];
  const totals = await c.all<{month:string; status:'searching'|'waiting'|'reviewing'|'evaluated'; n:number}>(
    grouped + ' SELECT month,status,SUM(matches) AS n FROM grouped GROUP BY month,status ORDER BY month DESC',...bindings);
  // Older clients still query the cancelled tab and expect a zero count.
  const counts = {all:0, searching:0, waiting:0, reviewing:0, evaluated:0, cancelled:0};
  for (const row of totals) {
    if (month && row.month !== month) continue;
    counts[row.status] += row.n;
    counts.all += row.n;
  }
  // The cursor and numbered pages must use the same status priority and newest-first tie breakers.
  const rows = await c.all<RequestRow & {sortKey:string}>(grouped + `, ranked AS (
    SELECT id, CASE status WHEN 'waiting' THEN '4' WHEN 'reviewing' THEN '3' WHEN 'searching' THEN '2' ELSE '1' END
      || created || id AS sortKey
    FROM grouped WHERE matches AND (?='' OR month=?) AND (?='' OR status=?)
  )
    SELECT g.sortKey,r.id,r.number,r.title,r.created,r.claim_id,r.bureau,r.division,r.reference_date,r.notes,r.cancelled,
      r.cpc,json_extract(r.claims,'$.versionLabel') AS version_label
    FROM ranked g JOIN portal_requests r ON r.id=g.id
    WHERE (?='' OR g.sortKey < ?)
    ORDER BY g.sortKey DESC LIMIT ? OFFSET ?`,...bindings,month,month,status,status,cursor,cursor,size+1,offset);
  const total = status ? counts[status as keyof typeof counts] : counts.all;
  return {rows,counts,total,months:[...new Set(totals.map(row => row.month))]};
}

// Only read ratings for completed requests on the owner's authorized page.
async function requestEvaluations(c:Ctx, ids:string[]) {
  const evaluations = new Map<string,RequestEvaluation>();
  if (!ids.length) return evaluations;
  const rows = await c.all<RatingTotals & {requestId:string}>(`SELECT j.request_id AS requestId,${ratingTotals}
    FROM portal_jobs j ${ratingJoins}
    WHERE j.request_id IN (SELECT value FROM json_each(?)) GROUP BY j.request_id`, JSON.stringify(ids));
  for (const row of rows) evaluations.set(row.requestId,evaluationSummary(row));
  return evaluations;
}

export async function requests(c:Ctx, requestId?:string) {
  const {size,cursor,numbered,offset} = listPagination(c);
  const access = c.demo ? 'bureau=?' : c.includeDemo ? '((owner=? AND bureau=?) OR bureau=?)' : 'owner=? AND bureau=?';
  const scope = requestId ? access : access + ' AND cancelled IS NULL';
  const args = c.demo ? [c.bureau] : [c.actor.id, c.bureau, ...(c.includeDemo ? [c.demoBureau] : [])];
  const overview = !requestId && c.query.get('overview') === '1' ? await requestOverview(c,scope,args,cursor,size,offset) : null;
  const rows = overview?.rows ?? await c.all<RequestRow>(`SELECT id,number,title,created,claim_id,bureau,division,reference_date,notes,cancelled,
    cpc,json_extract(claims,'$.versionLabel') AS version_label
    FROM portal_requests WHERE ${scope} AND (?='' OR id=?) AND (?='' OR created||id < ?)
    ORDER BY created DESC,id DESC LIMIT ? OFFSET ?`,...args,requestId||'',requestId||'',cursor,cursor,size+1,requestId ? 0 : offset);
  if (requestId && !rows.length) throw notFound();
  const page = rows.slice(0,size);
  const jobs = page.length ? await c.all<JobRow>(jobSelect({metadataOnly:true,includeReview:true}) + ' WHERE r.id IN (SELECT value FROM json_each(?)) ORDER BY j.rowid',
    JSON.stringify(page.map(row => row.id))) : [];
  const records = page.map(row => {
    const item = withJobs(row,jobs.filter(job => job.request_id === row.id).map(job => jobView(job,c.actor)));
    return row.bureau === c.demoBureau ? { ...item, demo:true, canCancel:false } : item;
  });
  const [summaries,evaluations] = await Promise.all([
    overview ? undefined : assessmentSummaries(c,page.map(row => row.id)),
    requestEvaluations(c,records.filter(item => item.evaluationState === 'complete').map(item => item.requestId)),
  ]);
  const items = records.map(item => ({ ...item,
    assessments:summaries?.get(item.requestId), evaluation:evaluations.get(item.requestId) }));
  if (requestId) return items[0];
  const nextCursor = rows.length>size ? overview?.rows[size-1].sortKey ?? page[size-1].created + page[size-1].id : undefined;
  let pages: number | undefined;
  if (numbered) {
    const total = overview?.total ?? (await c.first<{n:number}>(
      `SELECT COUNT(*) AS n FROM portal_requests WHERE ${scope}`,...args))!.n;
    pages = Math.ceil(total/size);
  }
  const list = {items,nextCursor,pages,
    ...(overview && {counts:overview.counts,months:overview.months})};
  if (c.demo && !overview) return list;
  return {...list,...await requestQuota(c)};
}

export async function cancelRequest(c:Ctx, requestId:string) {
  // Recheck every model in the write, in case a PC claimed the request after the list loaded.
  await c.commit([
    c.sql(`UPDATE portal_requests SET cancelled=? WHERE id=? AND bureau=? AND owner=? AND cancelled IS NULL
      AND EXISTS (SELECT 1 FROM portal_jobs WHERE request_id=portal_requests.id)
      AND NOT EXISTS (SELECT 1 FROM portal_jobs WHERE request_id=portal_requests.id AND (state<>'queued' OR result_id IS NOT NULL))`,
      iso(),requestId,c.bureau,c.actor.id), c.guard(),
    c.sql("UPDATE portal_jobs SET state='cancelled',revision=revision+1 WHERE request_id=?",requestId),c.event(requestId),
  ], '모든 모델이 조사 대기 중일 때만 의뢰를 취소할 수 있습니다. 진행 상태를 확인해 주세요.');
  return {requestId,state:'cancelled'};
}

export async function bureauIntake(c:Ctx):Promise<{items:BureauIntake[]}> {
  const current = c.query.get('scope') === 'current';
  c.allow(c.manager && (current || c.admin));
  const bureaus = current ? [c.bureau] : managedBureaus(c.actor);
  const defaults = defaultPolicy();
  const { start, end } = quotaPeriod();
  // Include empty bureaus and keep both prompt and notice bodies out of the overview.
  type Row = Omit<BureauIntake,'requestsPaused'|'noticePublished'> & {requestsPaused:number; noticePublished:number};
  const rows = await c.all<Row>(`SELECT b.value AS bureau,
    coalesce(json_extract(p.policy,'$.limit'),?) AS "limit", json_extract(p.policy,'$.bureauLimit') AS bureauLimit,
    coalesce(json_extract(p.policy,'$.requestsPaused'),?) AS requestsPaused, coalesce(p.version,?) AS version,
    coalesce(n.markdown <> '',0) AS noticePublished,
    (SELECT count(*) FROM portal_requests r WHERE r.bureau=b.value AND ${activeInMonth}) AS bureauUsed
    FROM json_each(?) b LEFT JOIN portal_policies p ON p.bureau=b.value
    LEFT JOIN portal_notices n ON n.bureau=b.value ORDER BY b.key`,
    defaults.limit, Number(defaults.requestsPaused), defaults.version, start, end, JSON.stringify(bureaus));
  return {items:rows.map(row => ({...row, requestsPaused:!!row.requestsPaused, noticePublished:!!row.noticePublished}))};
}

function updateCatalog(next:Policy, body:Body) {
  // Older clients omit inactiveModels when saving limits. Only an explicit [] clears the list.
  const {models = next.models, inactiveModels = next.inactiveModels ?? []} = body;
  required(Array.isArray(models) && models.length>0 && models.length<=8, '활성 AI 종류는 1~8개로 지정해 주세요.');
  required(Array.isArray(inactiveModels), '비활성 AI 종류 목록을 확인해 주세요.');
  const names = [...models, ...inactiveModels];
  required(names.every(m => typeof m==='string' && /^[\p{L}\p{N}][\p{L}\p{N}_. -]{0,39}$/u.test(m) && m===m.trim()),
    'AI 종류 이름은 한글·영문·숫자 등으로 시작하는 40자 이내로 입력해 주세요.');
  required(new Set(names.map(m=>m.toLowerCase())).size===names.length, '이미 등록된 AI 종류 이름입니다.');
  next.models = models;
  if (inactiveModels.length) next.inactiveModels = inactiveModels;
  else delete next.inactiveModels;
  const entries = body.prompts === undefined ? (next.prompts ?? []).filter(p => names.includes(p.model)) : body.prompts;
  required(Array.isArray(entries), '프롬프트 목록을 확인해 주세요.');
  if (entries.length) {
    next.prompts = entries.map(entry => {
      const item = object(entry);
      const model = value(item.model, 40);
      required(names.includes(model), '프롬프트를 적용할 AI 종류를 확인해 주세요.');
      required(item.selected === undefined || typeof item.selected === 'boolean', '프롬프트 선택 여부를 확인해 주세요.');
      required(item.disabled === undefined || typeof item.disabled === 'boolean', '프롬프트 비활성화 여부를 확인해 주세요.');
      const content = item.content ?? '';
      required(typeof content === 'string' && content.length <= promptContentLimit && !content.includes('\0'),
        '프롬프트 본문의 형식이나 길이를 확인해 주세요.');
      return { model, modelVersion:value(item.modelVersion, 120), version:value(item.version, 80),
        description:value(item.description, 1000, true),
        effectiveDate:item.effectiveDate === undefined || item.effectiveDate === '' ? '' : day(item.effectiveDate),
        ...(content.trim() && { content }), ...(item.selected && { selected: true }), ...(item.disabled && { disabled: true }) };
    });
    const issue = promptConflict(next.prompts);
    required(!issue, issue);
  } else delete next.prompts;
}

export async function policyEndpoint(c:Ctx) {
  c.allow(c.manager);
  const current = await c.policy({ includeInactive: true });
  if (c.method === 'GET') return current;
  const {limit = current.limit, bureauLimit = current.bureauLimit, requestsPaused = current.requestsPaused} = c.body;
  const version = integer(c.body.version,0,Number.MAX_SAFE_INTEGER-1);
  const stale = '심사국 설정이 변경되었습니다. 새로고침한 뒤 다시 저장해 주세요.';
  if (version !== current.version) throw conflict(stale);
  const catalog = ['models','inactiveModels','prompts'].some(key => c.body[key] !== undefined);
  required(catalog || ['limit','bureauLimit','requestsPaused'].some(key => c.body[key] !== undefined),
    '변경할 심사국 설정을 지정해 주세요.');
  required(typeof requestsPaused === 'boolean', '의뢰 접수 상태를 확인해 주세요.');
  const next: Policy = {...current,limit:integer(limit,1,maxExaminerLimit),
    bureauLimit:bureauLimit === null ? null : integer(bureauLimit,1,maxBureauLimit), requestsPaused,
    version:version+1};
  if (catalog) updateCatalog(next, c.body);
  await c.commit([
    c.sql(`INSERT INTO portal_policies VALUES(?,?,?) ON CONFLICT(bureau) DO UPDATE SET
      policy=excluded.policy,version=excluded.version WHERE portal_policies.version=?`,c.bureau,next.version,JSON.stringify(next),current.version),
    c.guard(),c.event(c.bureau,JSON.stringify(next, (key, v) => key === 'content' ? undefined : v)),
  ], stale);
  return next;
}
