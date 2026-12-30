import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failureSentence } from '../src/read-failure.js';
import { ReadError } from '../src/read-error.js';
import { probeReadability, probeIndexes, learnWarning } from '../src/readability.js';
import { createSpacer } from '../src/crawl-spacer.js';
import { createProviderFetch } from '../src/provider-fetch.js';
import { t, tn } from '../src/strings.js';

const URL0 = 'https://www.example.com/';
const sys = (code) => Object.assign(new Error('x'), { code });

test('failure sentences come from the string table in a fixed order', () => {
  const http = (status, info = {}) => new ReadError('HTTP_STATUS', { status, ...info });
  const host = 'www.example.com';
  assert.equal(failureSentence(http(403, { blocked: true }), URL0), t('api.fetch-failure.bot-protection', { host, status: 403 }));
  assert.equal(failureSentence(new ReadError('EMPTY_BODY', { status: 202 }), URL0), t('api.fetch-failure.empty-body', { host, status: 202 }));
  assert.equal(failureSentence(new ReadError('ROBOTS_DISALLOWED'), URL0), t('api.fetch-failure.robots-disallowed', { host }));
  assert.equal(failureSentence(new ReadError('ROBOTS_UNREACHABLE'), URL0), t('api.fetch-failure.robots-unreachable', { host }));
  assert.equal(failureSentence(new ReadError('CRAWL_DELAY'), URL0), t('api.fetch-failure.robots-crawl-delay', { host }));
  assert.equal(failureSentence(sys('ENOTFOUND'), URL0), t('api.fetch-failure.dns', { host }));
  assert.equal(failureSentence(sys('ECONNREFUSED'), URL0), t('api.fetch-failure.connection-refused', { host }));
  assert.equal(failureSentence(sys('ECONNRESET'), URL0), t('api.fetch-failure.connection-reset', { host }));
  assert.equal(failureSentence(sys('DEPTH_ZERO_SELF_SIGNED_CERT'), URL0), t('api.fetch-failure.certificate', { host, code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }));
  assert.equal(failureSentence(new ReadError('ETIMEDOUT'), URL0), t('api.fetch-failure.timeout', { host }));
  assert.equal(failureSentence(http(429), URL0), t('api.fetch-failure.too-many-requests', { host }));
  for (const s of [401, 403, 405, 406, 451]) assert.equal(failureSentence(http(s), URL0), t('api.fetch-failure.refused', { host, status: s }));
  assert.match(failureSentence(http(502), URL0), /fault on the site's side/);
  assert.match(failureSentence(http(404), URL0), /Check the address is correct/);
  assert.equal(failureSentence(new ReadError('PRIVATE_ADDRESS'), URL0), t('api.fetch-failure.generic', { url: URL0, cause: t('api.fetch-failure.cause.not-public') }));
  assert.equal(failureSentence(new ReadError('REDIRECT_LEFT_WEB'), URL0), `Could not read ${URL0}: a redirect left the web`);
  assert.equal(failureSentence(new ReadError('ETOOMANYREDIRECTS'), URL0), `Could not read ${URL0}: too many redirects`);
});

test('readability: six interior pages sampled evenly and read together; any text means readable', async () => {
  assert.deepEqual(probeIndexes(100), [0, 20, 40, 59, 79, 99]);
  assert.deepEqual(probeIndexes(2), [0, 1]);
  const entries = [{ url: URL0 }, ...Array.from({ length: 30 }, (_, i) => ({ url: `${URL0}p${i}` }))];
  let active = 0;
  let peak = 0;
  const readText = async (url) => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 5)); active--; if (url.endsWith('p29')) return 'text'; throw new ReadError('HTTP_STATUS', { status: 403 }); };
  const ok = await probeReadability(entries, { readText, enrichedAny: false });
  assert.equal(ok.readable, true);
  assert.equal(peak, 6);
  const bad = await probeReadability(entries, { readText: async () => { throw new ReadError('HTTP_STATUS', { status: 403 }); }, enrichedAny: true });
  assert.equal(bad.readable, false);
  const w = learnWarning(bad, 31);
  assert.equal(w.code, 'site_unreachable');
  assert.equal(w.warning, t('api.tenants.readability.interior-refused', { cause: t('api.fetch-failure.refused', { host: 'www.example.com', status: 403 }) }));
});

