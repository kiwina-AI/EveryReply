// A value put into text through String.replace is put in as text: a value
// holding $&, $1 or $` never changes the text around it. Every replacement the
// product makes is found by search, and one whose text comes from a value must
// go in through a function.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDirOf } from '../../../packages/server/src/util/own-data-dir.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Every source and console file of the product, found by search. */
function productFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'vendor' || name === 'test' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  for (const pkg of readdirSync(join(ROOT, 'packages'))) {
    for (const d of ['src', 'ui']) {
      const dir = join(ROOT, 'packages', pkg, d);
      try { if (statSync(dir).isDirectory()) walk(dir); } catch { /* the package has no such folder */ }
    }
  }
  return out;
}

const REPLACE = /\.replace(?:All)?\(\s*(?:\/(?:\\.|\[[^\]]*\]|[^/\n])+\/[a-z]*|'(?:\\.|[^'])*'|"(?:\\.|[^"])*")\s*,\s*([^\n]*)/g;
// A replacement given as a function, or as a literal the author wrote whole.
const A_FUNCTION = /^(?:\(|function\b|[A-Za-z_$][\w$]*\s*=>)/;
const A_LITERAL = /^('(?:\\.|[^'])*'|"(?:\\.|[^"])*"|`[^`${]*`)\s*[,)]/;

/** A replacement from a value that can hold no $ at all, with the reason. */
const NO_DOLLAR_POSSIBLE = new Map([
  ['packages/server/src/store/pg-store.js', 'the replacement is the thousandths of a second, three digits and nothing else'],
]);

test('every replacement whose text comes from a value goes in through a function', () => {
  const files = productFiles();
  assert.ok(files.length > 100, `${files.length} product files`);
  const bad = [];
  let replacements = 0;
  for (const f of files) {
    for (const m of f.text.matchAll(REPLACE)) {
      const r = m[1].trim();
      replacements++;
      if (A_FUNCTION.test(r)) continue;
      if (A_LITERAL.test(r)) continue; // a text the author wrote whole, $ patterns and all
      if (NO_DOLLAR_POSSIBLE.has(f.path)) continue;
      bad.push(`${f.path}: ${m[0].replace(/\s+/g, ' ').slice(0, 90)}`);
    }
  }
  assert.ok(replacements >= 20, `${replacements} replacements`);
  assert.deepEqual(bad.sort(), [], 'a value goes into text as a pattern, not as text');
});

test('property: a store path reaches the refusal as it was given', () => {
  fc.assert(fc.property(fc.string({ maxLength: 40 }).filter((p) => !p.startsWith('/')), (given) => {
    const out = dataDirOf(given);
    assert.equal(out.ok, false, 'a path that is not absolute was accepted');
    assert.ok(out.message.includes(given), `the path ${JSON.stringify(given)} is not in the refusal as it was given`);
  }), { numRuns: 300 });
});

test("the bakery's store path holding a dollar pattern reaches the refusal whole", () => {
  const given = "data$&$1$`.json";
  const out = dataDirOf(given);
  assert.equal(out.ok, false);
  assert.ok(out.message.includes(given), `the refusal reads ${JSON.stringify(out.message)}`);
});
