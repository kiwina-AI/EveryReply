// Runs the store conformance suite against the JSON store always, and against
// Postgres when TEST_DATABASE_URL is set (unreachable is a failure, never a skip).
// Also ties the interface, both prototypes and the suite together by reflection.
import { ensurePgcrypto } from './helpers/pg-extension.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { defineStoreConformance, conformanceMethods } from '../../core/src/store-conformance.js';
import { JsonStore } from '../src/store/json-store.js';
import { PgStore } from '../src/store/pg-store.js';
import { STORE_METHODS, PRUNERS, FILE_RETURNING, NO_FILE_DELETES } from '../src/store/interface.js';

const dirs = [];
after(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }); });

defineStoreConformance({
  name: 'json', test, assert,
  fresh: async ({ now, menuSize }) => {
    const dir = await mkdtemp(join(tmpdir(), 'er-store-'));
    dirs.push(dir);
    const path = join(dir, 'data', 'everyreply.json');
    const store = new JsonStore({ path, now, menuSize });
    await store.init();
    return { store, reopen: async () => {
      await store.close();
      const again = new JsonStore({ path, now, menuSize });
      await again.init();
      return again;
    } };
  },
});

const PG_URL = process.env.TEST_DATABASE_URL;
if (!PG_URL) {
  test('postgres conformance', { skip: 'TEST_DATABASE_URL is not set: the Postgres store was not run' }, () => {});
} else {
  const admin = new pg.Pool({ connectionString: PG_URL, max: 2 });
  const schemas = [];
  after(async () => {
    for (const s of schemas) await admin.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
    await admin.end();
  });
  test('postgres: the test database is reachable', async () => {
    await ensurePgcrypto(admin);
  });
  defineStoreConformance({
    name: 'postgres', test, assert,
    fresh: async ({ now, menuSize }) => {
      const schema = `t_${randomBytes(6).toString('hex')}`;
      await admin.query(`CREATE SCHEMA ${schema}`);
      schemas.push(schema);
      const pool = { connectionString: PG_URL, options: `-c search_path=${schema}`, max: 6 };
      const store = new PgStore({ pool, now, menuSize });
      await store.init();
      return { store, reopen: async () => {
        await store.close();
        const again = new PgStore({ pool, now, menuSize });
        await again.init();
        return again;
      } };
    },
  });
}

/** Public methods of a prototype: functions not starting with an underscore. */
function methodsOf(proto) {
  return Object.getOwnPropertyNames(proto)
    .filter((n) => n !== 'constructor' && !n.startsWith('_') && typeof proto[n] === 'function').sort();
}

test('both stores implement exactly the interface, and every method has a conformance case', () => {
  const declared = [...STORE_METHODS].sort();
  assert.deepEqual(methodsOf(JsonStore.prototype), declared);
  assert.deepEqual(methodsOf(PgStore.prototype), declared);
  const covered = conformanceMethods();
  assert.deepEqual(declared.filter((m) => !covered.has(m)), []);
  assert.deepEqual([...covered].filter((m) => !declared.includes(m)), [], 'a case names a method the interface lacks');
});

test('every pruner is a method, and every deleting method is classified as returning files or naming none', () => {
  for (const m of [...Object.values(PRUNERS), ...FILE_RETURNING, ...NO_FILE_DELETES]) assert.ok(STORE_METHODS.includes(m), m);
  const deleting = STORE_METHODS.filter((n) => /^(delete|purge|prune)/.test(n));
  assert.deepEqual(deleting.filter((m) => !FILE_RETURNING.includes(m) && !NO_FILE_DELETES.includes(m)), []);
  assert.deepEqual(FILE_RETURNING.filter((m) => NO_FILE_DELETES.includes(m)), []);
});
