// Every worker the server starts with its output captured reads that output off:
// what a worker writes is never held in memory until the worker ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../../', import.meta.url).pathname;
function* sources(dir) {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'test') continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (n.endsWith('.js')) yield p;
  }
}

test('every worker started with stdout or stderr captured resumes each captured stream', () => {
  let found = 0;
  for (const pkg of ['core/src', 'server/src', 'worker/src']) {
    let dir; try { dir = join(root, pkg); statSync(dir); } catch { continue; }
    for (const f of sources(dir)) {
      const src = readFileSync(f, 'utf8');
      if (!/new Worker\(/.test(src)) continue;
      for (const stream of ['stdout', 'stderr']) {
        if (!new RegExp(`\\b${stream}:\\s*true`).test(src)) continue;
        found++;
        assert.match(src, new RegExp(`\\.${stream}\\.resume\\(\\)`), `${f}: ${stream} is captured and never read`);
      }
    }
  }
  assert.ok(found > 0, 'no captured worker stream was found');
});
