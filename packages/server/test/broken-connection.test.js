// A connection whose transaction could not be rolled back is destroyed, never
// returned to the pool for the next request: the pool is told the connection is
// broken. The transaction helpers are found by search.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PgStore } from '../../../packages/server/src/store/pg-store.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Every source file of the server, found by search. */
function serverFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  walk(join(ROOT, 'packages/server/src'));
  return out;
}

test('no module that rolls a transaction back gives a connection back without a word on the failure', () => {
  const files = serverFiles();
  const holders = files.filter((f) => /ROLLBACK/.test(f.text));
  assert.ok(holders.length >= 1, `${holders.length} modules roll a transaction back`);
  const bad = [];
  for (const f of holders) {
    // A release with nothing in its hands keeps the connection in the pool,
    // whatever happened to the transaction it was carrying.
    for (const line of f.text.split('\n')) {
      if (!/\brelease\(\s*\)/.test(line)) continue;
      bad.push(`${f.path}: a connection is given back with nothing said of the failure - ${line.trim()}`);
    }
  }
  assert.deepEqual([...new Set(bad)].sort(), [], 'a connection whose rollback failed goes back to the pool');
});

/** A pool whose connections record how each one was given back. */
function poolRecording(failAt) {
  const released = [];
  const pool = {
    connect: async () => ({
      query: async (text) => {
        if (text === failAt) throw Object.assign(new Error(`${text} failed`), { code: '08006' });
        if (text === 'BEGIN' && failAt === 'work') return { rows: [], rowCount: 0 };
        return { rows: [], rowCount: 0 };
      },
      release: (err) => released.push(err === undefined ? 'kept' : 'destroyed'),
    }),
    query: async () => ({ rows: [], rowCount: 0 }),
    end: async () => {},
  };
  return { pool, released };
}

/** The store over a pool of this kind. */
function storeOver(pool) {
  const store = new PgStore({ url: 'postgres://x/y' });
  store._pool = pool;
  return store;
}

test('property: a transaction whose rollback fails destroys the connection', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom('ROLLBACK'), async (failAt) => {
    const { pool, released } = poolRecording(failAt);
    const store = storeOver(pool);
    await assert.rejects(() => store._tx(async () => { throw new Error('the work failed'); }));
    assert.deepEqual(released, ['destroyed'], 'the connection went back to the pool');
  }), { numRuns: 5 });
});

test('a transaction that commits gives its connection back to the pool', async () => {
  const { pool, released } = poolRecording('never');
  const store = storeOver(pool);
  assert.equal(await store._tx(async () => 'done'), 'done');
  assert.deepEqual(released, ['kept'], 'a sound connection was destroyed');
});

test("a rollback that succeeds after a failed write gives the connection back", async () => {
  const { pool, released } = poolRecording('never');
  const store = storeOver(pool);
  await assert.rejects(() => store._tx(async () => { throw new Error('the work failed'); }));
  assert.deepEqual(released, ['kept'], 'a sound connection was destroyed');
});
