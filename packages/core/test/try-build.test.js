import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { buildDemonstration, buildFailure, inlinePages, readInline } from '../src/try/build.js';
import { effectiveLimits } from '../src/try/limits.js';
import { verifyDemoKey } from '../src/try/keys.js';
import { ReadError, READ_CODES } from '../src/read-error.js';
import { parseRobots, rulesFor } from '../src/robots.js';
import { t } from '../src/strings.js';
import { tryStore, tryConfig } from './helpers/try-store.js';

const ORIGIN = 'https://shop.example.com/';
const page = (title) => `<!doctype html><html><head><title>${title}</title></head><body><main><p>${title} sells sourdough bread baked every morning in the old town.</p></main></body></html>`;

/** A reader over a fixed website: robots.txt text, a sitemap of `n` pages. */
function siteReader({ robots = 'User-agent: *\nAllow: /\n', n = 3, fail = null } = {}) {
  const urls = Array.from({ length: n }, (_, i) => (i === 0 ? ORIGIN : `${ORIGIN}${'d/'.repeat(i % 4)}p${i}`));
  const reads = [];
  return {
    reads,
    robotsFor: async () => ({ kind: 'rules', text: robots, truncated: false, ...rulesFor(parseRobots(robots)) }),
    fetchPublic: async (url) => {
      reads.push(url);
      if (fail) throw fail;
      if (url.endsWith('/sitemap.xml')) return { url, status: 200, text: `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>` };
      if (url.endsWith('/sitemap_index.xml')) throw new ReadError(READ_CODES.HTTP_STATUS, { status: 404 });
      return { url, status: 200, text: page(url) };
    },
  };
}

async function build(fx, reader, env = {}, o = {}) {
  const config = tryConfig(env);
  return buildDemonstration({ origin: ORIGIN, display: 'shop.example.com' }, { store: fx.store, limits: effectiveLimits(config, {}),
    secret: 's3cret', now: fx.clock.now, reader, nameExists: o.nameExists,
    deleteSite: async (id) => { await fx.store.deleteTenant(id); } });
}

test('a build creates a temporary site with the whole catalogue and answers its key', async () => {
  const fx = await tryStore();
  try {
    const r = await build(fx, siteReader({ n: 3 }));
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body), ['id', 'key', 'host', 'expires_at', 'pages']);
    assert.equal(r.body.pages, 3);
    assert.equal(r.body.expires_at, '2026-12-02T09:00:00.000Z');
    assert.equal(await verifyDemoKey('s3cret', r.body.id, r.body.key), true);
    const site = await fx.store.getTenant(r.body.id);
    assert.equal(site.robots_mode, 'obey');
    assert.ok(site.site_index.every((e) => e.title !== ''));
    assert.deepEqual(await fx.store.listTenants(), []);
  } finally { await fx.close(); }
});

test('the catalogue lists every page up to DEMO_MAX_PAGES, not the first few in sitemap order', async () => {
  const fx = await tryStore();
  try {
    const reader = siteReader({ n: 45 });
    const r = await build(fx, reader, { DEMO_MAX_PAGES: '40', ENRICH_INLINE_MAX: '5' });
    assert.equal(r.body.pages, 40);
    const pagesRead = reader.reads.filter((u) => !u.includes('sitemap'));
    assert.equal(pagesRead.length, 5);
    assert.ok(pagesRead.includes(ORIGIN), 'the home page is among the shallowest');
  } finally { await fx.close(); }
});

test('a Crawl-delay above the ceiling refuses before any page is read, naming its cause by code', async () => {
  const fx = await tryStore();
  try {
    const reader = siteReader({ robots: 'User-agent: *\nCrawl-delay: 3\n' });
    const r = await build(fx, reader, { DEMO_MAX_CRAWL_DELAY_S: '2' });
    assert.deepEqual([r.status, r.body.code], [422, 'robots_crawl_delay']);
    assert.equal(r.body.error, t('api.error.try.robots-crawl-delay'));
    assert.deepEqual(reader.reads, []);
    const allowed = await build(fx, siteReader({ robots: 'User-agent: *\nCrawl-delay: 3\n' }), { DEMO_MAX_CRAWL_DELAY_S: '3', DEMO_READ_BUDGET_MS: '1' });
    assert.equal(allowed.status, 200);
  } finally { await fx.close(); }
});

test('with a Crawl-delay only the pages that fit the read budget are queued', async () => {
  let clock = 0;
  const reads = [];
  const entries = Array.from({ length: 30 }, (_, i) => ({ url: `${ORIGIN}p${i}`, slug: `p${i}`, title: '' }));
  const out = await readInline(entries, { readPage: async (u) => { reads.push(u); return { model: { title: u, text: 'bread and cakes' } }; },
    inlineMax: 60, delayS: 2, budgetMs: 10_000, started: 0, now: () => clock });
  assert.equal(reads.length, 5);
  assert.equal(out.length, 30);
  clock = 0;
  const slow = await readInline(entries.slice(0, 3), { readPage: () => new Promise(() => {}), inlineMax: 60, delayS: 0, budgetMs: 20, started: 0, now: () => clock });
  assert.deepEqual(slow.map((e) => e.title), ['', '', '']);
});

