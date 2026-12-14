import { build, transform } from 'esbuild';

export async function bundle(entry, root) {
  const result = await build({
    entryPoints: [entry],
    absWorkingDir: root,
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2020',
    minify: true,
    legalComments: 'none',
    sourcemap: false,
    drop: ['debugger'],
    define: { __DEV__: 'false' },
    banner: {
      js: '/*! Cosmic Survivor — Copyright (c) Eric Schoenke / festas_builds. All Rights Reserved. */',
    },
  });
  return result.outputFiles[0].text;
}

export async function minifyCss(source) {
  const result = await transform(source, {
    loader: 'css',
    minify: true,
  });
  return result.code;
}
