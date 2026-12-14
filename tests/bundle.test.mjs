import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { bundle } from '../tools/bundle.mjs';

test('bundles named imports and exports once, preserving module scope', async (t) => {
  const dir = await mkdtemp(join(process.cwd(), '.test-bundle-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'dep.js'), 'export const value = 41;\nexport function add(x) { return x + value; }\n');
  await writeFile(join(dir, 'main.js'), "import { value as v, add } from './dep.js';\nglobalThis.answer = add(v);\n");
  const output = await bundle(join(dir, 'main.js'), dir);
  const context = {};
  runInNewContext(output, context);
  assert.equal(context.answer, 82);
  assert.doesNotMatch(output, /^import /m);
});

test('bundles default, namespace, re-exports, dynamic imports and circular modules', async (t) => {
  const dir = await mkdtemp(join(process.cwd(), '.test-bundle-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = join(dir, 'main.js');
  await writeFile(join(dir, 'dep.js'), `
    import { readValue } from './cycle.js';
    export const value = 40;
    export default function answer() { return readValue() + 2; }
  `);
  await writeFile(join(dir, 'cycle.js'), `
    import { value } from './dep.js';
    export function readValue() { return value; }
  `);
  await writeFile(join(dir, 'barrel.js'), "export { default } from './dep.js';\nexport * from './dep.js';\n");
  await writeFile(entry, `
    import answer, * as dep from './barrel.js';
    globalThis.answer = answer() + dep.value;
    globalThis.dynamic = import('./dep.js').then((module) => module.value);
    // export default and import('not-a-module') must not be interpreted here.
    globalThis.literal = "export default and import('not-a-module')";
  `);
  const context = {};
  runInNewContext(await bundle(entry, dir), context);
  assert.equal(context.answer, 82);
  assert.equal(await context.dynamic, 40);
  assert.equal(context.literal, "export default and import('not-a-module')");
});

test('bundler rejects unresolved source modules', async (t) => {
  const dir = await mkdtemp(join(process.cwd(), '.test-bundle-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = join(dir, 'main.js');
  await writeFile(entry, "import { missing } from './src/missing.js';\n");
  await assert.rejects(bundle(entry, dir), /Could not resolve|src\/missing\.js/);
});

test('production define removes dev-only mock code', async (t) => {
  const dir = await mkdtemp(join(process.cwd(), '.test-bundle-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = join(dir, 'main.js');
  await writeFile(entry, `
    if (__DEV__) {
      globalThis.marker = 'dev-mock-NOT-A-REAL-TRANSACTION';
    } else {
      globalThis.production = true;
    }
    debugger;
  `);
  const output = await bundle(entry, dir);
  const context = {};
  runInNewContext(output, context);
  assert.equal(context.production, true);
  assert.doesNotMatch(output, /dev-mock-NOT-A-REAL-TRANSACTION/);
  assert.doesNotMatch(output, /\bdebugger\b/);
  assert.ok(output.startsWith('/*! Cosmic Survivor — Copyright (c) Eric Schoenke / festas_builds. All Rights Reserved. */'));
});
