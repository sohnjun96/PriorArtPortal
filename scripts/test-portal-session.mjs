// No network. Reproduce concurrent panel requests, a pending save and an account change.
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { connectSession, portalFetch } from '../app/portal/session.ts';

const bureau = '샘플';
const send = (path, options = {}) => portalFetch('/api/v1' + path +
  (path.includes('?') ? '&' : '?') + new URLSearchParams({ bureau }), path, { method:'GET', ...options });
const writes = [], dialogs = [], calls = [];
const disconnect = connectSession('original', prompt => dialogs.push(prompt));
const original = globalThis.fetch;
let signedIn = false, late;
globalThis.fetch = async (path, options) => {
  const url = new URL(path, 'http://localhost');
  assert.equal(url.searchParams.get('bureau'), bureau);
  const headers = new Headers(options.headers);
  if (url.pathname === '/api/v1/auth/login') {
    assert.ok(!headers.has('X-Portal-Scope'));
    return Response.json({}, { status:401 });
  }
  assert.equal(headers.get('X-Portal-Scope'), 'original');
  calls.push(path);
  if (options.method === 'PUT') writes.push([headers.get('Idempotency-Key'), options.body]);
  if (!signedIn && url.searchParams.has('late')) await new Promise(resolve => { late = resolve; });
  else if (signedIn) {
    const status = Number(url.searchParams.get('status')) || 200;
    return Response.json({ code:url.searchParams.get('code') }, { status });
  }
  return Response.json({}, { status:401 });
};

try {
  const pending = [
    send('/stats/monthly?month=2026-12'),
    send('/stats/monthly?detail=filters'),
    send('/requests/test/evaluation?memo=1', {
      method:'PUT', headers:{'Idempotency-Key':'same-save'}, body:'{"revision":null,"memo":"입력"}',
    }),
    send('/admin/intake?late=1'),
  ];
  await tick();
  assert.equal(dialogs.length, 1);
  assert.equal(dialogs[0].changed, false);
  const controller = new AbortController();
  const cancelled = assert.rejects(send('/requests?old=1', { signal:controller.signal }), { name:'AbortError' });
  controller.abort();
  pending.push(send('/requests?page=3'));
  assert.equal(calls.length, 4);
  assert.equal((await send('/auth/login', {method:'POST'})).status, 401);
  assert.equal(dialogs.length, 1);
  signedIn = true;
  dialogs[0].resume();
  await tick();
  late();
  assert.deepEqual((await Promise.all(pending)).map(r => r.status), [200,200,200,200,200]);
  await cancelled;
  assert.equal(dialogs.length, 1);
  assert.equal(calls.length, 9);
  assert.equal(writes.length, 2);
  assert.equal(writes[0][0], 'same-save');
  assert.deepEqual(writes[0], writes[1]);
  assert(!calls.some(path => path.includes('old=1')));
  for (const status of [403,409,429]) assert.equal((await send('/requests?status=' + status)).status, status);
  assert.equal(dialogs.length, 1);
  const changed = send('/requests?status=403&code=SESSION_CHANGED');
  await tick();
  assert.equal(dialogs.length, 2);
  assert.equal(dialogs[1].changed, true);
  const blocked = send('/requests/test/evaluation?memo=1', { method:'PUT' });
  disconnect();
  await Promise.all([changed, blocked].map(p => assert.rejects(p, { name:'AbortError' })));
  assert.equal(writes.length, 2);
  console.log('Passed concurrent and late 401s, suspended saves, cancellation, denied credentials and session changes.');
} finally {
  disconnect();
  globalThis.fetch = original;
}
