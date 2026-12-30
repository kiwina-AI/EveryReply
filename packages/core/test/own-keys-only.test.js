// A name read from a page, a file or a request is looked up among a table's own
// entries only: "constructor" or "__proto__" never finds an inherited value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pageModel } from '../src/page-model.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const IN_TABLE = /(?<![\w.'"`])[a-z]\w* in [A-Z][A-Z0-9_]{2,}\s*(\)|&&|\|\||\?|;)/;

test('no source looks a name up in a constant table with the in operator', () => {
  assert.ok(IN_TABLE.test('if (tag in HEADING) x();'), 'the search cannot see its own specimen');
  const files = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { if (!['node_modules', 'test', 'build', 'vendor'].includes(e.name)) walk(p); } else if (p.endsWith('.js')) files.push(p); } };
  walk(ROOT);
  assert.ok(files.length > 50, 'no subjects found');
  const hits = [];
  for (const f of files) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\*\*?|\*)/.test(line)) return;
      const code = line.replace(/\/\/.*$/, '').replace(/'[^']*'|"[^"]*"|`[^`]*`/g, "''");
      if (IN_TABLE.test(code)) hits.push(`${f.slice(ROOT.length)}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, []);
});

test('a page whose elements are named after inherited properties reads as plain text', () => {
  const m = pageModel('<html><body><constructor>A</constructor><__proto__>B</__proto__><tostring>C</tostring><h2>Real</h2></body></html>', 'https://www.bakery.example/');
  assert.doesNotMatch(m.text, /native code|function|\[object/);
  assert.deepEqual(m.headings.map((h) => h.text), ['Real']);
});
