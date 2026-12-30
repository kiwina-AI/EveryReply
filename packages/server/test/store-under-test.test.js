// Under the test runner no store file can be opened outside a temporary folder,
// which keeps every test away from a live store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/store/index.js';

test('under test a store file outside the temporary folder is refused; inside one it opens', async () => {
  for (const path of ['/data/everyreply.json', '/var/lib/everyreply/store.json']) {
    await assert.rejects(openStore({ NODE_TEST_CONTEXT: '1', JSON_STORE_PATH: path, MENU_SIZE: 4 }), /under test/);
  }
  const dir = await mkdtemp(join(tmpdir(), 'er-under-test-'));
  try {
    const s = await openStore({ NODE_TEST_CONTEXT: '1', JSON_STORE_PATH: join(dir, 's.json'), MENU_SIZE: 4 });
    await s.close();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
