// Finds the product's source files by search, for class-wide tests.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** Every file under packages/<pkg>/<sub> whose name matches. */
export function sourceFiles({ sub = 'src', match = /\.js$/ } = {}) {
  const files = [];
  for (const pkg of readdirSync(join(ROOT, 'packages'))) {
    const dir = join(ROOT, 'packages', pkg, sub);
    try { if (statSync(dir).isDirectory()) walk(dir, files); } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
  return files.filter((f) => match.test(f)).map((f) => ({ path: relative(ROOT, f), text: readFileSync(f, 'utf8') }));
}

/** Lines of a file matching a pattern, as "path:line: text". */
export function hits(files, pattern, allow = () => false) {
  const out = [];
  for (const f of files) {
    f.text.split('\n').forEach((line, i) => {
      if (pattern.test(line) && !allow(f, line)) out.push(`${f.path}:${i + 1}: ${line.trim()}`);
    });
  }
  return out;
}
