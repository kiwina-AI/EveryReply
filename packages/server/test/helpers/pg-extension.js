// The test databases' pgcrypto, created under the lock the schema migration
// takes, so that no test file's creation races a migration in another file.
import { LOCK_KEY } from '../../src/store/pg-schema.js';

/** Every test file runs this before it creates a schema. @param {import('pg').Pool|import('pg').Client} pool */
export async function ensurePgcrypto(pool) {
  // A client is used as it is; a pool lends one.
  const lent = 'totalCount' in pool;
  const client = lent ? await /** @type {import('pg').Pool} */ (pool).connect() : /** @type {any} */ (pool);
  /** @type {unknown} */
  let broken = null;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LOCK_KEY]);
    await client.query('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA public');
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch((e) => { broken = e; }); // the connection itself failed, and is never reused
    throw err;
  } finally {
    if (lent) client.release(/** @type {any} */ (broken ?? undefined));
  }
}
