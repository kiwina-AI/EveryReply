// Every time the server reads is taken from the one clock, which honours an injected clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = new URL('../src/', import.meta.url).pathname;
// The browser scripts run on the visitor's machine; the clock module is the wall clock's one reader.
const OWN = new Set(['util/clock.js']);
const files = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? (n === 'browser' ? [] : files(p)) : n.endsWith('.js') ? [p] : []; });

test('no server module reads the wall clock directly', () => {
  const all = files(SRC);
  assert.ok(all.length > 50, 'the search found the server modules');
  const direct = all.filter((p) => !OWN.has(relative(SRC, p)) && /\bDate\.now\(\)/.test(readFileSync(p, 'utf8'))).map((p) => relative(SRC, p));
  assert.deepEqual(direct, []);
});
