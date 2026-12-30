// A real store for the Try rules' tests: the JSON store in a temporary
// directory on a settable clock. Each test closes what it opens.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readConfig } from '../../src/config.js';
import { JsonStore } from '../../../server/src/store/json-store.js';

export const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);

/** @param {Record<string,string>} [env] */
export function tryConfig(env = {}) {
  return readConfig({ DEMO_SPEND_LIMIT: '2', ...env }).config;
}

export async function tryStore(start = T0) {
  const dir = await mkdtemp(join(tmpdir(), 'er-try-core-'));
  const clock = { t: start, now: () => clock.t };
  const store = new JsonStore({ path: join(dir, 'store.json'), now: clock.now });
  await store.init();
  return { store, clock, close: async () => { await store.close(); await rm(dir, { recursive: true, force: true }); } };
}
