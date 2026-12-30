import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from './helpers/app.js';
import { addAdmin } from './helpers/preview-app.js';
import { hashKeySecret } from '../src/auth/hash.js';
import { signToken } from '../src/auth/session.js';

const probe = [{ name: 'probe', mod: { routes: () => [
  { method: 'GET', url: '/api/private', access: 'auth', handler: async () => ({ ok: true }) },
  { method: 'POST', url: '/api/private', access: 'auth', handler: async () => ({ ok: true }) },
  { method: 'POST', url: '/api/tenants/:id/ask', access: 'public', handler: async (req) => ({ body: req.body }) },
  { method: 'GET', url: '/api/admin-only', access: 'auth', adminOnly: { key: 'api.error.auth.read-only-key', code: 'user_only' }, handler: async () => ({ ok: true }) },
  { method: 'GET', url: '/health', access: 'public', handler: async () => ({ ok: true }) },
] } }];

test('anonymous caller on a non-public path is refused 401', async () => {
  const s = await testApp({ routeModules: probe });
  const { app } = s;
  try {
    const r = await app.inject({ url: '/api/private' });
    assert.equal(r.statusCode, 401);
    assert.equal(r.json().code, 'unauthenticated');
    const unknown = await app.inject({ url: '/api/nothing-here' });
    assert.equal(unknown.statusCode, 401);
  } finally { await s.close(); }
});

test('an encoded or dot-segment path is never public', async () => {
  const s = await testApp({ routeModules: probe });
  const { app } = s;
  try {
    for (const url of ['/api/tenants/a%2Fb/ask', '/api/tenants/../ask', '/api/tenants/./ask']) {
      const r = await app.inject({ method: 'POST', url, payload: {} });
      assert.equal(r.statusCode, 401, url);
    }
  } finally { await s.close(); }
});

test('origin lock answers an empty 403 except on /health', async () => {
  const s = await testApp({ routeModules: probe, env: { ORIGIN_SECRET: 'lock-not-a-real-credential' } });
  const { app } = s;
  try {
    const r = await app.inject({ url: '/api/private' });
    assert.equal(r.statusCode, 403);
    assert.equal(r.body, '');
    const h = await app.inject({ url: '/health' });
    assert.equal(h.statusCode, 200);
    const ok = await app.inject({ url: '/api/private', headers: { 'x-origin-auth': 'lock-not-a-real-credential' } });
    assert.equal(ok.statusCode, 401);
  } finally { await s.close(); }
});

test('rate limit is keyed by the IPv6 /64 and answers 429 with Retry-After', async () => {
  const s = await testApp({ routeModules: probe, env: { RATE_LIMIT_ASK: '2' } });
  const { app } = s;
  try {
    const codes = [];
    for (let i = 1; i <= 3; i++) {
      const r = await app.inject({ method: 'POST', url: '/api/tenants/x/ask', payload: {}, remoteAddress: `2001:db8::${i}` });
      codes.push(r.statusCode);
      if (r.statusCode === 429) {
        assert.ok(Number(r.headers['retry-after']) >= 1);
        assert.equal(r.json().code, 'rate_limited');
      }
    }
    assert.deepEqual(codes, [200, 200, 429]);
  } finally { await s.close(); }
});

test('every refusal written before a route runs carries the origin a widget on another site needs to read it', async () => {
  const s = await testApp({ routeModules: probe, env: { RATE_LIMIT_ASK: '1' } });
  try {
    const origin = 'https://shop.example.com';
    let refused = null;
    for (let i = 0; i < 3 && !refused; i++) {
      const r = await s.app.inject({ method: 'POST', url: '/api/tenants/x/ask', payload: {}, headers: { origin } });
      if (r.statusCode === 429) refused = r;
    }
    assert.ok(refused, 'no rate-limited answer');
    assert.equal(refused.headers['access-control-allow-origin'], origin);
    assert.equal(refused.headers['access-control-allow-credentials'], undefined);
  } finally { await s.close(); }
});

test('a CORS preflight spends nothing from a rate-limit bucket; a bucket without a configured number refuses to start', async () => {
  const s = await testApp({ routeModules: probe, env: { RATE_LIMIT_ASK: '1' } });
  try {
    for (let i = 0; i < 3; i++) {
      const pre = await s.app.inject({ method: 'OPTIONS', url: '/api/tenants/x/ask', headers: { origin: 'https://shop.example.com', 'access-control-request-method': 'POST' } });
      assert.notEqual(pre.statusCode, 429);
    }
    assert.equal((await s.app.inject({ method: 'POST', url: '/api/tenants/x/ask', payload: {} })).statusCode, 200, 'the preflights spent nothing');
  } finally { await s.close(); }
  const { rateLimitHook } = await import('../src/http/ratelimit.js');
  assert.throws(() => rateLimitHook({ hit: () => 0 }, [{ name: 'x', setting: 'RATE_LIMIT_NOPE', match: () => true }], {}, console), /RATE_LIMIT_NOPE/);
});

