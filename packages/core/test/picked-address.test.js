// A line of the page pick names the page it was made from, and a stored address
// always names its own page. Subjects are found by search: every module that
// returns a map back from a listed address to a stored one is driven here, and
// one neither driven nor named fails the first case.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { fileURLToPath } from 'node:url';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { catalogueLines } from '../../../packages/core/src/answer-context.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Every source file of the product, found by search. */
function sourceFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  for (const pkg of ['core', 'server']) walk(join(ROOT, 'packages', pkg, 'src'));
  return out;
}

/** The listers driven here, by the module that holds each. */
const MEASURED = {
  'packages/core/src/answer-context.js': (visible) => catalogueLines(visible),
};

const BACK = /\bback(?:\s*[,:})]|\.set\()/;

test('every module that maps a listed address back to a stored one is driven here', () => {
  const files = sourceFiles();
  assert.ok(files.length > 50, `${files.length} source files`);
  const listers = files.filter((f) => BACK.test(f.text) && /\.set\(/.test(f.text));
  assert.ok(listers.length >= 1, `${listers.length} modules map a listed address back`);
  assert.deepEqual(listers.filter((f) => !MEASURED[f.path]).map((f) => f.path), []);
});

const ADDRESS = fc.constantFrom(
  'https://www.bakery.example/menu a', 'https://www.bakery.example/menu%20a',
  'https://www.bakery.example/caf%C3%A9', 'https://www.bakery.example/café',
  'https://www.bakery.example/team', 'https://www.bakery.example/hours%2Fsummer',
);

test('property: a stored address names its own page, and a listed line names the page it was made from', () => {
  for (const [path, run] of Object.entries(MEASURED)) {
    fc.assert(fc.property(fc.uniqueArray(ADDRESS, { minLength: 1, maxLength: 6 }), (urls) => {
      const visible = urls.map((url, i) => ({ url, title: `Page ${i}`, slug: `page-${i}` }));
      const { lines, back } = run(visible);
      for (const e of visible) assert.equal(back.get(e.url), e.url, `${path}: a stored address names another page`);
      for (const line of lines) {
        const listed = String(line).split(' - ')[0];
        const stored = back.get(listed);
        assert.ok(stored, `${path}: a listed line names no page`);
        const owner = visible.find((e) => e.url === stored);
        assert.ok(owner, `${path}: a listed line names an address no page has`);
        let plain = owner.url;
        try { plain = decodeURI(owner.url); } catch { plain = owner.url; }
        assert.ok(plain === listed || owner.url === listed, `${path}: ${listed} names the page at ${owner.url}`);
      }
    }), { numRuns: 200 });
  }
});

test("the bakery's two menu pages each keep their own address, in either order", () => {
  const a = { url: 'https://www.bakery.example/menu a', title: 'Menu', slug: 'menu' };
  const b = { url: 'https://www.bakery.example/menu%20a', title: 'Menu, encoded', slug: 'menu-encoded' };
  for (const visible of [[a, b], [b, a]]) {
    const { back } = catalogueLines(visible);
    assert.equal(back.get(a.url), a.url);
    assert.equal(back.get(b.url), b.url);
  }
});
