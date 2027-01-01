// The Preview warm-up: started cheaply, never twice at once, locked out 20 s only
// after a render starts, quiet for 5 minutes after a page that needs no browser
// or a failed fetch..
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWarmUp, LOCKOUT_MS, MEMORY_MS } from '../src/preview/warm.js';
import { createRenders } from '../src/preview/renders.js';
import { previewApp } from './helpers/preview-app.js';

const THIN = '<html><body><x-a></x-a><x-b></x-b><x-c></x-c></body></html>';
const RICH = '<html><body>' + '<p>Handmade ceramics, glazed and fired in the studio.</p>'.repeat(10) + '</body></html>';

function setup(o = {}) {
  let clock = 0;
  const now = () => clock;
  const reads = [];
  const renderer = { configured: o.configured ?? true, calls: 0, async render() { this.calls++; if (o.renderFails) throw new Error('down'); return RICH; } };
  const renders = createRenders({ renderer, now });
  const sites = o.sites ?? [{ id: 's1', site_url: 'https://shop.example.com/' }, { id: 's2', site_url: 'https://other.example.com/' }];
  const store = { async listTenants() { return sites; }, async getTenant(id) { return sites.find((x) => x.id === id) ?? null; } };
  let page = 'page' in o ? o.page : THIN;
  const readHome = async (site) => {
    reads.push(site.site_url);
    if (page === null) throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' });
    return { url: site.site_url, text: page };
  };
  const warm = createWarmUp({ store, renders, readHome, now });
  return { warm, renderer, reads, renders, advance: (ms) => { clock += ms; }, setPage: (p) => { page = p; } };
}

const settle = async (w) => { await w.warm.settled(); await new Promise((r) => setImmediate(r)); };

test('nothing happens without a renderer, and nothing is fetched without a stored website', async () => {
  const off = setup({ configured: false });
  off.warm();
  await settle(off);
  assert.deepEqual(off.reads, []);
  const none = setup({ sites: [] });
  none.warm();
  await settle(none);
  assert.deepEqual(none.reads, []);
});

test('only the first site is read, and a page that needs a browser starts one render', async () => {
  const w = setup();
  w.warm();
  w.warm();
  await settle(w);
  assert.deepEqual(w.reads, ['https://shop.example.com/'], 'one warm-up at a time, first site only');
  assert.equal(w.renderer.calls, 1);
  assert.ok(w.renders.freshEntry('https://shop.example.com/'));
});

test('the 20 s lock-out is armed only when a render starts', async () => {
  const w = setup({ page: RICH });
  w.warm();
  await settle(w);
  assert.equal(w.renderer.calls, 0, 'a page that needs no browser starts nothing');
  w.setPage(THIN);
  w.advance(MEMORY_MS);
  w.warm();
  await settle(w);
  assert.equal(w.renderer.calls, 1, 'not locked out by the attempt that found nothing to do');
  w.advance(LOCKOUT_MS - 1);
  w.warm();
  await settle(w);
  assert.equal(w.reads.length, 2, 'locked out: not even a read');
});

test('a page that needs no browser, or a failed fetch, is not read again for 5 minutes', async () => {
  for (const page of [RICH, null]) {
    const w = setup({ page });
    w.warm();
    await settle(w);
    w.advance(MEMORY_MS - 1);
    w.warm();
    await settle(w);
    assert.equal(w.reads.length, 1, page === null ? 'failed fetch' : 'no browser needed');
    w.advance(1);
    w.warm();
    await settle(w);
    assert.equal(w.reads.length, 2);
  }
});

test('a failed render counts as fresh for its own 60 seconds', async () => {
  const w = setup({ renderFails: true });
  w.warm();
  await settle(w);
  assert.equal(w.renderer.calls, 1);
  w.advance(LOCKOUT_MS);
  w.warm();
  await settle(w);
  assert.equal(w.reads.length, 1, 'the recent failure is fresh: nothing is fetched');
  assert.equal(w.renderer.calls, 1);
});

test('GET /api/me prepares the preview for a signed-in person and for nobody else', async () => {
  const s = await previewApp();
  let calls = 0;
  s.ctx.previewWarm = () => { calls++; };
  try {
    await s.app.inject({ url: '/api/me' });
    assert.equal(calls, 0, 'anonymous');
    await s.app.inject({ url: '/api/me', headers: { cookie: s.cookie() } });
    assert.equal(calls, 1, 'signed in');
  } finally { await s.close(); }
});

test('the warm-up remembers only the first site\'s current address, however often the address changes', async () => {
  const sites = [{ id: 's1', site_url: 'https://www.bakery.example/' }];
  const w = setup({ sites, page: RICH });
  for (let i = 0; i < 50; i++) {
    sites[0].site_url = `https://www.bakery.example/v${i}/`;
    w.warm();
    await settle(w);
    w.advance(LOCKOUT_MS + 1);
  }
  assert.equal(w.warm.remembered(), 1);
});