test('when the read budget ends, reads in flight are aborted, none starts and none lands', async () => {
  const entries = Array.from({ length: 20 }, (_, i) => ({ url: `${ORIGIN}p${i}`, slug: `p${i}`, title: '' }));
  const started = [];
  const signals = [];
  /** @type {(() => void)[]} */
  const finish = [];
  const out = await readInline(entries, {
    readPage: (u, signal) => {
      started.push(u);
      signals.push(signal);
      return new Promise((resolve) => { finish.push(() => resolve({ model: { title: `late ${u}`, text: 'bread and cakes' } })); });
    },
    inlineMax: 60, delayS: 0, budgetMs: 20, started: Date.now(), now: () => Date.now(),
  });
  const inFlight = started.length;
  assert.ok(signals.length > 0 && signals.every((s) => s?.aborted === true), 'every read in flight is told to stop');
  for (const f of finish) f();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(started.length, inFlight, 'no read starts after the budget');
  assert.ok(out.every((e) => e.title === ''), 'no late page changes the result');
});

test('property: the inline pages are the shallowest, home first, catalogue order breaking ties', () => {
  fc.assert(fc.property(fc.array(fc.array(fc.stringMatching(/^[a-z]{1,3}$/), { maxLength: 4 }), { minLength: 1, maxLength: 30 }), fc.nat(10), (paths, max) => {
    const entries = paths.map((p, i) => ({ url: `${ORIGIN}${p.join('/')}?i=${i}`, i }));
    const got = inlinePages(entries, max);
    const depth = (e) => new URL(e.url).pathname.split('/').filter(Boolean).length;
    if (entries.length <= max) return got.length === entries.length;
    for (let k = 1; k < got.length; k++) {
      if (depth(got[k - 1]) > depth(got[k]) || (depth(got[k - 1]) === depth(got[k]) && got[k - 1].i > got[k].i)) return false;
    }
    const worst = Math.max(...got.map(depth), -1);
    return got.length === max && entries.filter((e) => !got.includes(e)).every((e) => depth(e) >= worst);
  }));
});

test('a failed read is one code for the administrator and one sentence for the visitor', () => {
  const f = (err, missing = null) => buildFailure(err, 'shop.example.com', missing);
  const http = (status) => new ReadError(READ_CODES.HTTP_STATUS, { status });
  assert.deepEqual(f(new ReadError(READ_CODES.PRIVATE_ADDRESS)), { code: 'private_address', error: 'The address shop.example.com does not belong to a public website.' });
  assert.equal(f(new ReadError(READ_CODES.ROBOTS_DISALLOWED)).code, 'robots_disallowed');
  for (const s of [401, 403, 405, 406, 451]) assert.deepEqual(f(http(s)), { code: `http_${s}`, error: 'The website shop.example.com does not permit automated access.' });
  for (const s of [429, 500, 503]) assert.equal(f(http(s)).error, 'The website shop.example.com is currently unavailable. Please try again later.');
  assert.equal(f(http(404)).error, 'The website shop.example.com could not be read.');
  for (const c of ['ENOTFOUND', 'EAI_AGAIN']) assert.deepEqual(f(Object.assign(new Error('x'), { code: c })), { code: `net_${c}`, error: 'The website shop.example.com could not be found. Please verify the address.' });
  assert.equal(f(Object.assign(new Error('x'), { code: 'ECONNRESET' })).code, 'net_ECONNRESET');
  assert.equal(f(new TypeError('Network connection lost')).code, 'site_unreachable');
  assert.equal(f(new TypeError('Network connection lost'), true).code, 'net_ENOTFOUND');
});

test('an unexplained failure asks whether the name exists; only a definite answer turns it into not found', async () => {
  const fx = await tryStore();
  try {
    const asked = [];
    const r = await build(fx, siteReader({ fail: new TypeError('fetch failed') }), {}, { nameExists: async (h) => { asked.push(h); return false; } });
    assert.deepEqual([r.status, r.body.code], [422, 'net_ENOTFOUND']);
    assert.deepEqual(asked, ['shop.example.com']);
    const unknown = await build(fx, siteReader({ fail: new TypeError('fetch failed') }), {}, { nameExists: async () => null });
    assert.equal(unknown.body.code, 'site_unreachable');
  } finally { await fx.close(); }
});

test('a takedown that lands while the pages are read removes the new demonstration and refuses the build', async () => {
  const fx = await tryStore();
  try {
    const reader = siteReader({ n: 3 });
    const read = reader.fetchPublic;
    let blocked = false;
    reader.fetchPublic = async (...a) => { if (!blocked) { blocked = true; await fx.store.blockDomain('shop.example.com', 'takedown'); } return read(...a); };
    const r = await build(fx, reader);
    assert.equal(r.body.code, 'domain_blocked');
    assert.deepEqual(await fx.store.temporaryTenantIdsForHost('shop.example.com'), []);
  } finally { await fx.close(); }
});

test('a robots file that cannot be read is reported as a site not read, never as the owner refusing', async () => {
  const fx = await tryStore();
  try {
    for (const state of [{ kind: 'unreachable', code: null, status: 503 }, { kind: 'unreachable', code: 'ETIMEDOUT' }]) {
      const reader = siteReader();
      reader.robotsFor = async () => state;
      const r = await build(fx, reader);
      assert.equal(r.status, 422);
      assert.equal(r.body.code, 'robots_unreachable', JSON.stringify(state));
      assert.equal(r.body.error, t('api.error.try.unreadable', { host: 'shop.example.com' }));
    }
    const reader = siteReader({ robots: 'User-agent: *\nDisallow: /\n' });
    assert.equal((await build(fx, reader)).body.code, 'robots_disallowed', 'a refusal by the owner is still one');
  } finally { await fx.close(); }
});
