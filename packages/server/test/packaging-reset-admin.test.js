// reset-admin and the server's reset socket: the socket answers only "reset",
// is created 0600, and the command refuses any socket it cannot vouch for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:net';
import { readConfig } from '../../core/src/config.js';
import { JsonStore } from '../src/store/json-store.js';
import { mintSetupToken } from '../src/auth/setup-token.js';
import { adminSocketPath, listenAdminSocket } from '../src/admin-socket.js';
import { runResetAdmin, vouchForSocket } from '../src/cli/reset-admin.js';

async function withStore(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'er-reset-'));
  const path = join(dir, 'everyreply.json');
  const env = { JSON_STORE_PATH: path, SETUP_TOKEN_TTL_MS: '3600000' };
  const { config } = readConfig(env);
  const store = new JsonStore({ path });
  await store.init();
  try { await fn({ dir, path, env, config, store }); } finally {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
}

async function addAdmin(store) {
  await mintSetupToken(store, 3600000);
  const secret = await store.getSecret('setup_token');
  const r = await store.claimSetup({ secret, expires: JSON.parse(secret).expires }, { email: 'admin@example.com', password_hash: 'not-a-real-hash' });
  assert.equal(r.ok, true);
}

function send(path, line) {
  return new Promise((done, fail) => {
    let out = '';
    const s = connect(path, () => s.write(line));
    s.setEncoding('utf8');
    s.on('data', (c) => { out += c; });
    s.on('end', () => done(out));
    s.on('error', fail);
  });
}

function capture() {
  const io = { out: '', err: '', stdout: (s) => { io.out += s; }, stderr: (s) => { io.err += s; } };
  return io;
}

const silent = { warn: () => {} };

test('the socket path sits beside the store and moves to the temporary folder past 100 bytes', () => {
  assert.equal(adminSocketPath('/data/everyreply.json'), '/data/.everyreply.json.admin.sock');
  const long = '/data/' + 'x'.repeat(120) + '/everyreply.json';
  const p = adminSocketPath(long);
  assert.match(p, /everyreply-[0-9a-f]{16}\.admin\.sock$/);
  assert.equal(p, adminSocketPath(long));
  assert.notEqual(p, adminSocketPath(long + 'x'));
});

test('the socket resets on "reset", answers error otherwise, and is mode 0600', async () => {
  await withStore(async ({ config, store }) => {
    await addAdmin(store);
    const sock = await listenAdminSocket({ store, config, publicOrigin: () => 'https://er.example.com' }, { log: silent });
    assert.ok(sock, 'the socket was not created');
    try {
      assert.equal((await stat(sock.path)).mode & 0o777, 0o600);
      assert.equal(await send(sock.path, 'hello\n'), 'error\n');
      assert.equal(await store.countAdmins(), 1);
      const reply = await send(sock.path, 'reset\n');
      assert.match(reply, /^ok\n/);
      assert.match(reply, /https:\/\/er\.example\.com\/setup\?token=[A-Za-z0-9_-]{43}/);
      assert.equal(await store.countAdmins(), 0);
      const rec = JSON.parse(await store.getSecret('setup_token'));
      assert.equal(rec.prev, undefined, 'a reset never carries a predecessor link');
    } finally { await sock.close(); }
  });
});

test('reset-admin asks a running server through its socket', async () => {
  await withStore(async ({ env, config, store }) => {
    await addAdmin(store);
    const sock = await listenAdminSocket({ store, config, publicOrigin: () => null }, { log: silent });
    try {
      const io = capture();
      assert.equal(await runResetAdmin(env, io), 0, io.err);
      assert.match(io.out, /http:\/\/localhost:8080\/setup\?token=/);
      assert.equal(await store.countAdmins(), 0);
    } finally { await sock.close(); }
  });
});

test('reset-admin with no running server performs the reset on the store itself', async () => {
  await withStore(async ({ env, path, store }) => {
    await addAdmin(store);
    await store.close();
    const io = capture();
    assert.equal(await runResetAdmin(env, io), 0, io.err);
    assert.match(io.out, /\/setup\?token=[A-Za-z0-9_-]{43}/);
    const again = new JsonStore({ path });
    await again.init();
    assert.equal(await again.countAdmins(), 0);
    await again.close();
  });
});

test('reset-admin refuses a socket path that is not a socket', async () => {
  await withStore(async ({ env, path, store }) => {
    await addAdmin(store);
    await writeFile(adminSocketPath(path), 'planted');
    const io = capture();
    assert.equal(await runResetAdmin(env, io), 1);
    assert.match(io.err, /^EACCES: /);
    assert.equal(await store.countAdmins(), 1);
  });
});

test('a socket is vouched for only when its owner is the store owner and that owner is readable', () => {
  const sock = { isSocket: () => true, uid: 1000 };
  const io = (storeUid, fail) => ({
    lstatSync: () => sock,
    realpathSync: (p) => p,
    statSync: () => { if (fail) throw Object.assign(new Error('denied'), { code: fail }); return { uid: storeUid, gid: storeUid }; },
  });
  assert.equal(vouchForSocket('/d/.s.admin.sock', '/d/s.json', io(1000)), 'trusted');
  assert.equal(vouchForSocket('/d/.s.admin.sock', '/d/s.json', io(0)), 'refused');
  assert.equal(vouchForSocket('/d/.s.admin.sock', '/d/s.json', io(1000, 'EACCES')), 'refused');
  const notSock = { ...io(1000), lstatSync: () => ({ isSocket: () => false, uid: 1000 }) };
  assert.equal(vouchForSocket('/d/.s.admin.sock', '/d/s.json', notSock), 'refused');
  const absent = { ...io(1000), lstatSync: () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); } };
  assert.equal(vouchForSocket('/d/.s.admin.sock', '/d/s.json', absent), 'absent');
});

test('the private mask for the socket is never in force while other work runs', { timeout: 20000 }, async () => {
  await withStore(async ({ config, store }) => {
    const before = process.umask();
    const pending = listenAdminSocket({ store, config, publicOrigin: () => null }, { log: silent });
    // Work that runs while the socket is being made sees the usual process mask.
    const during = process.umask();
    const sock = await pending;
    try {
      assert.equal(during, before);
      assert.equal(process.umask(), before);
      assert.equal((await stat(sock.path)).mode & 0o077, 0, 'the socket is private');
    } finally { await sock.close(); }
  });
});
