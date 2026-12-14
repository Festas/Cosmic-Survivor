// build.mjs — produce a static `dist/` folder ready for any static host.
// Development uses native ES modules; production gets a single browser bundle.

import { cp, rm, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashFiles, stampVersion } from './sw-version.mjs';
import { bundle, minifyCss } from './bundle.mjs';

const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const ENTRIES = [
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'sw.js',
  'assets',
];

export function rewriteServiceWorkerPrecache(worker) {
  const match = worker.match(/(const ASSETS\s*=\s*\[)([\s\S]*?)(\r?\n[ \t]*\];)/);
  if (!match) throw new Error('Could not find service-worker ASSETS list');

  const newline = worker.includes('\r\n') ? '\r\n' : '\n';
  const lines = match[2].split(/\r?\n/);
  const cleaned = lines.filter((line) => {
    const item = line.trim();
    return !/^['"]\.\/src\/[^'"]+['"],?$/.test(item) &&
      !/^['"]\.\/bundle\.js['"],?$/.test(item);
  });
  const iconIndex = cleaned.findIndex((line) =>
    /^(\s*)['"]\.\/assets\/icon\.svg['"],?\s*$/.test(line));
  if (iconIndex < 0) throw new Error('Service-worker ASSETS list is missing ./assets/icon.svg');
  const indentation = cleaned[iconIndex].match(/^(\s*)/)[1];
  cleaned.splice(iconIndex + 1, 0, `${indentation}'./bundle.js',`);
  const updatedWorker = worker.replace(match[0], `${match[1]}${cleaned.join(newline)}${match[3]}`);
  const updatedAssets = updatedWorker.match(/const ASSETS\s*=\s*\[([\s\S]*?)\r?\n[ \t]*\];/)?.[1] || '';
  if (/['"]\.\/src\/[^'"]+['"]/.test(updatedAssets)) {
    throw new Error('Service-worker precache still contains src/ paths');
  }
  if ((updatedAssets.match(/['"]\.\/bundle\.js['"]/g) || []).length !== 1) {
    throw new Error('Service-worker precache must contain ./bundle.js exactly once');
  }
  if (!updatedWorker.includes("'./bundle.js'")) {
    throw new Error('Rewritten service worker is missing ./bundle.js');
  }
  return updatedWorker;
}

export async function buildSite({ root = PROJECT_ROOT, dist = join(root, 'dist') } = {}) {
  root = resolve(root);
  dist = resolve(dist);
  const [bundleCode, cssCode] = await Promise.all([
    bundle(join(root, 'src/main.js'), root),
    readFile(join(root, 'styles.css'), 'utf8').then(minifyCss),
  ]);
  const sw = rewriteServiceWorkerPrecache(await readFile(join(root, 'sw.js'), 'utf8'));

  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  for (const name of ENTRIES) {
    await cp(join(root, name), join(dist, name), { recursive: true });
  }

  await writeFile(join(dist, 'bundle.js'), bundleCode);
  await writeFile(join(dist, 'styles.css'), cssCode);

  const htmlPath = join(dist, 'index.html');
  const html = await readFile(htmlPath, 'utf8');
  if (!html.includes('src="src/main.js"')) throw new Error('Missing module entry in index.html');
  await writeFile(htmlPath, html.replace('src="src/main.js"', 'src="bundle.js"'));
  const workerPath = join(dist, 'sw.js');
  await writeFile(workerPath, sw);

  // Everything except sw.js is hashed, so the value doesn't depend on itself.
  const files = (await listFiles(dist)).filter((file) => file !== workerPath);
  const entries = await Promise.all(
    files.map(async (file) => ({ path: relative(dist, file), data: await readFile(file) }))
  );
  const version = hashFiles(entries);
  await writeFile(workerPath, stampVersion(await readFile(workerPath, 'utf8'), version));
  console.log(`✓ Stamped service worker cache: cosmic-survivor-${version}`);

  const built = await readdir(dist);
  console.log(`✓ Built static site to ${relative(root, dist) || '.'}/ (${built.length} entries): ${built.join(', ')}`);
}

async function listFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await listFiles(full));
    else out.push(full);
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildSite();
}
