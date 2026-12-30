// Postgres start-up migration. The
// shipped db/schema.sql is the only definition of the schema; every statement
// in it is idempotent and additive, and it is applied at every start.
import { readFile } from 'node:fs/promises';

export const SCHEMA_URL = new URL('../../../../db/schema.sql', import.meta.url);
export const LOCK_KEY = 'everyreply-schema';

async function hasColumn(client, table, column) {
  const r = await client.query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2`, [table, column]);
  return r.rowCount > 0;
}

async function hasTable(client, table) {
  const r = await client.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1`, [table]);
  return r.rowCount > 0;
}

/**
 * Apply the schema in place under a transaction advisory lock (released with the
 * transaction, whatever happens), then the one-time opening-menu backfill when
 * this start added `overrides.in_menu`. A connection that failed is destroyed,
 * never returned to the pool.
 * @param {import('pg').Pool} pool @param {number} menuSize @param {string} [schemaText]
 */
export async function migrate(pool, menuSize, schemaText) {
  const sql = schemaText ?? await readFile(SCHEMA_URL, 'utf8');
  const client = await pool.connect();
  /** @type {unknown} */
  let failed = null;
  try {
    await client.query('BEGIN');
    try {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LOCK_KEY]);
      const fresh = !(await hasTable(client, 'tenants'));
      const needsMenu = (await hasTable(client, 'overrides')) && !(await hasColumn(client, 'overrides', 'in_menu'));
      const body = fresh ? sql : sql.replace(/^\s*CREATE EXTENSION[^;]*;/gim, '');
      await client.query(body);
      if (needsMenu) {
        await client.query(
          `UPDATE overrides SET in_menu = true WHERE id IN (
             SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY tenant_id ORDER BY created_at, id) AS n
                               FROM overrides) ranked WHERE n <= $1)`, [menuSize]);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined); // the connection itself failed; it is destroyed below
      throw err;
    }
  } catch (err) {
    failed = err;
    throw err;
  } finally {
    client.release(failed ? /** @type {Error} */ (failed instanceof Error ? failed : new Error(String(failed))) : undefined);
  }
}
