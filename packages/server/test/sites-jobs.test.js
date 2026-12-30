// The site background jobs and
// a boot through startServer with the site routes loaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { rm } from 'node:fs/promises';
import { sitesApp, as, addSite, tempDir, fakeTransport, shopWeb } from './helpers/sites-app.js';
import { startServer } from '../src/server.js';
import { healCatalogues, scheduleCatalogueHeal } from '../src/jobs/heal-catalogues.js';
import { retentionSweep, scheduleRetentionSweep } from '../src/jobs/retention-sweep.js';
import { scheduleOverviewSweep } from '../src/jobs/overview-sweep.js';
import { classifySites } from '../src/jobs/classify-sites.js';
import { dayPeriod } from '../../core/src/spend-store.js';

const quiet = () => {
  const lines = [];
  return { lines, info: (o, m) => lines.push(m ?? o), warn: (o, m) => lines.push(m ?? o), error: (o, m) => lines.push(m ?? o) };
};

test('the heal titles bare catalogues, skips ignored pages and survives one site failing', async () => {
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const bare = (await a.store.getTenant(id)).site_index.map((e) => ({ url: e.url, slug: e.slug, title: '' }));
    await a.store.setSiteIndex(id, bare);
    await a.store.updateTenant(id, { excludes: ['/page-3'] });
    a.transport.calls.length = 0;
    const log = quiet();
    const realGet = a.store.getTenant.bind(a.store);
    let first = true;
    a.store.getTenant = async (x) => { if (first) { first = false; throw new Error('store fault'); } return realGet(x); };
    await healCatalogues(a.ctx, log);
    assert.deepEqual(log.lines, ['stale index refresh failed']);
    a.store.getTenant = realGet;
    await healCatalogues(a.ctx, log);
    const site = await a.store.getTenant(id);
    assert.ok(site.site_index.filter((e) => !e.url.endsWith('/page-3')).every((e) => e.title));
    assert.equal(a.transport.calls.some((u) => u.endsWith('/page-3')), false);
    const stop = scheduleCatalogueHeal(a.ctx, log, { delayMs: 1 });
    stop();
  } finally { await a.close(); }
});

test('the retention sweep prunes counters older than two days and keeps the rest', async () => {
  const a = await sitesApp();
  try {
    const now = Date.parse('2026-12-01T12:00:00Z');
    for (const d of ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01']) {
      for (const k of ['visitor:x:1.2.3.4', 'unverified:x:1.2.3.4', 'turnstile:passed', 'global']) await a.store.addUsage(k, d, { cost: 1 });
    }
    const r = await retentionSweep(a.ctx, quiet(), now);
    assert.equal(r.counters, 6);
    const left = (await a.store.listUsage('visitor:x:1.2.3.4')).map((u) => u.period);
    assert.deepEqual(left, ['2026-11-29', '2026-11-30', '2026-12-01']);
    assert.equal((await a.store.listUsage('global')).length, 5, 'spending is never pruned');
    assert.equal(dayPeriod(now - 2 * 86400000), '2026-11-29');
    let ran = 0;
    a.ctx.tryFeature = { housekeeping: async () => { ran += 1; } };
    await retentionSweep(a.ctx, quiet(), now);
    assert.equal(ran, 1);
    const stop = scheduleRetentionSweep(a.ctx, quiet(), { intervalMs: 100000 });
    stop();
    scheduleOverviewSweep(a.ctx, quiet(), { intervalMs: 100000 })();
  } finally { await a.close(); }
});

test('start-up classification records each site host as public or private, and leaves an unresolvable one', async () => {
  const a = await sitesApp({ resolve: async (h) => (h === 'shop.example.com' ? ['10.0.0.5'] : ['93.184.216.34']) });
  try {
    await a.store.createTenant({ name: 'x', site_url: 'https://shop.example.com/' });
    await classifySites(a.ctx, quiet());
    assert.deepEqual(JSON.parse((await a.store.getSettings()).site_address_kinds), { 'shop.example.com': 'private' });
    assert.equal(a.ctx.sites.addressKinds.kindOf('shop.example.com'), 'private');
  } finally { await a.close(); }
  const b = await sitesApp({ resolve: async () => { throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' }); } });
  try {
    await b.store.createTenant({ name: 'x', site_url: 'https://gone.example.com/' });
    await classifySites(b.ctx, quiet());
    assert.equal((await b.store.getSettings()).site_address_kinds, undefined);
  } finally { await b.close(); }
});

test('a site on a private network the operator added is classified private and read', async () => {
  const a = await sitesApp({ resolve: async () => ['192.168.1.20'] });
  try {
    const r = await a.inject({ method: 'POST', url: '/api/tenants', headers: as(a, 'session'), payload: { site_url: 'shop.example.com' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(JSON.parse((await a.store.getSettings()).site_address_kinds)['shop.example.com'], 'private');
  } finally { await a.close(); }
});

test('the server boots with the site routes from the routes folder', async () => {
  const dir = await tempDir();
  const s = await startServer({ NODE_TEST_CONTEXT: '1', PORT: '0', LOG_LEVEL: 'silent', JSON_STORE_PATH: join(dir, 'store.json'), UPLOAD_DIR: join(dir, 'up') }, { stderr: () => {} });
  try {
    s.ctx.fetchTransport = fakeTransport(shopWeb());
    s.ctx.resolve = async () => ['93.184.216.34'];
    const w = await s.app.inject({ method: 'GET', url: '/widget.js?tenant=nothing' });
    assert.equal(w.body, '\n');
    assert.equal((await s.app.inject({ method: 'GET', url: '/api/appearance-options' })).statusCode, 401);
    assert.equal((await s.app.inject({ method: 'POST', url: '/api/tenants', payload: { site_url: 'shop.example.com' } })).statusCode, 401);
  } finally {
    await s.ctx.sites?.learner.idle();
    await s.close();
    await rm(dir, { recursive: true, force: true });
  }
});
