// The data-folder ownership check: decided on the resolved path, the
// walk never follows a link or leaves the filesystem, and only foreign entries
// change owner. The entrypoint and reset-admin both reach it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { mkdtemp, rm, mkdir, writeFile, symlink, readFile } from 'node:fs/promises';
import * as realFs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  dataDirOf, mayHandOver, prepareDataDir, foreignEntries, walkSameDevice, ownerOfNearest, dropTo,
  NEVER_TREES, SHARED_ROOTS, PROGRAM_TREES,
} from '../src/util/own-data-dir.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

test('a relative store path and a store directly under / are refused with the specified words', () => {
  assert.deepEqual(dataDirOf('data/everyreply.json'), { ok: false, message: 'JSON_STORE_PATH must be an absolute path (got: data/everyreply.json)' });
  assert.deepEqual(dataDirOf('/everyreply.json'), { ok: false, message: 'JSON_STORE_PATH must name a file inside a directory, not the root' });
  assert.deepEqual(dataDirOf('/data/everyreply.json'), { ok: true, dir: '/data' });
});

test('system and program trees are never handed over, created or not, at any depth', () => {
  const seg = fc.stringMatching(/^[a-z0-9_-]{1,8}$/);
  fc.assert(fc.property(fc.constantFrom(...NEVER_TREES), fc.array(seg, { maxLength: 3 }), fc.boolean(), (top, rest, empty) => {
    const real = [top, ...rest].join('/');
    const created = PROGRAM_TREES.includes(top) ? true : false;
    return mayHandOver({ real, created, empty }) === false;
  }));
  for (const r of ['/', ...SHARED_ROOTS]) assert.equal(mayHandOver({ real: r, created: false, empty: true }), false, r);
});

test('below a shared root only an empty folder is handed over; a new empty folder anywhere but /app and /config', () => {
  for (const r of SHARED_ROOTS) {
    assert.equal(mayHandOver({ real: r + '/x', created: false, empty: false }), false, r);
    assert.equal(mayHandOver({ real: r + '/x', created: false, empty: true }), true, r);
  }
  assert.equal(mayHandOver({ real: '/usr/local/er', created: true, empty: true }), true);
  assert.equal(mayHandOver({ real: '/app/data', created: true, empty: true }), false);
  assert.equal(mayHandOver({ real: '/config/data', created: true, empty: true }), false);
  assert.equal(mayHandOver({ real: '/data', created: false, empty: false }), true);
  assert.equal(mayHandOver({ real: '/applications', created: false, empty: false }), true, 'a prefix of a name is not the tree');
});

test('the walk changes only foreign entries, never follows a link and never leaves the filesystem', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-own-'));
  try {
    const outside = join(dir, 'outside');
    const data = join(dir, 'data');
    await mkdir(join(outside, 'deep'), { recursive: true });
    await writeFile(join(outside, 'deep', 'secret'), 'x');
    await mkdir(join(data, 'uploads'), { recursive: true });
    await writeFile(join(data, 'everyreply.json'), '{}');
    await symlink(outside, join(data, 'link-dir'));
    await symlink(join(outside, 'deep', 'secret'), join(data, 'link-file'));
    const seen = [...walkSameDevice(data)].map(([p]) => p.slice(data.length) || '/');
    assert.deepEqual(seen.sort(), ['/', '/everyreply.json', '/link-dir', '/link-file', '/uploads']);
    const me = { uid: process.getuid(), gid: process.getgid() };
    assert.deepEqual(foreignEntries(data, me.uid, me.gid), [], 'everything is already owned');
    const foreign = foreignEntries(data, me.uid + 1, me.gid);
    assert.deepEqual(foreign.map((p) => p.slice(data.length) || '/').sort(), ['/', '/everyreply.json', '/link-dir', '/link-file', '/uploads']);
    assert.ok(!foreign.some((p) => p.startsWith(outside)), 'a link target would be changed');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a folder this start creates is handed over, and only its foreign entries change owner', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-own-'));
  try {
    const calls = [];
    const io = { ...realFs, lchownSync: (p) => calls.push(p), chmodSync: (p, m) => calls.push(`${p}:${m.toString(8)}`) };
    const target = join(dir, 'fresh', 'everyreply.json');
    const r = prepareDataDir(target, { uid: process.getuid() + 1, gid: process.getgid() }, io);
    assert.equal(r.handed, true);
    const real = realFs.realpathSync(join(dir, 'fresh'));
    assert.deepEqual(calls, [real, `${real}:700`]);
    realFs.writeFileSync(target, '{}');
    const again = prepareDataDir(target, { uid: process.getuid(), gid: process.getgid() }, { ...io, lchownSync: () => assert.fail('nothing was foreign') });
    assert.equal(again.handed, false, 'a non-empty folder under a shared root that this start did not create stays');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a folder reached through a link or ".." is decided on its resolved path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-own-'));
  try {
    await mkdir(join(dir, 'real'));
    await writeFile(join(dir, 'real', 'keep'), 'x');
    await symlink(join(dir, 'real'), join(dir, 'alias'));
    const io = { ...realFs, lchownSync: () => {}, chmodSync: () => {} };
    const r = prepareDataDir(join(dir, 'alias', 'everyreply.json'), { uid: 1, gid: 1 }, io);
    assert.equal(r.real, realFs.realpathSync(join(dir, 'real')));
    const viaDots = prepareDataDir(join(dir, 'real', '..', 'real', 'everyreply.json'), { uid: 1, gid: 1 }, io);
    assert.equal(viaDots.real, r.real);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the owner of a path not yet created is the owner of its nearest existing folder', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-own-'));
  try {
    const o = ownerOfNearest(join(dir, 'a', 'b', 'everyreply.json'));
    assert.equal(o.uid, process.getuid());
    assert.equal(o.path, realFs.realpathSync(dir));
    assert.throws(() => ownerOfNearest(join(dir, 'x'), { realpathSync: () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); } }));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a tool drops to the store owner only when it is root and the owner is not', () => {
  const calls = [];
  const proc = (uid) => ({ getuid: () => uid, setgroups: (g) => calls.push(['groups', g]), setgid: (g) => calls.push(['gid', g]), setuid: (u) => calls.push(['uid', u]) });
  assert.equal(dropTo({ uid: 1000, gid: 1000 }, /** @type {any} */ (proc(1000))), false);
  assert.equal(dropTo({ uid: 0, gid: 0 }, /** @type {any} */ (proc(0))), false);
  assert.equal(dropTo({ uid: 1000, gid: 1001 }, /** @type {any} */ (proc(0))), true);
  assert.deepEqual(calls, [['groups', [1001]], ['gid', 1001], ['uid', 1000]], 'the group must be set before the user');
});

