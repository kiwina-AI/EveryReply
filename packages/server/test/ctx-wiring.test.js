// Every service method the source calls on ctx exists on a booted server. An
// optional call (ctx.x?.y?.()) on a misspelt or unwired service does nothing in
// silence; only the optional package modules may be absent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/server.js';
import { sourceFiles } from './helpers/source.js';

const OPTIONAL = new Set(['tryFeature', 'renderer', 'fetchTransport', 'resolve', 'renderFetch', 'ssoFetch']);
const CALL = /\bctx\.(\w+)\??\.(\w+)\??\.?\(/g;

test('every ctx service method called in the source exists after boot', async () => {
  const calls = new Map();
  for (const f of sourceFiles().filter((x) => x.path.startsWith('packages/server/src/'))) for (const m of f.text.matchAll(CALL)) calls.set(`${m[1]}.${m[2]}`, f.path);
  assert.ok(calls.size > 10, 'no ctx calls found');
  assert.ok([...'ctx.previewX?.warmUp?.()'.matchAll(CALL)].length === 1, 'scan cannot see its specimen');
  const dir = await mkdtemp(join(tmpdir(), 'er-wiring-'));
  const s = await startServer({ NODE_TEST_CONTEXT: '1', PORT: '0', JSON_STORE_PATH: join(dir, 's.json'), UPLOAD_DIR: join(dir, 'u'), LOG_LEVEL: 'silent' }, { stderr: () => {} });
  try {
    const missing = [];
    for (const [key, path] of calls) {
      const [field, method] = key.split('.');
      if (OPTIONAL.has(field)) continue;
      if (typeof s.ctx[field]?.[method] !== 'function') missing.push(`${key} (${path})`);
    }
    assert.deepEqual(missing, []);
  } finally {
    await s.close();
    await rm(dir, { recursive: true, force: true });
  }
});
