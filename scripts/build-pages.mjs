import { cp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { execFileSync } from 'node:child_process';

// Explicit opt-in for one Pages build. Normal builds and browser sessions never run a paid check.
if (process.env.CF_PAGES === '1' && process.env.CF_PAGES_BRANCH === 'main') {
  const title = execFileSync('git',['log','-1','--format=%s'],{encoding:'utf8'}).trim();
  const check = ['scripts/test-notice-sample.mjs','--live'];
  if (title.endsWith('[check-sample-family]'))
    execFileSync(process.execPath,['scripts/test-patent-family.mjs','--live'],{stdio:'inherit'});
  if (title.endsWith('[check-sample-notices]')) execFileSync(process.execPath,check,{stdio:'inherit'});
  if (title.endsWith('[check-sample-history]')) execFileSync(process.execPath,[...check,'--history-only'],{stdio:'inherit'});
  if (title.endsWith('[check-sample-legacy]')) {
    for (const fixture of ['legacy','grounds'])
      execFileSync(process.execPath,[...check,'--recovery='+fixture],{stdio:'inherit'});
  }
  if (title.endsWith('[check-sample-recovery]')) {
    for (const fixture of ['body','references'])
      execFileSync(process.execPath,[...check,'--recovery='+fixture],{stdio:'inherit'});
  }
}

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
