// A lock the server takes in Postgres ends with its transaction: a session lock
// outlives a failure on a pooled connection and stops every later start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = new URL('../src/', import.meta.url).pathname;
const files = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : p.endsWith('.js') ? [p] : []; });

test('every advisory lock the server takes is transaction-scoped', () => {
  const all = files(SRC).map((f) => ({ f: f.slice(SRC.length), text: readFileSync(f, 'utf8') }));
  const locks = all.filter((x) => /pg_(try_)?advisory_/.test(x.text));
  assert.ok(locks.length >= 1, 'no advisory lock found');
  const session = locks.filter((x) => /pg_(try_)?advisory_lock(_shared)?\s*\(/.test(x.text));
  assert.deepEqual(session.map((x) => x.f), []);
});
