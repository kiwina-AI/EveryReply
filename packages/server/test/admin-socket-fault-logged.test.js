// A fault of the listening administrator socket is logged and never takes the server down.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readConfig } from '../../core/src/config.js';
import { JsonStore } from '../src/store/json-store.js';
import { listenAdminSocket } from '../src/admin-socket.js';

test('an error on the listening socket is logged, not thrown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-sockfault-'));
  const path = join(dir, 'everyreply.json');
  const { config } = readConfig({ JSON_STORE_PATH: path });
  const store = new JsonStore({ path });
  await store.init();
  const warned = [];
  const sock = await listenAdminSocket({ store, config, publicOrigin: () => null }, { log: { warn: (f, m) => warned.push(m) } });
  try {
    assert.ok(sock);
    const fault = Object.assign(new Error('fault'), { code: 'EBADF' });
    assert.doesNotThrow(() => sock.server.emit('error', fault));
    assert.deepEqual(warned, ['admin socket fault']);
  } finally {
    await sock?.close();
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
});
