// The maker of the product's data folders leaves every folder of the host
// alone: the filesystem root, the system trees and the shared roots keep their
// modes, and only a folder the product makes below one is made private.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, symlink, stat, chmod, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { ensurePrivateDir } from '../../../packages/server/src/util/private-dir.js';
import { NEVER_TREES, SHARED_ROOTS } from '../../../packages/server/src/util/own-data-dir.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const mode = async (p) => (await stat(p)).mode & 0o777;
/** The folders of the host, every one of which keeps its mode. */
const HOST_FOLDERS = ['/', ...NEVER_TREES, ...SHARED_ROOTS];

test('every folder of the host keeps its mode, by its own path and through a symbolic link', async () => {
  const base = await mkdtemp(join(tmpdir(), 'er-sys-'));
  const before = new Map();
  try {
    for (const dir of HOST_FOLDERS) {
      try { before.set(dir, await mode(dir)); } catch { /* a folder this host does not have */ }
    }
    assert.ok(before.size >= 8, `the host has folders the product must leave alone (${before.size} found)`);
    for (const [dir, was] of before) {
      await ensurePrivateDir(dir);
      assert.equal(await mode(dir), was, `the mode of ${dir} was changed`);
      const link = join(base, 'link' + dir.replace(/\//g, '-'));
      await symlink(dir, link);
      await ensurePrivateDir(link);
      assert.equal(await mode(dir), was, `the mode of ${dir} was changed through a symbolic link to it`);
    }
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('a folder of the product below a shared root is still made private', async () => {
  const base = await mkdtemp(join(tmpdir(), 'er-sys-'));
  try {
    const data = join(base, 'everyreply-data');
    await mkdir(data, { recursive: true });
    await chmod(data, 0o755);
    await ensurePrivateDir(data);
    assert.equal(await mode(data), 0o700, 'a folder of the product below a shared root is made private');
    const deeper = join(data, 'uploads', 'bakery');
    await ensurePrivateDir(deeper);
    assert.equal(await mode(deeper), 0o700, 'a folder the product makes is made private');
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('no path that names a folder of the host, however written, changes its mode', async () => {
  const base = await mkdtemp(join(tmpdir(), 'er-sys-'));
  const before = await mode('/tmp');
  try {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom('/tmp', '/home', '/var', '/etc'),
      fc.constantFrom((d) => d, (d) => d + '/', (d) => d + '/.', (d) => d + '/./', (d) => '/' + d.slice(1) + '/../' + d.slice(1)),
      async (dir, shape) => {
        let was;
        try { was = await mode(dir); } catch { return; }
        await ensurePrivateDir(shape(dir));
        assert.equal(await mode(dir), was, `the mode of ${dir} was changed through ${shape(dir)}`);
      },
    ), { numRuns: 40 });
    assert.equal(await mode('/tmp'), before, 'the shared temporary folder was changed');
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('the one folder maker holds the list of the host folders, and no module holds a second list', async () => {
  const text = await readFile(join(ROOT, 'packages/server/src/util/private-dir.js'), 'utf8');
  assert.match(text, /NEVER_TREES/, 'the one folder maker does not read the list of system trees');
  assert.match(text, /SHARED_ROOTS/, 'the one folder maker does not read the list of shared roots');
  assert.match(text, /realpath/, 'the one folder maker decides by the path it was given rather than the folder it really is');
  const bad = [];
  const walk = async (dir) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.name.endsWith('.js')) {
        const path = relative(ROOT, p).split('\\').join('/');
        if (path.endsWith('util/own-data-dir.js')) continue;
        const body = await readFile(p, 'utf8');
        if (/'\/etc'/.test(body) && /'\/var'/.test(body)) bad.push(path);
      }
    }
  };
  for (const pkg of ['server', 'core', 'try', 'worker']) {
    try { await walk(join(ROOT, 'packages', pkg, 'src')); } catch { /* a package without a source folder here */ }
  }
  assert.deepEqual(bad, [], 'a module holds a second list of the host folders');
});

test('every reserved folder is known by the folder it resolves to as well as by its written name', async () => {
  const { realpath } = await import('node:fs/promises');
  const { resolvedToo } = await import('../src/util/private-dir.js');
  const { NEVER_TREES, SHARED_ROOTS } = await import('../src/util/own-data-dir.js');
  const all = [...NEVER_TREES, ...SHARED_ROOTS];
  const known = await resolvedToo(all);
  let linked = 0;
  for (const p of all) {
    const real = await realpath(p).catch(() => p);
    if (real !== p) linked++;
    assert.ok(known.includes(p) && known.includes(real), `${p} resolves to ${real}, which is not reserved`);
  }
  assert.ok(linked > 0, 'no reserved folder on this host is a link');
});
