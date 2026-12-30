// The upload folder is private whether the server made it or found it made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, statSync, rmSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ensureDir, writeUpload } from '../src/sites/files.js';

test('a folder found open is made private before a file is written into it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'er-uploads-'));
  try {
    const dir = join(root, 'uploads');
    mkdirSync(dir, { mode: 0o755 });
    chmodSync(dir, 0o755);
    await writeUpload(dir, new Uint8Array([1, 2, 3]));
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    const fresh = join(root, 'a', 'b');
    await ensureDir(fresh);
    assert.equal(statSync(fresh).mode & 0o077, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
