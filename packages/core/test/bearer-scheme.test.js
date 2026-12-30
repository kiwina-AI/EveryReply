// The Bearer scheme is read in any case, by the one reader both the server and the Worker use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { bearerValue } from '../src/bearer.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

test('property: the scheme name is read in every case, and the value after it is kept whole', () => {
  const casing = fc.array(fc.boolean(), { minLength: 6, maxLength: 6 })
    .map((up) => [...'bearer'].map((c, i) => (up[i] ? c.toUpperCase() : c)).join(''));
  fc.assert(fc.property(casing, fc.constantFrom(' ', '  ', '\t'), fc.stringMatching(/^[A-Za-z0-9_]{1,40}$/), (scheme, gap, value) => {
    assert.equal(bearerValue(`${scheme}${gap}${value}`), value);
  }));
});

test('a header of another scheme, or none, is no Bearer value', () => {
  for (const h of [undefined, null, '', 'Basic abc', 'Bearerabc', 'Token abc', ['Bearer abc']]) assert.equal(bearerValue(h), null, String(h));
});

test('no module outside the one reader reads the Bearer scheme itself', () => {
  const bad = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (['node_modules', 'test', 'build', 'dist'].includes(name)) continue;
      if (statSync(p).isDirectory()) { walk(p); continue; }
      if (!name.endsWith('.js')) continue;
      const rel = relative(ROOT, p).split('\\').join('/');
      if (rel === 'packages/core/src/bearer.js') continue;
      if (/startsWith\(\s*['"`]Bearer|\/\^Bearer/i.test(readFileSync(p, 'utf8'))) bad.push(rel);
    }
  };
  walk(join(ROOT, 'packages'));
  assert.deepEqual(bad, [], 'a module reads the Bearer scheme on its own');
});
