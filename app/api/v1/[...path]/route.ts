import { database } from '@/app/lib/runtime-env';
import { authenticate, authEndpoint } from '@/app/lib/portal/auth';
import { parsePortalBody, portalResponse } from '@/app/lib/portal/http';
import { PortalError, required } from '@/app/lib/portal/common';
import { initPortal } from '@/app/lib/portal/schema';
import { context, notFound } from '@/app/lib/portal/store';
import { lookup, createRequest, requests, cancelRequest, policyEndpoint, bureauIntake } from '@/app/lib/portal/requests';
import { changeJob, jobRoute, listJobs } from '@/app/lib/portal/jobs';
import { deliver, resultRoute } from '@/app/lib/portal/results';
import { evaluationResults } from '@/app/lib/portal/evaluation-results';
import { monthlyStats } from '@/app/lib/portal/stats';
import { adminRecords } from '@/app/lib/portal/admin-records';
import { activityLog } from '@/app/lib/portal/activity';
import { noticeEndpoint } from '@/app/lib/portal/notice';
import { utilizationEndpoint } from '@/app/lib/portal/assessments';
import { manualUtilization } from '@/app/lib/portal/manual-utilization';

export const dynamic = 'force-dynamic';

async function route(request:Request) {
  const url = new URL(request.url);
  const bureau = url.searchParams.get('bureau') || '';
  required(bureau && url.searchParams.getAll('bureau').length===1, '업무 공간을 지정해 주세요.');
  const path = url.pathname.slice('/api/v1'.length).replace(/\/$/,'');
  const method = request.method;
  // The unscoped start page cannot serve any bureau's data.
  if (bureau === 'portal' && !['GET /me','POST /auth/login','POST /auth/logout'].includes(method + ' ' + path))
    throw notFound();
  const db = database();
  const body = await parsePortalBody(request,url);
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
  const requestPath = c.demo ? path.slice('/admin/deliveries'.length) : path;
  const manual = /^\/requests\/([^/]+)\/utilization\/manual$/.exec(requestPath);
  if (manual && ['GET','PUT','DELETE'].includes(method)) return manualUtilization(c,manual[1]);
  const assessment = /^\/requests\/([^/]+)\/utilization$/.exec(requestPath);
  if (assessment && (method==='GET' || method==='POST')) return utilizationEndpoint(c,assessment[1]);
  const review = /^\/requests\/([^/]+)\/evaluation$/.exec(c.demo ? path.slice('/admin/deliveries'.length) : path);
  if (review && ['GET','PUT','POST'].includes(method)) return evaluationResults(c,review[1]);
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
    if (method==='GET' && path==='/admin/activity') return activityLog(c);
    if (method==='GET' && path==='/admin/intake') return bureauIntake(c);
    if (resource==='jobs' && action && (extra==='retry' || extra==='recall') && method==='POST') return changeJob(c,action,extra);
    if (resource==='bureaus' && action && extra==='policy' && ['GET','PUT'].includes(method)) {
      c.allow(action===encodeURIComponent(bureau) || action===bureau);
      return policyEndpoint(c);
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

const handle = (request:Request) => portalResponse(request,route);

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