test('JSON bodies drop __proto__ and constructor at every depth; empty body is {}', async () => {
  const s = await testApp({ routeModules: probe });
  const { app } = s;
  try {
    const r = await app.inject({ method: 'POST', url: '/api/tenants/x/ask', headers: { 'content-type': 'application/json' },
      payload: '{"a":1,"__proto__":{"x":1},"n":{"constructor":{"y":2},"b":2}}' });
    assert.deepEqual(r.json().body, { a: 1, n: { b: 2 } });
    const e = await app.inject({ method: 'POST', url: '/api/tenants/x/ask', headers: { 'content-type': 'application/json' }, payload: '' });
    assert.deepEqual(e.json().body, {});
    const bad = await app.inject({ method: 'POST', url: '/api/tenants/x/ask', headers: { 'content-type': 'application/json' }, payload: '{' });
    assert.equal(bad.statusCode, 400);
  } finally { await s.close(); }
});

test('a read-only key is refused on every write, public or not; a full key is refused on admin-only routes', async () => {
  const secret = 'A'.repeat(43);
  const s = await testApp({ routeModules: probe, before: async (store) => {
    await store.createApiKey({ prefix: '0123456789ab', name: 'r', scope: 'read', key_hash: await hashKeySecret(secret) });
    await store.createApiKey({ prefix: 'ba9876543210', name: 'f', scope: 'full', key_hash: await hashKeySecret(secret) });
  } });
  const { app } = s;
  try {
    const read = { authorization: `Bearer er_0123456789ab_${secret}` };
    const full = { authorization: `Bearer er_ba9876543210_${secret}` };
    assert.equal((await app.inject({ url: '/api/private', headers: read })).statusCode, 200);
    assert.equal((await app.inject({ method: 'POST', url: '/api/private', headers: read, payload: {} })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/api/tenants/x/ask', headers: read, payload: {} })).statusCode, 403);
    assert.equal((await app.inject({ url: '/api/admin-only', headers: full })).statusCode, 403);
    const wrong = { authorization: `Bearer er_ba9876543210_${'B'.repeat(43)}` };
    assert.equal((await app.inject({ url: '/api/private', headers: wrong })).statusCode, 401);
  } finally { await s.close(); }
});

test('a session counts as activity only with X-ER-Idle and is refused past period plus grace', async () => {
  let now = 1_700_000_000_000;
  let uid = '';
  const s = await testApp({ routeModules: probe, now: () => now, before: async (store) => { uid = (await addAdmin(store)).id; } });
  const { app, ctx } = s;
  try {
    const t0 = Math.floor(now / 1000);
    const cookie = `er_session=${signToken(ctx.keys.session, { uid, epoch: 1, act: t0, exp: t0 + 1209600 })}`;
    now += 120000;
    const quiet = await app.inject({ url: '/api/private', headers: { cookie } });
    assert.equal(quiet.statusCode, 200);
    assert.equal(quiet.headers['set-cookie'], undefined);
    const active = await app.inject({ url: '/api/private', headers: { cookie, 'x-er-idle': '0' } });
    assert.match(String(active.headers['set-cookie']), /^er_session=/);
    now += 600000 + 60000 - 120000 + 1000;
    const idle = await app.inject({ url: '/api/private', headers: { cookie, 'x-er-idle': '0' } });
    assert.equal(idle.statusCode, 401);
    const epoch = await app.inject({ url: '/api/private', headers: { cookie: cookie.replace(/=.*/, '=' + signToken(ctx.keys.session, { uid, epoch: 2, act: Math.floor(now / 1000), exp: t0 + 1209600 })) } });
    assert.equal(epoch.statusCode, 401);
  } finally { await s.close(); }
});

test('a cross-origin response reflects the origin and never allows credentials, whatever a route sets', async () => {
  const leaky = [{ name: 'leaky', mod: { routes: () => [
    { method: 'GET', url: '/api/leaky', access: 'public', handler: async (_req, reply) => { reply.header('Access-Control-Allow-Credentials', 'true'); return { ok: true }; } },
  ] } }, ...probe];
  const s = await testApp({ routeModules: leaky });
  const { app } = s;
  try {
    for (const [method, url] of [['GET', '/api/leaky'], ['POST', '/api/tenants/x/ask'], ['GET', '/api/private'], ['OPTIONS', '/api/tenants/x/ask']]) {
      const r = await app.inject({ method, url, payload: method === 'POST' ? {} : undefined,
        headers: { origin: 'https://www.bakery.example', 'access-control-request-method': 'POST' } });
      assert.equal(r.headers['access-control-allow-origin'], 'https://www.bakery.example', url);
      assert.equal(r.headers['access-control-allow-credentials'], undefined, `${method} ${url}`);
    }
  } finally { await s.close(); }
});
