// Every test file that creates a Postgres schema first makes sure pgcrypto exists in public:
// a migration never creates the extension inside a schema another file drops while it runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const ROOT = new URL('../../../', import.meta.url);
const DIRS = readdirSync(new URL('packages/', ROOT)).map((p) => `packages/${p}/test/`);

function testFiles() {
  const out = [];
  for (const d of DIRS) {
    let names = [];
    try { names = readdirSync(new URL(d, ROOT), { recursive: true }).map(String); } catch { continue; }
    for (const n of names) if (n.endsWith('.js')) out.push(d + n);
  }
  return out;
}

test('every test file creates its schemas after ensuring pgcrypto', () => {
  const creating = testFiles().filter((f) => /[`'"]CREATE SCHEMA /.test(readFileSync(new URL(f, ROOT), 'utf8')));
  assert.ok(creating.length >= 3, 'no file creating a schema found');
  const late = creating.filter((f) => {
    const s = readFileSync(new URL(f, ROOT), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    const ensure = s.search(/await ensurePgcrypto\(/);
    return ensure < 0 || ensure > s.search(/[`'"]CREATE SCHEMA /);
  });
  assert.deepEqual(late, []);
});
