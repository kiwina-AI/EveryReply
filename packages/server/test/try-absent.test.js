// The server without the Try package: it starts,
// every /api/try path answers as any unknown path does, no Try bucket exists,
// a demonstration row copied into the store is unreachable on every public
// route, and the demonstrations' ceiling is zero, never absent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { registerHooks } from 'node:module';
import { startServer } from '../src/server.js';
import { BUCKETS } from '../src/http/ratelimit.js';
import { mintSetupToken } from '../src/auth/setup-token.js';
import { retentionSweep } from '../src/jobs/retention-sweep.js';

const PW = 'Correct-Horse-9';

// The package is present in this tree; resolution is made to fail the way it
// fails where the package is not installed. `missing` names what is not found.
let missing = '@everyreply/try';
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== '@everyreply/try') return next(specifier, context);
    throw Object.assign(new Error(`Cannot find package '${missing}' imported from ${context.parentURL}`), { code: 'ERR_MODULE_NOT_FOUND' });
  },
});
let passStatus = null;
let ceiling = null;

test('without the Try package the server starts and demonstrations are unknown everywhere', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-try-absent-'));
  const demos = {};
  const env = { NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent', JSON_STORE_PATH: join(dir, 'store.json'), UPLOAD_DIR: join(dir, 'uploads'),
    PUBLIC_URL: 'https://er.example.com', DEMO_SPEND_LIMIT: '5' };
  const sink = new Writable({ write(_c, _e, cb) { cb(); } });
  const srv = await startServer(env, {
    stderr: () => {}, logStream: sink, logger: { warn() {}, info() {}, error() {} },
    beforeContext: async (store) => {
      const later = new Date(Date.now() + 3_600_000).toISOString();
      demos.live = (await store.createTenant({ name: 'shop.example.com', site_url: 'https://shop.example.com/', robots_mode: 'obey', expires_at: later })).row;
      await store.addUsage(`try:asked:${demos.live.id}`, 'life', {});
      await store.addTryLog({ kind: 'question', tenant_id: demos.live.id, host: 'shop.example.com', question: 'When do you open?', answer: 'At nine.', code: null, cost: 0 });
    },
  });
  const base = `http://127.0.0.1:${srv.port}`;
  const call = async (path, init = {}) => {
    const r = await fetch(base + path, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) } });
    return { status: r.status, text: await r.text() };
  };
  try {
    assert.equal(srv.ctx.tryFeature, undefined);
    assert.deepEqual(BUCKETS.filter((b) => b.name.startsWith('try')), []);
    const setup = await fetch(base + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: await mintSetupToken(srv.ctx.store, 60_000), email: 'admin@example.com', password: PW }) });
    const cookie = String(setup.headers.get('set-cookie')).split(';')[0];
    const key = JSON.parse(await (await fetch(base + '/api/keys', { method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'full', scope: 'full' }) })).text()).key;
    const unknown = (method, path, h) => call(path.replace('/api/try', '/api/no-such-feature'), { method, body: method === 'GET' ? undefined : '{}', headers: h });
    for (const [method, path] of [['POST', '/api/try'], ['POST', '/api/try/view'], ['GET', '/api/try/stats'], ['PUT', '/api/try/limits'],
      ['POST', '/api/try/stats/reset'], ['POST', `/api/try/${demos.live.id}/remove`]]) {
      for (const h of [{}, { authorization: `Bearer ${key}` }]) {
        const got = await call(path, { method, body: method === 'GET' ? undefined : '{}', headers: h });
        const want = await unknown(method, path, h);
        assert.equal(got.status, want.status, `${method} ${path}`);
        assert.equal(got.text.replace('/api/try', '/api/no-such-feature'), want.text, `${method} ${path}`);
      }
    }
    const ask = await call(`/api/tenants/${demos.live.id}/ask`, { method: 'POST', body: JSON.stringify({ question: 'When are you open?', try_key: 'x' }) });
    assert.deepEqual([ask.status, JSON.parse(ask.text)], [404, { error: 'Unknown tenant' }]);
    assert.equal((await call(`/widget.js?tenant=${demos.live.id}&key=x`)).text, '\n');
    passStatus = (await call(`/api/tenants/${demos.live.id}/pass`, { method: 'POST', body: '{}' })).status;
    const limits = await srv.ctx.services.meter.limitsFor({ tenantId: demos.live.id, demo: true });
    ceiling = limits.find((l) => l.key === 'try:spend');
    assert.ok(ceiling, 'the demonstrations ceiling is present');
    await retentionSweep(srv.ctx, { info() {}, warn() {}, error() {} });
    assert.equal((await srv.ctx.store.listTryLog(new Date(0))).length, 1, 'a Try log row within its 30 days is kept');
    await retentionSweep(srv.ctx, { info() {}, warn() {}, error() {} }, Date.now() + 31 * 86_400_000);
    assert.deepEqual(await srv.ctx.store.listTryLog(new Date(0)), [], 'a Try log row past its 30 days outlives the Try feature');
    const del = await call(`/api/tenants/${demos.live.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${key}` } });
    assert.equal(del.status, 200);
    assert.equal(await srv.ctx.store.getTenant(demos.live.id), null);
    assert.deepEqual(await srv.ctx.store.listUsage(`try:asked:${demos.live.id}`), []);
  } finally {
    await srv.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('without the Try package the pass route treats a demonstration as unknown', () => {
  assert.equal(passStatus, 404);
});

test('without the Try package the demonstrations ceiling is zero even when DEMO_SPEND_LIMIT is set', () => {
  assert.deepEqual({ amount: ceiling.amount, window: ceiling.window, currency: ceiling.currency }, { amount: 0, window: 'day', currency: 'USD' });
});

test('a module the Try package needs but cannot find stops the start', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'er-try-broken-'));
  missing = 'some-dependency-of-try';
  try {
    await assert.rejects(startServer({ NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent', JSON_STORE_PATH: join(dir, 'store.json'), UPLOAD_DIR: join(dir, 'uploads') },
      { stderr: () => {}, logStream: new Writable({ write(_c, _e, cb) { cb(); } }), logger: { warn() {}, info() {}, error() {} } }),
    (err) => err.code === 'ERR_MODULE_NOT_FOUND' && err.message.includes('some-dependency-of-try'));
  } finally {
    missing = '@everyreply/try';
    await rm(dir, { recursive: true, force: true });
  }
});
