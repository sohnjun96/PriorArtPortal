import { cp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

// Pages serves the client assets directly and loads the server as an ES module worker.
const output = 'dist/pages';
await rm(output, { recursive: true, force: true });
await cp('dist/client', output, {
  recursive: true,
  filter: path => !basename(path).startsWith('.') && basename(path) !== 'vinext-client-entry-manifest.json',
});
// Pages renames the entry module. Keep vinext's index.js at a stable path
// because the SSR bundle imports it back via ../index.js.
const worker = join(output, '_worker.js');
await cp('dist/server', join(worker, 'server'), {
  recursive: true,
  filter: async path => path.endsWith('.js') || (await stat(path)).isDirectory(),
});
await writeFile(join(worker, 'index.js'), "export { default } from './server/index.js';\n");
const assets = await readdir('public', { withFileTypes: true });
await writeFile(join(output, '_routes.json'), JSON.stringify({
  version: 1, include: ['/*'],
  exclude: ['/_next/static/*', ...assets.map(file => '/' + file.name + (file.isDirectory() ? '/*' : ''))],
}));
// The Vite plugin redirects Wrangler to the intermediate Workers configuration.
await rm('.wrangler/deploy/config.json', { force: true });
