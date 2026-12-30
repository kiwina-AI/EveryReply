// A pattern with the g flag remembers where it stopped: a test that reads one
// with .test() or .exec() more than once skips matches, and a check that skips a
// match passes while the defect stands. No test in the tree holds one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Every test file of the product. */
function testFiles() {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules') continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(test|case)\.js$/.test(e.name)) out.push(p);
    }
  };
  for (const dir of ['packages', 'scripts']) {
    const d = join(ROOT, dir);
    try { if (statSync(d).isDirectory()) walk(d); } catch { /* a folder this tree does not have */ }
  }
  return out;
}

test('a pattern with the g flag read twice does skip a match, which is why no test may keep one', () => {
  const pattern = /bakery/g;
  const lines = ['the bakery opens at six', 'the bakery closes at four'];
  const found = lines.filter((l) => pattern.test(l));
  assert.equal(found.length, 1, 'a pattern with the g flag skips a match when it is read twice');
  const fresh = lines.filter((l) => new RegExp(/bakery/g.source).test(l));
  assert.equal(fresh.length, 2, 'a pattern read afresh finds every match');
});

test('however many lines a check reads, a pattern made afresh finds every match', () => {
  fc.assert(fc.property(fc.array(fc.constantFrom('bakery', 'sourdough', 'bakery loaf'), { minLength: 2, maxLength: 12 }), (lines) => {
    const held = /bakery/g;
    const byHeld = lines.filter((l) => held.test(l)).length;
    const byFresh = lines.filter((l) => new RegExp('bakery').test(l)).length;
    const really = lines.filter((l) => l.includes('bakery')).length;
    assert.equal(byFresh, really, 'a pattern made afresh missed a line');
    assert.ok(byHeld <= byFresh, 'a pattern that is kept finds no more than one made afresh');
  }), { numRuns: 100 });
});

test('no test in the tree reads a kept pattern that remembers where it stopped', () => {
  const bad = [];
  for (const p of testFiles()) {
    const text = readFileSync(p, 'utf8');
    const path = relative(ROOT, p).split('\\').join('/');
    if (/(pattern-not-reused\.test)\.js$/.test(path)) continue;
    // A pattern named once at the top of a file, with the g or y flag, read later by .test or .exec.
    const kept = [...text.matchAll(/^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\/(?:\\.|\[[^\]]*\]|[^/\n])+\/([a-z]*)\s*;/gm)]
      .filter((m) => /[gy]/.test(m[2]))
      .map((m) => m[1]);
    for (const name of new Set(kept)) {
      const reads = [...text.matchAll(new RegExp(`\\b${name}\\.(test|exec)\\(`, 'g'))];
      if (reads.length > 0) bad.push(`${path}: ${name} has the g or y flag and is read with .${reads[0][1]}()`);
    }
  }
  assert.deepEqual(bad, [], 'a test reads a kept pattern that remembers where it stopped, and can skip a match');
});

test('every pattern a check holds for several subjects is read afresh or holds no g flag', () => {
  // The two shapes that are safe: a new pattern per read, or a pattern without the g flag.
  const lines = ['bakery one', 'bakery two', 'bakery three'];
  assert.equal(lines.filter((l) => new RegExp(/bakery/g.source).test(l)).length, 3, 'a new pattern per read is safe');
  assert.equal(lines.filter((l) => /bakery/.test(l)).length, 3, 'a pattern without the g flag is safe');
});
