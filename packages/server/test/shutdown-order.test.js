// A stop signal ends new connections at once; work already started finishes after.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/server.js';

test('while background work is finishing at shutdown, the server takes no new connection', { timeout: 20000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-stop-'));
  const lines = [];
  const s = await startServer({ NODE_TEST_CONTEXT: '1', PORT: '0', JSON_STORE_PATH: join(dir, 's.json'), UPLOAD_DIR: join(dir, 'u'), LOG_LEVEL: 'info' }, { stderr: () => {}, stdout: (l) => lines.push(String(l)) });
  let finish;
  s.ctx.sites.learner.background('held work', () => new Promise((ok) => { finish = ok; }));
  const closing = s.close('SIGTERM');
  try {
    await new Promise((r) => setTimeout(r, 300));
    const reached = await fetch(`http://127.0.0.1:${s.port}/health`).then(() => true, () => false);
    assert.equal(reached, false, 'a new connection is refused while the held work finishes');
  } finally {
    finish();
    await closing;
    await rm(dir, { recursive: true, force: true });
  }
});
