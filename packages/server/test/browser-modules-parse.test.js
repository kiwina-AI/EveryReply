// Every module the browser loads from the console's mounts parses as a module
// (a stray backtick in one file once broke the console three times, and
// nothing parsed the browser's own code before a commit).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { MOUNT_DIRS } from '../ui/serve.js';

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== 'node_modules' && n !== 'test') walk(p, out); } else if (n.endsWith('.js')) out.push(p);
  }
  return out;
}

test('every browser module of the product parses as an ES module', () => {
  // The product's own mounts (the vendored packages are parsed by their publishers).
  const own = MOUNT_DIRS.filter((m) => m.prefix === '/ui/' || m.prefix === '/core/').flatMap((m) => walk(m.dir));
  assert.ok(own.length > 40, `${own.length} modules`);
  const bad = [];
  for (const f of own) {
    // Parsed as a module from its text, whatever the file's package says.
    const r = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: readFileSync(f, 'utf8'), encoding: 'utf8' });
    if (r.status !== 0) bad.push(`${f}: ${(r.stderr || '').split('\n').find((l) => /Error/.test(l)) ?? r.status}`);
  }
  assert.deepEqual(bad, []);
});

test('every module the console reaches from its entry is one the server serves', async () => {
  const { consoleStatic } = await import('../ui/serve.js');
  const { posix } = await import('node:path');
  const seen = new Set();
  const missing = [];
  const queue = ['/ui/console/main.js'];
  while (queue.length) {
    const addr = queue.shift();
    if (seen.has(addr)) continue;
    seen.add(addr);
    const hit = consoleStatic(addr);
    if (!hit) { missing.push(addr); continue; }
    const text = readFileSync(hit.file, 'utf8');
    for (const m of text.matchAll(/(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^import\s+['"]([^'"]+)['"]/gm)) {
      const spec = m[1] || m[2] || m[3];
      if (!spec.startsWith('.') && !spec.startsWith('/')) continue;
      queue.push(spec.startsWith('/') ? spec : posix.normalize(posix.join(posix.dirname(addr), spec)));
    }
  }
  assert.ok(seen.size > 40, `${seen.size} modules reached`);
  assert.deepEqual(missing, []);
});
