// Every bound on how long a computation takes is judged through the one timing helper, which
// allows a few attempts: a busy machine slows an attempt, never every attempt. Found by search.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
// Waits on an event rather than computations: a read abandoned by its caller, a reply in a browser.
const WAITS = new Set(['packages/core/test/reader-guard.test.js', 'packages/widget/test/flow.test.js']);

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === 'node_modules') return [];
    return statSync(p).isDirectory() ? files(p) : n.endsWith('.js') ? [p] : [];
  });
}

test('no test judges an elapsed time outside the timing helper', () => {
  const found = [];
  for (const pkg of readdirSync(join(ROOT, 'packages'))) {
    const dir = join(ROOT, 'packages', pkg, 'test');
    let list = [];
    try { list = files(dir); } catch { continue; }
    for (const f of list) {
      const rel = relative(ROOT, f).split('\\').join('/');
      if (WAITS.has(rel) || rel.endsWith('/helpers/timing.js')) continue;
      const src = readFileSync(f, 'utf8');
      src.split('\n').forEach((line, i) => {
        if (/assert\.ok\(.*(\.now\(\)|hrtime\.bigint\(\))\s*-/.test(line) || /assert\.ok\(\s*(ms|took|elapsed|large \/ small)\s*</.test(line)) found.push(`${rel}:${i + 1}`);
      });
    }
  }
  assert.deepEqual(found, []);
});
