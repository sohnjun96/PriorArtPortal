import { database } from '@/app/lib/runtime-env';
import { authenticate } from '@/app/lib/portal/auth';
import { PortalError, required } from '@/app/lib/portal/common';
import { parsePortalBody, portalResponse } from '@/app/lib/portal/http';
import { assignmentPublication, syncAssignments, uploadDelivery } from '@/app/lib/portal/pc-assignments';
import { initPortal } from '@/app/lib/portal/schema';
import { context, notFound } from '@/app/lib/portal/store';

export const dynamic = 'force-dynamic';

async function route(request:Request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/,'');
  const publication = request.method === 'GET' && /^\/api\/v2\/assignments\/([a-f0-9]{32})\/publication$/.exec(path);
  const delivery = request.method === 'POST' && /^\/api\/v2\/assignments\/([a-f0-9]{32})\/jobs\/([a-f0-9-]{36})\/deliveries$/.exec(path);
  const sync = request.method === 'POST' && path === '/api/v2/assignments/sync';
  if (!publication && !delivery && !sync) throw notFound();
  const bureau = url.searchParams.get('bureau');
  required(bureau && url.searchParams.size === 1 && bureau !== 'portal','업무 공간을 하나만 지정해 주세요.');
  const db = database();
  const actor = await authenticate(request,db,bureau);
  if (!actor) throw new PortalError(401,'자동화 API 키가 필요합니다.','UNAUTHENTICATED');
  if (actor.via !== 'key' || !actor.keyId)
    throw new PortalError(403,'PC별 자동화 API 키를 사용해 주세요.','FORBIDDEN');
  const body = await parsePortalBody(request,url);
  await initPortal(db);
  const c = context(db,actor,bureau,request,path,body);
  if (publication) return assignmentPublication(c,actor.keyId,publication[1]);
  if (!delivery) return syncAssignments(c,actor.keyId,url.origin);
  return Response.json(await uploadDelivery(c,actor.keyId,delivery[1],delivery[2]),{status:201});
}

const handle = (request:Request) => portalResponse(request,route);
export const GET = handle;
export const POST = handle;
