// Every installation-wide route, enumerated from its route module, refuses each
// lesser credential. Installation settings change only for
// a signed-in person; reads take a session or a key of either scope.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t } from '../../core/src/strings.js';
import { systemApp, as, SYSTEM_MODULES } from './helpers/system-app.js';

const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const SITE = '3f2a9c1e-0000-4000-8000-000000000001';

/** Every route of the suite's modules, read from the modules themselves. */
function enumerate(ctx) {
  return Object.entries(SYSTEM_MODULES).flatMap(([mod, m]) => m.routes(ctx).map((r) => ({ mod, ...r })));
}
const urlOf = (r) => r.url.replace(':id', SITE).replace(':key', 'global');

test('the suite finds its routes in the route modules', async () => {
  const a = await systemApp({ signIn: false });
  try {
    const routes = enumerate(a.ctx);
    assert.ok(routes.length >= 16, `${routes.length} routes found`);
    for (const r of routes) assert.ok(r.access === 'auth' || r.url === '/api/tenants/:id/pass', `${r.method} ${r.url} is public`);
  } finally { await a.close(); }
});

test('an anonymous caller, a read key and a full key are each refused where they must be', async () => {
  const a = await systemApp();
  try {
    for (const r of enumerate(a.ctx)) {
      const name = `${r.method} ${r.url}`;
      const call = (who) => a.inject({ method: r.method, url: urlOf(r), headers: as(a, who), payload: WRITE.has(r.method) ? {} : undefined });
      if (r.access === 'public') {
        const ro = await call('read');
        assert.equal(ro.statusCode, 403, `${name} with a read key`);
        assert.equal(ro.json().code, 'read_only_key');
        continue;
      }
      const anon = await call('none');
      assert.equal(anon.statusCode, 401, name);
      assert.deepEqual(anon.json(), { error: 'Sign in required', code: 'unauthenticated' });
      const read = await call('read');
      if (WRITE.has(r.method)) {
        assert.equal(read.statusCode, 403, `${name} with a read key`);
        assert.equal(read.json().code, 'read_only_key');
        const full = await call('full');
        assert.equal(full.statusCode, r.adminOnly ? 403 : 409, `${name} with a full key`);
        if (r.adminOnly) assert.deepEqual(full.json(), { error: t(r.adminOnly.key) }, name);
      } else {
        assert.equal(read.statusCode, 200, `${name} with a read key`);
        assert.equal((await call('full')).statusCode, 200, `${name} with a full key`);
        assert.equal((await call('session')).statusCode, 200, `${name} with a session`);
      }
    }
  } finally { await a.close(); }
});

test('the restart checks supervision first, then refuses every key', async () => {
  const exits = [];
  const a = await systemApp({ env: { PROCESS_SUPERVISED: '1' }, exit: (c) => exits.push(c) });
  try {
    const full = await a.inject({ method: 'POST', url: '/api/system/restart', headers: as(a, 'full') });
    assert.equal(full.statusCode, 403);
    assert.deepEqual(full.json(), { error: t('api.error.system.restart-user-only'), code: 'user_only' });
    assert.equal(a.ctx.services.restart.started, false);
  } finally { await a.close(); }
  const b = await systemApp();
  try {
    const r = await b.inject({ method: 'POST', url: '/api/system/restart', headers: as(b, 'full') });
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().code, 'not_supervised');
  } finally { await b.close(); }
});

test('signed-in answers are never cached', async () => {
  const a = await systemApp();
  try {
    for (const r of enumerate(a.ctx).filter((x) => x.method === 'GET')) {
      const res = await a.inject({ url: urlOf(r), headers: as(a, 'read') });
      assert.equal(res.headers['cache-control'], 'no-store', r.url);
      assert.equal(res.headers['x-content-type-options'], 'nosniff', r.url);
    }
  } finally { await a.close(); }
});
