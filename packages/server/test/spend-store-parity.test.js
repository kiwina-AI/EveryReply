// The in-memory store the core tests use and the real store behind
// spendStoreOf must behave alike; a fake that is more lenient than the
// real store hides defects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonStore } from '../src/store/json-store.js';
import { spendStoreOf } from '../src/store/spend-adapter.js';
import { makeStore } from '../../core/test/llm-fakes.js';

async function scenario(s) {
  const out = [];
  await s.settingSet('a', 'text');
  await s.settingSet('b', 2);
  await s.settingSet('c', true);
  out.push(await s.settingGet('a'), await s.settingGet('b'), await s.settingGet('c'), await s.settingGet('missing'));
  out.push(await s.settingSet('d', { x: 1 }).then(() => 'stored', () => 'refused'));
  await s.settingSet('a', null);
  out.push(await s.settingGet('a'));
  out.push((await s.usageAdd('k', 'p', { calls: 2 })).calls, (await s.usageAdd('k', 'p', { calls: -5 })).calls);
  return out;
}

test('the core test store and the real store agree on settings and counters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-parity-'));
  try {
    const real = new JsonStore({ path: join(dir, 's.json'), menuSize: 4 });
    await real.init();
    const want = await scenario(spendStoreOf(real));
    await real.close();
    assert.deepEqual(await scenario(makeStore()), want);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
