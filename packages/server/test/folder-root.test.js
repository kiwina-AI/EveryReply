// The maker of the product's data folders makes a folder private, and the
// filesystem root is never a data folder: whatever path, symbolic link or chain
// of links leads to the root, the root's mode is left as it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, symlink, stat, chmod, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensurePrivateDir } from '../../../packages/server/src/util/private-dir.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const mode = async (p) => (await stat(p)).mode & 0o777;

test('a folder reached through a symbolic link is made private', async () => {
  const base = await mkdtemp(join(tmpdir(), 'er-folder-'));
  try {
    const real = join(base, 'data');
    await mkdir(real, { recursive: true });
    await chmod(real, 0o755);
    const link = join(base, 'link-to-data');
    await symlink(real, link);
    await ensurePrivateDir(link);
    assert.equal(await mode(real), 0o700, 'a folder with a wide mode, reached through a symbolic link, is made private');
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('the filesystem root keeps its mode, by every path that leads to it', async () => {
  const base = await mkdtemp(join(tmpdir(), 'er-folder-'));
  const before = await mode('/');
  try {
    const direct = '/';
    const link = join(base, 'link-to-root');
    await symlink('/', link);
    const chain = join(base, 'link-to-link');
    await symlink(link, chain);
    const dotted = join(base, '..', '..', '..', '..', '..', '..', '..', '..');
    for (const path of [direct, link, chain, dotted]) {
      await ensurePrivateDir(path);
      assert.equal(await mode('/'), before, `the mode of the filesystem root was changed through ${path}`);
    }
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('the one folder maker decides by the path the folder really is, not by the path it was given', async () => {
  const text = await readFile(join(ROOT, 'packages/server/src/util/private-dir.js'), 'utf8');
  assert.match(text, /realpath/, 'the one folder maker reads no resolved path, so a symbolic link to the filesystem root is not seen');
  const guarded = text.split('\n').find((l) => /realpath/.test(l) && /resolve\(/.test(l));
  assert.ok(guarded, 'the resolved path is read but never compared with the filesystem root');
});

test('no module changes a folder mode of its own', async () => {
  const bad = [];
  const walk = async (dir) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.name.endsWith('.js')) {
        const path = relative(ROOT, p).split('\\').join('/');
        if (path.endsWith('server/src/util/private-dir.js')) continue;
        const text = await readFile(p, 'utf8');
        // A file's own mode is written where the file is written; a folder's mode belongs to the one maker.
        for (const [i, line] of text.split('\n').entries()) {
          if (/chmod\(/.test(line) && /0o7\d\d/.test(line)) bad.push(`${path}:${i + 1}: ${line.trim().slice(0, 80)}`);
        }
      }
    }
  };
  for (const pkg of ['server', 'core', 'try', 'worker', 'widget']) {
    try { await walk(join(ROOT, 'packages', pkg, 'src')); } catch { /* a package without a source folder here */ }
  }
  assert.deepEqual(bad, [], 'a module beside the one folder maker changes a folder mode');
});
