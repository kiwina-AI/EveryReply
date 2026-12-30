// A text put in by String.replace is never read for $ patterns: an inserted value goes in through a function.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../../', import.meta.url).pathname;
function files(dir, out = []) {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'test' || n === 'vendor') continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out); else if (n.endsWith('.js')) out.push(p);
  }
  return out;
}

test('no replace call inserts an interpolated template as its pattern text', () => {
  const all = readdirSync(join(ROOT, 'packages')).flatMap((pkg) => ['src', 'ui']
    .map((d) => join(ROOT, 'packages', pkg, d)).filter((d) => { try { return statSync(d).isDirectory(); } catch { return false; } }))
    .flatMap((d) => files(d));
  assert.ok(all.length > 100, `${all.length} files`);
  const bad = [];
  for (const f of all) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/\.replace(All)?\((?:\/(?:\\.|[^/\n])+\/[a-z]*|'[^']*'|"[^"]*"),\s*`[^`]*\$\{/.test(line)) bad.push(`${f.slice(ROOT.length)}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});
