import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite, rewriteServiceWorkerPrecache } from '../tools/build.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('service-worker precache rewriting supports CRLF and rejects leftover src paths', () => {
  const worker = [
    'const ASSETS = [',
    "  './index.html',",
    "  './assets/icon.svg',",
    "  './src/main.js',",
    "  './src/engine/mock.js',",
    '];',
    "self.addEventListener('install', () => {});",
    '',
  ].join('\r\n');
  const rewritten = rewriteServiceWorkerPrecache(worker);
  const assets = rewritten.match(/const ASSETS\s*=\s*\[([\s\S]*?)\r?\n\];/)[1];

  assert.match(rewritten, /\r\n/);
  assert.doesNotMatch(assets, /['"]\.\/src\//);
  assert.equal((assets.match(/['"]\.\/bundle\.js['"]/g) || []).length, 1);
  assert.throws(() => rewriteServiceWorkerPrecache('const ASSETS = [\n];'), /missing \.\/assets\/icon\.svg/);
});

test('production build minifies CSS and omits source precache paths and dev mock marker', async (t) => {
  const scratch = await mkdtemp(join(root, '.test-build-'));
  const output = join(scratch, 'dist');
  t.after(() => rm(scratch, { recursive: true, force: true }));

  await buildSite({ root, dist: output });

  const [css, worker, bundle] = await Promise.all([
    readFile(join(output, 'styles.css'), 'utf8'),
    readFile(join(output, 'sw.js'), 'utf8'),
    readFile(join(output, 'bundle.js'), 'utf8'),
  ]);
  const assets = worker.match(/const ASSETS\s*=\s*\[([\s\S]*?)\r?\n\];/)[1];

  assert.doesNotMatch(assets, /['"]\.\/src\//);
  assert.match(assets, /['"]\.\/bundle\.js['"]/);
  assert.ok(css.length < (await readFile(join(root, 'styles.css'), 'utf8')).length);
  assert.doesNotMatch(bundle, /dev-mock-/);
});
