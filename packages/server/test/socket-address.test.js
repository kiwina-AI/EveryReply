// Every local socket the product opens is opened at an address the kernel
// accepts: a path socket's address is bounded, wherever the data folder and the
// temporary folder are, and the address returned can really be listened on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { adminSocketPath } from '../../../packages/server/src/admin-socket.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** The address of a path socket, as the kernel bounds it: 108 bytes on Linux, 104 on macOS. */
const KERNEL_BOUND = 104;

/** Listen on an address and report what the kernel said. @param {string} path */
function listenOn(path) {
  return new Promise((done) => {
    const server = createServer();
    server.once('error', (err) => done({ ok: false, code: err?.code ?? String(err) }));
    server.listen(path, () => server.close(() => done({ ok: true })));
  });
}

test('the administrator socket is opened beside the data folder when the address fits', async () => {
  const base = await mkdtemp(join(tmpdir(), 'er-sock-'));
  try {
    const store = join(base, 'everyreply.json');
    const path = adminSocketPath(store);
    assert.equal(path, join(base, '.everyreply.json.admin.sock'), 'the socket is opened beside the data folder');
    assert.deepEqual(await listenOn(path), { ok: true }, `the kernel refused ${path}`);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('a long temporary folder still leaves an address the kernel accepts', async () => {
  const saved = process.env.TMPDIR;
  const base = await mkdtemp(join(tmpdir(), 'er-sock-'));
  try {
    // A temporary folder as macOS writes it: /var/folders/xx/<thirty characters>/T/
    process.env.TMPDIR = join(base, 'folders', 'q7', 'z'.repeat(42), 'T');
    const store = '/' + 'd'.repeat(120) + '/everyreply.json';
    const path = adminSocketPath(store);
    assert.ok(Buffer.byteLength(path) <= KERNEL_BOUND, `the address is ${Buffer.byteLength(path)} bytes: ${path}`);
    assert.deepEqual(await listenOn(path), { ok: true }, `the kernel refused ${path}`);
  } finally {
    if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
    await rm(base, { recursive: true, force: true });
  }
});

test('every data folder and every temporary folder give an address the kernel accepts', () => {
  const saved = process.env.TMPDIR;
  try {
    fc.assert(fc.property(fc.integer({ min: 1, max: 220 }), fc.integer({ min: 1, max: 220 }), (store, tmp) => {
      process.env.TMPDIR = '/' + 'T'.repeat(tmp);
      const path = adminSocketPath('/' + 's'.repeat(store) + '/everyreply.json');
      assert.ok(Buffer.byteLength(path) <= KERNEL_BOUND, `${Buffer.byteLength(path)} bytes with a data folder of ${store} and a temporary folder of ${tmp}: ${path}`);
      assert.ok(path.endsWith('.sock'), `the address is not a socket file: ${path}`);
    }), { numRuns: 500 });
  } finally { if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved; }
});

test('every address of a path socket in the product is bounded before it is used', async () => {
  const bad = [];
  const walk = async (dir) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.name.endsWith('.js')) {
        const text = await readFile(p, 'utf8');
        const path = relative(ROOT, p).split('\\').join('/');
        // A module that makes a path for a socket file states a bound in bytes for it.
        if (!/\.sock\b/.test(text)) continue;
        if (!/byteLength/.test(text)) bad.push(path);
      }
    }
  };
  for (const pkg of ['server', 'core', 'try', 'worker']) {
    try { await walk(join(ROOT, 'packages', pkg, 'src')); } catch { /* a package without a source folder here */ }
  }
  assert.deepEqual(bad, [], 'a module makes a socket address with no bound on its length');
});
