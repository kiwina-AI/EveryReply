// Store selection: Postgres when
// DATABASE_URL is set and non-empty, otherwise the JSON file at JSON_STORE_PATH.
// Reads only the frozen configuration object, never the environment.
import { resolve, sep } from 'node:path';
import { JsonStore } from './json-store.js';
import { tmpdir } from 'node:os';
import { realpathSync } from 'node:fs';
import { PgStore, pgPoolConfig } from './pg-store.js';

/**
 * @param {Readonly<Record<string, any>>} config  from packages/core/src/config.js readConfig
 * @param {{now?:() => number}} [o]
 * @returns {Promise<import('./interface.js').Store>}
 */
export async function openStore(config, o = {}) {
  const menuSize = config.MENU_SIZE;
  const url = typeof config.DATABASE_URL === 'string' ? config.DATABASE_URL.trim() : '';
  const path = resolve(config.JSON_STORE_PATH);
  // Under the test runner a store file lives only in a temporary folder: a test never writes into a live store.
  if (!url && config.NODE_TEST_CONTEXT && !path.startsWith(realpathSync(tmpdir()) + sep) && !path.startsWith(tmpdir() + sep)) {
    throw new Error(`store: under test the store file must be in ${tmpdir()} (got ${path})`);
  }
  const store = url
    ? new PgStore({ pool: pgPoolConfig(url, config.PGPASSWORD), menuSize, now: o.now })
    : new JsonStore({ path, menuSize, now: o.now });
  try {
    await store.init();
  } catch (err) {
    await store.close().catch(() => { /* the store never opened; the opening error is reported */ });
    throw err;
  }
  return /** @type {any} */ (store);
}
