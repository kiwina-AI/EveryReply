// A folder the product keeps its own data in is private whether the product made
// it or found it made. Subjects are found by search: every module that makes a
// private folder is driven against a folder left open at several modes, and one
// neither driven nor named fails the first case. A maker may end private or refuse
// the folder; it may not write into a folder every account on the host can read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sourceFiles, hits } from './helpers/source.js';
import { ensureDir, writeUpload } from '../src/sites/files.js';
import { ensurePrivateDir } from '../src/util/private-dir.js';
import { loadDocument } from '../src/store/json-file.js';
import { directoryUsable } from '../src/preview/render-disk.js';

const OPEN_MODES = [0o755, 0o777, 0o750, 0o705];

/**
 * Each maker: given a folder that already exists, either leave it private or
 * refuse it. `use` returns true when the module went on to use the folder.
 */
const MAKERS = Object.freeze({
  'packages/server/src/util/private-dir.js': async (dir) => { await ensurePrivateDir(dir); return true; },
  'packages/server/src/sites/files.js': async (dir) => { await writeUpload(dir, new Uint8Array([1, 2, 3])); return true; },
  'packages/server/src/store/json-file.js': async (dir) => { await loadDocument(join(dir, 'store.json'), 5); return true; },
  'packages/server/src/preview/render-disk.js': async (dir) => directoryUsable({ dir, private: true }, -1),
});

const MAKES_A_PRIVATE_FOLDER = /mkdir\([^;]*0o700/;

test('every module that makes a private folder is driven here', () => {
  const files = sourceFiles({ sub: 'src' });
  assert.ok(files.length > 50, `${files.length} source files`);
  const makers = files.filter((f) => MAKES_A_PRIVATE_FOLDER.test(f.text));
  assert.ok(makers.length >= 2, `${makers.length} modules make a private folder`);
  assert.deepEqual(makers.filter((f) => !MAKERS[f.path]).map((f) => f.path), [], hits(makers, MAKES_A_PRIVATE_FOLDER).join('\n'));
});

test('a folder found open is made private, or it is refused', async () => {
  const left = [];
  for (const [path, run] of Object.entries(MAKERS)) {
    for (const mode of OPEN_MODES) {
      const root = mkdtempSync(join(tmpdir(), 'er-folder-'));
      try {
        const dir = join(root, 'data');
        mkdirSync(dir, { mode });
        const used = await run(dir);
        const after = statSync(dir).mode & 0o777;
        if (used && (after & 0o077) !== 0) left.push(`${path}: a folder at ${mode.toString(8)} is still ${after.toString(8)} and was used`);
      } finally { rmSync(root, { recursive: true, force: true }); }
    }
  }
  assert.deepEqual(left, []);
});

test('a folder the product makes itself is private', async () => {
  const root = mkdtempSync(join(tmpdir(), 'er-folder-'));
  try {
    const dir = join(root, 'a', 'b');
    await ensureDir(dir);
    assert.equal(statSync(dir).mode & 0o077, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
