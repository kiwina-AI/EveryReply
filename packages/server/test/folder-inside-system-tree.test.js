// A folder the product finds already made inside a system tree belongs to the
// host, not to the product: its mode is left as it is. Only a folder this start
// made itself is made private.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, stat, chmod, rm, rmdir, access } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import fc from 'fast-check';
import { ensurePrivateDir } from '../../../packages/server/src/util/private-dir.js';
import { NEVER_TREES } from '../../../packages/server/src/util/own-data-dir.js';

const mode = async (p) => (await stat(p)).mode & 0o777;
const writable = async (p) => { try { await access(p, 2); return true; } catch { return false; } };

/** A folder inside a system tree that an ordinary account may make: /var/tmp on this host. */
async function inSystemTree() {
  for (const parent of ['/var/tmp', '/var/lock', '/run/user/' + process.getuid()]) {
    if (NEVER_TREES.some((t) => parent === t || parent.startsWith(t + '/')) && await writable(parent)) return parent;
  }
  return null;
}

test('a folder already made inside a system tree keeps its mode', async (t) => {
  const parent = await inSystemTree();
  if (!parent) return t.skip('no writable folder inside a system tree on this host');
  const dir = join(parent, 'er-qa-' + randomBytes(6).toString('hex'));
  try {
    await mkdir(dir, { mode: 0o755 });
    await chmod(dir, 0o755);
    assert.equal(await mode(dir), 0o755, 'the folder is made with a mode the product would narrow');
    await ensurePrivateDir(dir);
    assert.equal(await mode(dir), 0o755, `the mode of ${dir}, a folder found inside a system tree, was changed`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a folder the product makes inside a system tree is private from the start', async (t) => {
  const parent = await inSystemTree();
  if (!parent) return t.skip('no writable folder inside a system tree on this host');
  const dir = join(parent, 'er-qa-' + randomBytes(6).toString('hex'), 'data');
  try {
    await ensurePrivateDir(dir);
    assert.equal(await mode(dir), 0o700, 'a folder the product makes is private');
  } finally { await rm(join(dir, '..'), { recursive: true, force: true }); }
});

test('a folder already made outside every system tree is still made private', async (t) => {
  const parent = '/tmp';
  if (!await writable(parent)) return t.skip('the shared temporary folder is not writable on this host');
  const dir = join(parent, 'er-qa-' + randomBytes(6).toString('hex'));
  try {
    await mkdir(dir, { mode: 0o755 });
    await chmod(dir, 0o755);
    await ensurePrivateDir(dir);
    assert.equal(await mode(dir), 0o700, 'a data folder of the product below a shared root is made private');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('no folder inside a system tree has its mode changed, whatever the name', async (t) => {
  const parent = await inSystemTree();
  if (!parent) return t.skip('no writable folder inside a system tree on this host');
  await fc.assert(fc.asyncProperty(
    fc.stringMatching(/^[a-z]{3,10}$/), fc.constantFrom(0o755, 0o750, 0o777, 0o711),
    async (name, m) => {
      const dir = join(parent, 'er-qa-' + name);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { mode: m });
      await chmod(dir, m);
      try {
        await ensurePrivateDir(dir);
        assert.equal(await mode(dir), m, `the mode of ${dir} was changed from ${m.toString(8)}`);
      } finally { await rmdir(dir).catch(() => {}); }
    },
  ), { numRuns: 20 });
});
