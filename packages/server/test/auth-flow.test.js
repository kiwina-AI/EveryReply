import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/server.js';

const PW = 'Correct-Horse-9';
const quiet = { warn() {}, info() {}, error() {} };

async function boot() {
  const dir = await mkdtemp(join(tmpdir(), 'er-auth-'));
  let printed = '';
  const s = await startServer({ NODE_TEST_CONTEXT: '1', PORT: '0', JSON_STORE_PATH: join(dir, 'store.json'), LOG_LEVEL: 'silent' },
    { logger: quiet, stderr: (x) => { printed += x; } });
  const token = /\/setup\?token=([A-Za-z0-9_-]{43})/.exec(printed)?.[1];
  return { s, dir, token, printed, inject: (o) => s.app.inject(o) };
}

const cookieOf = (r) => String(r.headers['set-cookie'] ?? '').split(';')[0];

test('setup link is printed, claims once, and signs the administrator in', async () => {
  const b = await boot();
  try {
    assert.ok(b.token, 'setup block printed');
    assert.match(b.printed, /SET UP YOUR ADMIN ACCOUNT/);
    assert.match(b.printed, /http:\/\/localhost:0\/setup\?token=/);
    const weak = await b.inject({ method: 'POST', url: '/api/setup', payload: { token: b.token, email: 'admin@localhost', password: 'short' } });
    assert.equal(weak.statusCode, 400);
    assert.equal(weak.json().error, 'The password must have 12 characters or more, a capital letter and a symbol.');
    const badMail = await b.inject({ method: 'POST', url: '/api/setup', payload: { token: b.token, email: 'no at', password: PW } });
    assert.equal(badMail.json().code, 'bad_email');
    const [one, two] = await Promise.all([1, 2].map(() => b.inject({ method: 'POST', url: '/api/setup', payload: { token: b.token, email: 'Admin@Localhost', password: PW } })));
    const codes = [one.statusCode, two.statusCode].sort();
    assert.deepEqual(codes, [200, 410], 'one link never creates two administrators');
    const ok = one.statusCode === 200 ? one : two;
    assert.equal(ok.json().email, 'admin@localhost');
    const cookie = cookieOf(ok);
    const me = await b.inject({ url: '/api/me', headers: { cookie } });
    assert.deepEqual(me.json(), { signed_in: true, kind: 'user', email: 'admin@localhost' });
    assert.equal(me.headers['cache-control'], 'no-store');
    const again = await b.inject({ method: 'POST', url: '/api/setup', payload: { token: b.token, email: 'x@y', password: PW } });
    assert.equal(again.statusCode, 410);
  } finally { await b.s.close(); await rm(b.dir, { recursive: true, force: true }); }
});

test('login, password change revoking other sessions, logout revoking the session, keys', async () => {
  const b = await boot();
  try {
    await b.inject({ method: 'POST', url: '/api/setup', payload: { token: b.token, email: 'admin@example.com', password: PW } });
    const wrong = await b.inject({ method: 'POST', url: '/api/login', payload: { email: 'admin@example.com', password: 'nope' } });
    assert.equal(wrong.statusCode, 401);
    const unknown = await b.inject({ method: 'POST', url: '/api/login', payload: { email: 'other@example.com', password: PW } });
    assert.deepEqual(unknown.json(), wrong.json());
    const a = cookieOf(await b.inject({ method: 'POST', url: '/api/login', payload: { email: ' ADMIN@example.com ', password: PW } }));
    const other = cookieOf(await b.inject({ method: 'POST', url: '/api/login', payload: { email: 'admin@example.com', password: PW } }));
    const changed = await b.inject({ method: 'POST', url: '/api/password', headers: { cookie: a }, payload: { current_password: PW, new_password: PW + 'x' } });
    assert.deepEqual(changed.json(), { ok: true });
    const a2 = cookieOf(changed);
    assert.equal((await b.inject({ url: '/api/keys', headers: { cookie: other } })).statusCode, 401);
    assert.equal((await b.inject({ url: '/api/keys', headers: { cookie: a2 } })).statusCode, 200);
    const made = await b.inject({ method: 'POST', url: '/api/keys', headers: { cookie: a2 }, payload: { name: ' export ', scope: 'read' } });
    const key = made.json().key;
    assert.match(key, /^er_[0-9a-f]{12}_[A-Za-z0-9_-]{43}$/);
    const bearer = { authorization: 'Bearer ' + key };
    assert.deepEqual((await b.inject({ url: '/api/me', headers: bearer })).json(), { signed_in: true, kind: 'key', name: 'export', scope: 'read' });
    assert.equal((await b.inject({ url: '/api/keys', headers: bearer })).json().error, 'Only a signed-in admin can manage keys.');
    const listed = (await b.inject({ url: '/api/keys', headers: { cookie: a2 } })).json().keys;
    assert.equal(listed.length, 1);
    assert.equal(listed[0].key_hash, undefined);
    assert.equal((await b.inject({ method: 'DELETE', url: `/api/keys/${made.json().prefix}`, headers: { cookie: a2 } })).statusCode, 200);
    assert.equal((await b.inject({ url: '/api/me', headers: bearer })).json().signed_in, false);
    const out = await b.inject({ method: 'POST', url: '/api/logout', headers: { cookie: a2 } });
    assert.match(String(out.headers['set-cookie']), /^er_session=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0/);
    assert.equal((await b.inject({ url: '/api/me', headers: { cookie: a2 } })).json().signed_in, false, 'sign-out revokes the copied cookie');
  } finally { await b.s.close(); await rm(b.dir, { recursive: true, force: true }); }
});

test('session timeout: only an administrator, strict minutes, takes effect at once', async () => {
  const b = await boot();
  try {
    const c = cookieOf(await b.inject({ method: 'POST', url: '/api/setup', payload: { token: b.token, email: 'admin@example.com', password: PW } }));
    for (const minutes of ['', ' ', null, true, '0x10', '1e2', 'ten', 1.5, '1.5', 1441, -1]) {
      const r = await b.inject({ method: 'PUT', url: '/api/session-timeout', headers: { cookie: c }, payload: { minutes } });
      assert.equal(r.statusCode, 400, JSON.stringify(minutes));
    }
    const r = await b.inject({ method: 'PUT', url: '/api/session-timeout', headers: { cookie: c }, payload: { minutes: ' 15 ' } });
    assert.deepEqual(r.json(), { idle_timeout_ms: 900000, idle_warn_ms: 60000, minutes: 15 });
    assert.equal((await b.inject({ url: '/api/session-timeout', headers: { cookie: c } })).json().minutes, 15);
  } finally { await b.s.close(); await rm(b.dir, { recursive: true, force: true }); }
});
