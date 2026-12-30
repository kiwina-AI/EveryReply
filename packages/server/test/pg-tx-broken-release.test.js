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
