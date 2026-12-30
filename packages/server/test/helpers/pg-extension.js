// The test databases' pgcrypto, created under the lock the schema migration
// takes, so that no test file's creation races a migration in another file.
import { LOCK_KEY } from '../../src/store/pg-schema.js';

/** @param {import('pg').Pool} pool */
export async function ensurePgcrypto(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LOCK_KEY]);
    await client.query('CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA public');
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined); // the connection itself failed
    throw err;
  } finally {
    client.release();
  }
}
