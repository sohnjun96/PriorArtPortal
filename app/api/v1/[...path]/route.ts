import { database } from '@/app/lib/runtime-env';
import { authenticate, authEndpoint } from '@/app/lib/portal/auth';
import { object, PortalError, required } from '@/app/lib/portal/common';
import { initPortal } from '@/app/lib/portal/schema';
import { context, notFound } from '@/app/lib/portal/store';
import { lookup, createRequest, requests, cancelRequest, policyEndpoint, bureauIntake } from '@/app/lib/portal/requests';
import { modelStatus, setModelStatus } from '@/app/lib/portal/model-status';
import { changeJob, jobRoute, listJobs } from '@/app/lib/portal/jobs';
import { deliver, resultRoute } from '@/app/lib/portal/results';
import { monthlyStats } from '@/app/lib/portal/stats';
import { adminRecords } from '@/app/lib/portal/admin-records';
import { noticeEndpoint } from '@/app/lib/portal/notice';
import { utilizationEndpoint } from '@/app/lib/portal/assessments';

export const dynamic = 'force-dynamic';

async function parse(request:Request, url:URL) {
  if (request.method==='GET') return {};
  const origin = request.headers.get('Origin');
  if ((origin && origin!==url.origin) || request.headers.get('sec-fetch-site')==='cross-site')
    throw new PortalError(403,'요청 출처를 확인해 주세요.','FORBIDDEN');
  if (!request.body) return {};
  const limit = 1_750_000;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, raw = '';
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size>limit) {
      await reader.cancel();
      throw new PortalError(413,'요청이 너무 큽니다. Markdown 길이를 확인해 주세요.','TOO_LARGE');
    }
    raw += decoder.decode(chunk.value,{stream:true});
  }
  raw += decoder.decode();
  if (!raw) return {};
  required(request.headers.get('Content-Type')?.split(';')[0].trim()==='application/json','JSON 형식으로 보내 주세요.');
  try { return object(JSON.parse(raw)); }
  catch { throw new PortalError(400,'요청 JSON을 확인해 주세요.'); }
}

async function route(request:Request) {
  const url = new URL(request.url);
  const bureau = url.searchParams.get('bureau') || '';
  required(bureau && url.searchParams.getAll('bureau').length===1, '업무 공간을 지정해 주세요.');
  const path = url.pathname.slice('/api/v1'.length).replace(/\/$/,'');
  const method = request.method;
  // The unscoped start page cannot serve any bureau's data.
  if (bureau === 'portal' && !['GET /me','POST /auth/check-code','POST /auth/login','POST /auth/register','POST /auth/logout'].includes(method + ' ' + path))
    throw notFound();
  const db = database();
  const body = await parse(request,url);
  const actor = await authenticate(request,db,bureau);
  if (actor?.via==='key' && !(/^\/jobs(?:\/|$)/.test(path) || (method==='PUT' && /^\/results\/[^/]+$/.test(path))))
    throw new PortalError(403,'자동화 키로 사용할 수 없는 경로입니다.','FORBIDDEN');
  const authResponse = await authEndpoint(request,db,bureau,path,actor,body);
  if (authResponse) return authResponse;
  if (!actor) throw new PortalError(401,'로그인해 주세요.','UNAUTHENTICATED');
  await initPortal(db);
  const c = context(db,actor,bureau,request,path,body);
  if (path==='/notice' && (method==='GET' || method==='PUT')) return noticeEndpoint(c);
  const records = /^\/admin\/(?:deliveries\/)?(cases|literature)$/.exec(path);
  if (method==='GET' && records) return adminRecords(c, records[1] === 'literature');
  const assessment = /^\/requests\/([^/]+)\/utilization$/.exec(c.demo ? path.slice('/admin/deliveries'.length) : path);
  if (assessment && (method==='GET' || method==='POST')) return utilizationEndpoint(c,assessment[1]);
  if (c.demo) {
    if (method==='GET' && path==='/admin/deliveries/requests') return requests(c);
    if (method==='GET' && path==='/admin/deliveries/stats/monthly') return monthlyStats(c);
    const result = /^\/admin\/deliveries\/results\/([^/]+)(?:\/(download|evaluation))?$/.exec(path);
    if (result && (method==='GET' || (method==='PUT' && result[2]==='evaluation')))
      return resultRoute(c,result[1],result[2]);
    throw notFound();
  }
  const [scope,resource,action,extra,...rest] = path.slice(1).split('/');
  if (rest.length) throw notFound();
  if (method==='POST' && path==='/applications/lookup') return lookup(c);
  if (method==='GET' && path==='/stats/monthly') return monthlyStats(c);
  if (scope==='admin') {
    if (method==='GET' && path==='/admin/intake') return bureauIntake(c);
    if (method==='GET' && path==='/admin/model-status') return modelStatus(c);
    if (resource==='jobs' && action && (extra==='retry' || extra==='recall') && method==='POST') return changeJob(c,action,extra);
    if (resource==='bureaus' && action && (extra==='policy' || extra==='model-status')) {
      c.allow(action===encodeURIComponent(bureau) || action===bureau);
      if (extra==='policy' && ['GET','PUT'].includes(method)) return policyEndpoint(c);
      if (extra==='model-status' && method==='PUT') return setModelStatus(c);
    }
  }
  if (extra) throw notFound();
  if (scope==='requests') {
    if (method==='POST' && !resource) return createRequest(c);
    if (method==='GET' && !action) return requests(c,resource);
    if (method==='POST' && resource && action==='cancel') return cancelRequest(c,resource);
  }
  if (scope==='jobs') {
    if (method==='GET' && !resource) return listJobs(c);
    if (method==='POST' && resource && action==='results') return deliver(c,resource);
    if (resource) return jobRoute(c,resource,action);
  }
  if (scope==='results' && resource) return resultRoute(c,resource,action);
  throw notFound();
}

async function handle(request:Request) {
  const requestId = crypto.randomUUID();
  let response: Response;
  try {
    const output = await route(request);
    response = output instanceof Response ? output : Response.json(output);
  } catch(error) {
    const known = error instanceof PortalError;
    if (!known) console.error('Portal request failed',requestId,error instanceof Error ? error.name : 'unknown');
    response = Response.json({error:known ? error.message : '처리 중 오류가 발생했습니다. 요청 번호를 관리자에게 알려 주세요.',
      code:known ? error.code : 'INTERNAL',requestId},{status:known ? error.status : 500});
  }
  response.headers.set('Cache-Control','private, no-store');
  response.headers.set('X-Content-Type-Options','nosniff');
  response.headers.set('X-Request-ID',requestId);
  return response;
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
