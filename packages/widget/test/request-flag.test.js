// A flag a request can set is true for one written form and for nothing else:
// a reader that takes any value as true gives a visitor the behaviour behind
// the flag by writing anything at all. Subjects are found by search: every
// flag read from a request in the source, and every reader driven here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { fileURLToPath } from 'node:url';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { frameQuery } from '../../../packages/widget/src/serve.js';
import { allStringKeys, t as coreT } from '../../../packages/core/src/strings.js';
import { readSettings } from '../../../packages/widget/src/browser/settings.js';

// The browser modules read their words from the table the page carries.
globalThis.__ER_TEXT__ = Object.fromEntries(allStringKeys().map((k) => [k, coreT(k)]));

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SITE = 'https://er.kiwina.ai';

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
  for (const pkg of ['core', 'server', 'widget', 'worker', 'try']) {
    const dir = join(ROOT, 'packages', pkg, 'src');
    try { if (statSync(dir).isDirectory()) walk(dir); } catch { /* the package is not in this tree */ }
  }
  return out;
}

// The written form a flag is true for, as the contract keeps it.
const TRUE_FORM = "'1'";
// A flag read from a request: the name it is kept under and the comparison made.
const FLAG = /(\w+):\s*([^,\n]*\b(?:q|query|req\.query|searchParams)\b[^,\n]*?)(?=,\n|\n)/g;

test('every flag read from a request is true for one form only', () => {
  const files = sourceFiles();
  assert.ok(files.length > 50, `${files.length} source files`);
  const flags = [];
  const wrong = [];
  for (const f of files) {
    for (const m of f.text.matchAll(FLAG)) {
      const read = m[2];
      if (!/===|!==|Boolean\(/.test(read)) continue;
      flags.push(`${f.path}: ${m[1]}`);
      if (!read.includes(`=== ${TRUE_FORM}`)) wrong.push(`${f.path}: ${m[1]} is ${read.trim()}`);
    }
  }
  assert.ok(flags.length >= 3, `${flags.length} flags read from a request`);
  assert.deepEqual(wrong.sort(), [], `a flag is true for more than ${TRUE_FORM}`);
});

/** Each reader of a request flag, by the flags it returns. */
const MEASURED = {
  "the widget frame's query": (value) => {
    const q = frameQuery({ tenant: 'abc', preview: value, key: 'k', pa: 'p' });
    return { preview: q.preview };
  },
  "the widget script's own address": (value) => {
    const src = `${SITE}/widget.js?tenant=abc&preview=${encodeURIComponent(value)}&frame=${encodeURIComponent(value)}`;
    const s = readSettings({ tenant: 'abc' }, src);
    return { preview: s.preview, frame: s.frame };
  },
};

test('property: no value but the one form turns a flag on', () => {
  const other = fc.string({ minLength: 1, maxLength: 8 }).filter((v) => v !== '1' && !/[\s&=#?]/.test(v));
  fc.assert(fc.property(other, (value) => {
    for (const [name, run] of Object.entries(MEASURED)) {
      for (const [flag, on] of Object.entries(run(value))) {
        assert.equal(on, false, `${name}: ${flag} is on for a value that is not the one form`);
      }
    }
  }), { numRuns: 200 });
  for (const [name, run] of Object.entries(MEASURED)) {
    for (const [flag, on] of Object.entries(run('1'))) {
      assert.equal(on, true, `${name} never turns ${flag} on`);
    }
  }
});

test('a visitor of the bakery writing preview=0 is no preview', () => {
  assert.equal(frameQuery({ tenant: 'bakery', preview: '0' }).preview, false);
  assert.equal(readSettings({ tenant: 'bakery' }, `${SITE}/widget.js?tenant=bakery&preview=0`).preview, false);
});
