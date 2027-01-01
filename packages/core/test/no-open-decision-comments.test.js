// A comment describes what the code does: none calls a behaviour an open or pending decision.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const PENDING = /\b(?:open|pending|unsettled|unresolved)\s+(?:owner\s+)?decision\b|\bowner(?:'s)?\s+decision\b/i;

function* sources(dir) {
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'test', 'vendor', 'build', 'dist'].includes(name) || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.(m?js|sh)$/.test(name)) yield p;
  }
}

test('no source comment calls a behaviour an open decision', () => {
  assert.match('// Open owner decision: the two hosts differ.', PENDING, 'the search cannot see its own specimen');
  const found = [];
  let seen = 0;
  for (const p of [...sources(join(ROOT, 'packages')), ...sources(join(ROOT, 'scripts'))]) {
    seen++;
    readFileSync(p, 'utf8').split('\n').forEach((line, i) => { if (PENDING.test(line)) found.push(`${p.slice(ROOT.length)}:${i + 1}`); });
  }
  assert.ok(seen > 100, 'the sources were not found');
  assert.deepEqual(found, []);
});