test('readability without interior pages: enrichment counts, else the first entry is read once', async () => {
  assert.equal((await probeReadability([{ url: URL0 }], { readText: async () => '', enrichedAny: true })).readable, true);
  const single = await probeReadability([{ url: URL0 }], { readText: async () => { throw new ReadError('EMPTY_BODY', { status: 202 }); }, enrichedAny: false });
  assert.equal(learnWarning(single, 1).warning, t('api.tenants.readability.unreadable', { cause: t('api.tenants.readability.no-text', { url: URL0 }) }));
  assert.equal(learnWarning(await probeReadability([], { readText: async () => '', enrichedAny: false }), 0).warning, t('api.tenants.readability.no-pages'));
  assert.equal(learnWarning({ readable: true }, 1).warning, tn('api.tenants.thin-index', 1));
  assert.equal(learnWarning({ readable: true }, 2).warning, tn('api.tenants.thin-index', 2));
  assert.equal(learnWarning({ readable: true }, 3).warning, null);
});

function fakeClock() {
  let now = 0;
  const timers = [];
  return {
    now: () => now,
    setTimer: (fn, ms) => { const h = { at: now + ms, fn }; timers.push(h); return h; },
    clearTimer: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift();
        now = next.at;
        next.fn();
        await Promise.resolve();
      }
      now = end;
      await Promise.resolve();
    },
  };
}

test('crawl delay is a rate: a visitor read goes before waiting background reads; each lane has a wait limit', async () => {
  const clock = fakeClock();
  const spacer = createSpacer(clock);
  const order = [];
  await spacer.wait('o', 5000, 'background');
  const bg = spacer.wait('o', 5000, 'background').then(() => order.push('bg'));
  const vis = spacer.wait('o', 5000, 'visitor').then(() => order.push('visitor'));
  await clock.advance(5000);
  await clock.advance(5000);
  await Promise.all([bg, vis]);
  assert.deepEqual(order, ['visitor', 'bg']);
  const many = [];
  for (let i = 0; i < 3; i++) many.push(spacer.wait('o', 5000, 'visitor').then(() => 'ok', (e) => e.code));
  await clock.advance(20000);
  assert.deepEqual(await Promise.all(many), ['ok', 'CRAWL_DELAY_WAIT', 'CRAWL_DELAY_WAIT']);
});

test('provider fetch: each purpose checks its destination; under test only loopback or an injected fetch', async () => {
  const pf = createProviderFetch({ config: { NODE_TEST_CONTEXT: '1' } });
  await assert.rejects(pf('price-list', 'https://www.example.com/prices.json'), (e) => e.code === 'PROVIDER_FETCH_REFUSED');
  await assert.rejects(pf('render', 'https://www.example.com/x'), (e) => e.code === 'PROVIDER_FETCH_REFUSED');
  await assert.rejects(pf('nope', 'https://www.example.com/'), (e) => e.code === 'PROVIDER_FETCH_REFUSED');
  const seen = [];
  const injected = createProviderFetch({ config: { NODE_TEST_CONTEXT: '1' }, fetchImpl: async (u) => { seen.push(u); return new Response('{}'); } });
  await injected('render', 'https://api.cloudflare.com/client/v4/accounts/abc/browser-rendering/content');
  assert.equal(seen.length, 1);
});

test('a read with no crawl delay never moves the turn of a read already waiting', async () => {
  const clock = fakeClock();
  const spacer = createSpacer(clock);
  await spacer.wait('o', 5000, 'background');
  let at = null;
  const waiting = spacer.wait('o', 5000, 'background').then(() => { at = clock.now(); });
  await clock.advance(3000);
  const free = spacer.wait('o', 0, 'background');
  await clock.advance(2000);
  await waiting;
  assert.equal(at, 5000, 'the waiting read was pushed back');
  await clock.advance(5000);
  await free;
});

test('a waiting read that gives up hands its turn to the one behind at once', async () => {
  const clock = fakeClock();
  const spacer = createSpacer(clock);
  await spacer.wait('o', 1000, 'visitor');
  // The visitor lane gives up at its limit; the background read behind is due well before then.
  const gone = spacer.wait('o', 600000, 'visitor').catch((e) => e.code);
  let at = null;
  const behind = spacer.wait('o', 1000, 'background').then(() => { at = clock.now(); });
  await clock.advance(120000);
  assert.equal(await gone, 'CRAWL_DELAY_WAIT');
  await clock.advance(1);
  await behind;
  assert.ok(at !== null && at <= 120001, `the read behind went at ${at}`);
});

test('the price list is read over https, or over http only from the machine itself', async () => {
  const seen = [];
  const pf = createProviderFetch({ config: { NODE_TEST_CONTEXT: '1' }, fetchImpl: async (u) => { seen.push(String(u)); return new Response('{}'); } });
  for (const url of ['http://prices.example/list.json', 'http://user:pass@prices.example/list.json', 'http://192.0.2.7/list.json']) {
    await assert.rejects(pf('price-list', url), (e) => e.code === 'PROVIDER_FETCH_REFUSED', url);
  }
  for (const url of ['https://prices.example/list.json', 'http://localhost:9/list.json', 'http://127.0.0.1:9/list.json']) await pf('price-list', url);
  assert.deepEqual(seen.length, 3);
});
