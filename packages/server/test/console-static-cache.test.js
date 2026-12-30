// The console's files: this build's addresses are cached for good (their content
// never changes), the unversioned addresses always revalidate, and another
// build's addresses answer 404.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/server.js';
import { STATIC_PREFIX } from '../ui/serve.js';

test('console files: versioned addresses immutable, unversioned revalidate, other builds 404', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-static-'));
  const s = await startServer({ NODE_TEST_CONTEXT: '1', PORT: '0', JSON_STORE_PATH: join(dir, 'store.json'), LOG_LEVEL: 'silent' },
    { logger: { warn() {}, info() {}, error() {} }, stderr: () => {} });
  try {
    for (const path of ['/ui/console/main.js', '/core/strings.json', '/vendor/lit-html/lit-html.js', '/ui/base.css']) {
      const v = await s.app.inject({ method: 'GET', url: STATIC_PREFIX + path });
      assert.equal(v.statusCode, 200, path);
      assert.equal(v.headers['cache-control'], 'public, max-age=31536000, immutable', path);
      const u = await s.app.inject({ method: 'GET', url: path });
      assert.equal(u.statusCode, 200, path);
      assert.equal(u.headers['cache-control'], 'no-cache', path);
      assert.equal(u.body, v.body, path);
    }
    assert.equal((await s.app.inject({ method: 'GET', url: '/v/0000000000000000/ui/console/main.js' })).statusCode, 404);
    assert.equal((await s.app.inject({ method: 'GET', url: '/api/version' })).json().menu_size, s.ctx.config.MENU_SIZE, 'the console reads the chip limit the server enforces');
  } finally {
    await s.close();
    await rm(dir, { recursive: true, force: true });
  }
});
