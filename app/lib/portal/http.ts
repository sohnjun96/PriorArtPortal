import { parseBureau } from '@/app/lib/bureaus';
import { database } from '@/app/lib/runtime-env';
import { iso, object, PortalError, required } from './common';

export async function parsePortalBody(request:Request, url:URL) {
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

export async function portalResponse(request:Request, route:(request:Request) => Promise<unknown>) {
  const requestId = crypto.randomUUID();
  let response: Response;
  try {
    const output = await route(request);
    response = output instanceof Response ? output : Response.json(output);
  } catch(error) {
    const known = error instanceof PortalError;
    if (!known) console.error('Portal request failed',requestId,error instanceof Error ? error.name : 'unknown');
    // Provider exceptions can contain credentials or application details. Log only our own code.
    else if (error.status>=500 && /^(HISTORY|NOTICE|KIPRIS)_/.test(error.code))
      console.warn('Portal lookup failed',requestId,error.code);
    response = Response.json({error:known ? error.message : '처리 중 오류가 발생했습니다. 요청 번호를 관리자에게 알려 주세요.',
      code:known ? error.code : 'INTERNAL',requestId},{status:known ? error.status : 500});
  }
  if (response.status >= 500) {
    const bureau = new URL(request.url).searchParams.get('bureau');
    if (bureau === 'portal' || parseBureau(bureau)) {
      try {
        // Retain the public request ID for support, never a URL, request body or provider exception.
        await database().prepare(`INSERT INTO portal_events (id,actor,bureau,action,resource,created,detail)
          VALUES (?,'',?,'system.error',?,?,'')`).bind(requestId, bureau, String(response.status), iso()).run();
      } catch {
        // A database outage must not replace the original error response.
        console.warn('Portal error event unavailable', requestId);
      }
    }
  }
  response.headers.set('Cache-Control','private, no-store');
  response.headers.set('X-Content-Type-Options','nosniff');
  response.headers.set('X-Request-ID',requestId);
  return response;
}