test('the entrypoint prepares the folder through this module and does nothing else as root', async () => {
  const sh = await readFile(join(ROOT, 'docker-entrypoint.sh'), 'utf8');
  assert.match(sh, /set -euo pipefail/);
  assert.match(sh, /packages\/server\/src\/util\/own-data-dir\.js/);
  assert.doesNotMatch(sh, /\bchown\b|\bchmod\b|\bmkdir\b/, 'ownership logic belongs in own-data-dir.js only');
  assert.match(sh, /exec su-exec node "\$@"/);
});

test('a hard-linked file in the data folder is never handed over: its other name may lie outside the folder', async () => {
  const { mkdtemp, writeFile, link, mkdir, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { foreignEntries } = await import('../src/util/own-data-dir.js');
  const top = await mkdtemp(join(tmpdir(), 'er-links-'));
  try {
    await mkdir(join(top, 'data'));
    await writeFile(join(top, 'outside.txt'), 'x');
    await link(join(top, 'outside.txt'), join(top, 'data', 'linked.txt'));
    await writeFile(join(top, 'data', 'own.txt'), 'y');
    const listed = foreignEntries(join(top, 'data'), -1, -1).map((p) => p.split('/').pop());
    assert.ok(listed.includes('own.txt'), 'an ordinary file was not listed');
    assert.ok(!listed.includes('linked.txt'), 'a hard-linked file would be handed over');
  } finally { await rm(top, { recursive: true, force: true }); }
});

test('the entrypoint helper refuses an owner that is not written in digits: an empty one is never the superuser', async () => {
  const { spawnSync } = await import('node:child_process');
  const dir = await mkdtemp(join(tmpdir(), 'er-own-'));
  try {
    const script = join(ROOT, 'packages/server/src/util/own-data-dir.js');
    for (const [uid, gid] of [['', ''], [' ', '1000'], ['1000', ''], ['0x10', '1000'], ['1e3', '1000'], ['-1', '1000']]) {
      const r = spawnSync(process.execPath, [script, join(dir, 'store.json'), uid, gid], { encoding: 'utf8' });
      assert.notEqual(r.status, 0, `${JSON.stringify([uid, gid])} was taken`);
      assert.match(r.stderr, /uid and gid are required/, JSON.stringify([uid, gid]));
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('an entry removed while the data folder is walked is passed over, and any other failure still stops the walk', async () => {
  const { walkSameDevice: walk } = await import('../src/util/own-data-dir.js');
  const dir = { isDirectory: () => true, dev: 1 };
  const file = { isDirectory: () => false, dev: 1 };
  const enoent = () => Object.assign(new Error('gone'), { code: 'ENOENT' });
  const io = {
    lstatSync: (p) => { if (p === '/d') return dir; if (p === '/d/sub') return dir; if (p === '/d/a') return file; throw enoent(); },
    readdirSync: (p) => { if (p === '/d') return ['a', 'tmp', 'sub']; throw enoent(); },
  };
  assert.deepEqual([...walk('/d', io)].map(([p]) => p).sort(), ['/d', '/d/a', '/d/sub']);
  const denied = { ...io, lstatSync: (p) => { if (p === '/d') return dir; throw Object.assign(new Error('no'), { code: 'EACCES' }); } };
  assert.throws(() => [...walk('/d', denied)], /no/);
});
