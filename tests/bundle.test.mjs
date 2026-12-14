import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { bundle } from '../tools/bundle.mjs';

test('bundles named imports and exports once, preserving module scope', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cosmic-bundle-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'dep.js'), 'export const value = 41;\nexport function add(x) { return x + value; }\n');
  await writeFile(join(dir, 'main.js'), "import { value as v, add } from './dep.js';\nglobalThis.answer = add(v);\n");
  const output = await bundle(join(dir, 'main.js'), dir);
  const context = {};
  runInNewContext(output, context);
  assert.equal(context.answer, 82);
  assert.doesNotMatch(output, /^import /m);
});

test('bundler rejects unsupported syntax and circular dependencies', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cosmic-bundle-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = join(dir, 'main.js');
  await writeFile(entry, "import thing from './dep.js';\n");
  await assert.rejects(bundle(entry, dir), /Unsupported module syntax/);
  await writeFile(entry, "import { b } from './dep.js';\nexport const a = b;\n");
  await writeFile(join(dir, 'dep.js'), "import { a } from './main.js';\nexport const b = a;\n");
  await assert.rejects(bundle(entry, dir), /Circular module dependency/);
});
