import { Miniflare } from 'miniflare';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { blockRemoteSample } from '../app/lib/bureaus.ts';

// These are URL parsing checks only. No operational site or user data is involved.
const origin = 'https://portal.invalid';
assert.equal(blockRemoteSample(new URL('/fulltext?demo=1', origin)), true);
assert.equal(blockRemoteSample(new URL('/patent?demo=1', origin)), true);
assert.equal(blockRemoteSample(new URL('/example', origin)), false);
assert.equal(blockRemoteSample(new URL('/샘플/portal', 'http://[::1]')), false);

// Run after build:pages. Dispatch entirely inside Miniflare with no D1 or external service.
const root = 'dist/pages/_worker.js';
const files = await readdir(root, { recursive: true });
const scripts = ['index.js', ...files.filter(file => file.endsWith('.js') && file !== 'index.js')];
const modules = await Promise.all(scripts.map(async file => ({
  type: 'ESModule', path: join(root, file), contents: await readFile(join(root, file), 'utf8'),
})));
const sandbox = new Miniflare({
  modules, modulesRoot: root,
  compatibilityDate: '2026-05-15', compatibilityFlags: ['nodejs_compat'],
  outboundService: () => new Response(null, { status: 503 }),
});
try {
  const sample = encodeURIComponent('샘플');
  for (const path of [
    '/샘플/portal', '/샘플', '/샘플/rhksfl', '/샘플/portal.rsc',
    '/' + encodeURIComponent(sample) + '/portal', '/evaluation/task?bureau=샘플',
    '/api/v1/me?bureau=샘플', '/api/v1/auth/check-code?bureau=샘플', '/api/v1/auth/login?bureau=샘플',
    '/api/v1/auth/register?bureau=샘플', '/api/v1/jobs?bureau=샘플',
    '/api/evaluation?bureau=샘플', '/api/evaluation?admin=1&bureau=샘플',
    '/api/patent/fulltext?demo=1&bureau=샘플', '/api/v1/requests?bureau=샘플&bureau=샘플',
  ]) {
    const res = await sandbox.dispatchFetch(new URL(path, origin), {
      method: path.includes('/auth/') ? 'POST' : 'GET',
    });
    const text = await res.text();
    assert.doesNotMatch(text, /pp-welcome|sampleRole|pp-sidebar/);
    assert.equal(res.status, 404, path);
    assert.match(res.headers.get('Cache-Control') || '', /no-store/, path);
    if (path.startsWith('/api/')) assert.match(res.headers.get('Content-Type') || '', /json/, path);
  }
  const local = await sandbox.dispatchFetch('http://localhost/샘플/portal');
  assert.equal(local.status, 200);
  assert.match(await local.text(), /pp-guest/);
  console.log('Passed isolated Pages build: remote sample routes & APIs blocked before D1, local sample UI allowed.');
} finally {
  await sandbox.dispose();
}
