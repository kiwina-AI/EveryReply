// A transaction whose rollback fails hands its connection back as broken, never to be reused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PgStore } from '../src/store/pg-store.js';

test('a failed rollback releases the connection with its error; a clean one releases it plainly', async () => {
  const released = [];
  const conn = (failRollback) => ({
    query: async (text) => { if (text === 'COMMIT') throw new Error('commit'); if (text === 'ROLLBACK' && failRollback) throw new Error('rollback'); return { rows: [] }; },
    release: (e) => released.push(e?.message ?? null),
  });
  for (const fail of [true, false]) {
    const store = Object.create(PgStore.prototype);
    store._pool = { connect: async () => conn(fail) };
    await assert.rejects(store._tx(async () => 1), /commit/);
  }
  assert.deepEqual(released, ['rollback', null]);
});

test('every code that rolls back and releases a lent connection hands a broken one back with its error', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const files = (dir, out = []) => {
    for (const n of readdirSync(dir)) {
      if (n === 'node_modules') continue;
      const p = join(dir, n);
      if (statSync(p).isDirectory()) files(p, out); else if (n.endsWith('.js')) out.push(p);
    }
    return out;
  };
  const found = [];
  for (const f of [...files('packages/server/src'), ...files('packages/server/test')]) {
    const src = readFileSync(f, 'utf8');
    if (!/query\('ROLLBACK'\)/.test(src) || !/\.release\(/.test(src) || f.endsWith('pg-tx-broken-release.test.js')) continue;
    found.push(f);
    assert.doesNotMatch(src, /query\('ROLLBACK'\)\.catch\(\(\) => undefined\)[^\n]*\n(?![\s\S]*release\((?:failed|broken))/, f);
    assert.doesNotMatch(src, /\b(?:conn|client)\.release\(\)/, f);
  }
  assert.ok(found.length >= 2, found.join(' '));
});
