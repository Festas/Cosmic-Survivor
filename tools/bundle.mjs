// Small, deliberately restrictive bundler for this project's named ES imports.
// Reject unsupported syntax rather than silently emitting an incomplete build.
import { readFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { transform } from 'esbuild';

export async function bundle(entry, root) {
  const modules = new Map();
  const visiting = new Set();
  const idOf = (file) => relative(root, file).split(sep).join('/');

  async function visit(file) {
    file = resolve(file);
    if (visiting.has(file)) throw new Error(`Circular module dependency: ${idOf(file)}`);
    if (modules.has(file)) return;
    if (!file.startsWith(resolve(root) + sep)) throw new Error(`Module outside root: ${file}`);
    visiting.add(file);
    let source = await readFile(file, 'utf8');
    const deps = [];
    source = source.replace(/^import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]\s*;/gm, (_, names, specifier) => {
      if (!specifier.startsWith('.') || !specifier.endsWith('.js')) throw new Error(`Unsupported import: ${specifier}`);
      const dep = resolve(dirname(file), specifier);
      deps.push(dep);
      const bindings = names.split(',').map((name) => name.trim()).filter(Boolean)
        .map((name) => name.replace(/\s+as\s+/, ': ')).join(', ');
      return `const { ${bindings} } = __load(${JSON.stringify(idOf(dep))});`;
    });
    const exports = [];
    source = source.replace(/^export\s+(const|function|class)\s+([A-Za-z_$][\w$]*)/gm, (_, kind, name) => {
      exports.push(name);
      return `${kind} ${name}`;
    });
    if (/^(?:import|export)\s/m.test(source) || /\bimport\s*\(/.test(source)) {
      throw new Error(`Unsupported module syntax in ${idOf(file)}`);
    }
    for (const dep of deps) await visit(dep);
    visiting.delete(file);
    modules.set(file, `${JSON.stringify(idOf(file))}: (__load) => {\n${source}\nreturn { ${exports.join(', ')} };\n}`);
  }
  await visit(entry);
  const source = `const __modules = {\n${[...modules.values()].join(',\n')}\n};\nconst __cache = Object.create(null);\nfunction __load(id) { return __cache[id] || (__cache[id] = __modules[id](__load)); }\n__load(${JSON.stringify(idOf(resolve(entry)))});\n`;
  const result = await transform(source, {
    loader: 'js',
    target: 'es2020',
    minify: true,
    legalComments: 'none',
    sourcemap: false,
  });
  return result.code;
}
