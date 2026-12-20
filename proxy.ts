import { blockRemoteSample } from './app/lib/bureaus';

// Run before rendering pages, checking credentials, or opening the database.
export function proxy(request: Request) {
  const url = new URL(request.url);
  if (!blockRemoteSample(url)) return;
  const init = { status: 404, headers: { 'Cache-Control': 'private, no-store' } };
  return url.pathname.startsWith('/api/')
    ? Response.json({ error: '요청한 경로를 찾을 수 없습니다.', code: 'NOT_FOUND' }, init)
    : new Response('페이지를 찾을 수 없습니다.', init);
}
