// The hostile-address table through every hop of fetchPublic: first read,
// redirect, sitemap child, robots.txt, and a name whose answer changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReader } from '../src/reader.js';
import { createGuard } from '../src/guard.js';
import { hostileTargets, hostileResolverTable } from './helpers/hostile-addresses.js';
import { scriptedTransport, tableResolver, publicAddress } from './helpers/net.js';

const PUB = publicAddress(0);
const SITE = 'http://www.example.com/';

function setup(routes, extra = {}, opts = {}) {
  const { transport, calls } = scriptedTransport(routes);
  const { resolve, calls: lookups } = tableResolver({ 'www.example.com': [PUB], 'example.com': [PUB], ...hostileResolverTable(), ...extra });
  const reader = createReader({ transport, resolve, siteKind: opts.siteKind, config: opts.config ?? {} });
  return { reader, calls, lookups };
}

const refused = async (p, code = 'PRIVATE_ADDRESS') => {
  await assert.rejects(p, (e) => e.code === code, 'expected ' + code);
};

for (const consent of ['owner', 'none']) {
  test(`a website nobody connected at a private address is refused on every read (${consent})`, async () => {
    for (const target of hostileTargets()) {
      const { reader, calls } = setup({});
      await refused(reader.fetchPublic(target.url, { consent, robots: 'warn' }));
      assert.equal(calls.length, 0, `${target.why}: no connection`);
    }
  });

  test(`a redirect from a public website into a private range is refused on every read (${consent})`, async () => {
    for (const target of hostileTargets()) {
      const { reader, calls } = setup({ [SITE]: { status: 302, headers: { location: target.url } } });
      await refused(reader.fetchPublic(SITE, { consent, robots: 'warn' }));
      assert.deepEqual(calls.map((c) => c.url), [SITE], `${target.why}: only the first hop connected`);
    }
  });

  test(`a sitemap child read carries the origin and is refused at a private address (${consent})`, async () => {
    for (const target of hostileTargets()) {
      const { reader, calls } = setup({});
      await refused(reader.fetchPublic(target.url, { consent, robots: 'warn', from: SITE }));
      assert.equal(calls.length, 0, target.why);
    }
  });

  test(`a robots.txt that redirects to a private address leaves the page unread (${consent})`, async () => {
    for (const target of hostileTargets()) {
      const { reader, calls } = setup({ 'http://www.example.com/robots.txt': { status: 301, headers: { location: target.url } } });
      // Refused as a private address, or earlier as a hop off the site: either way never read.
      await assert.rejects(reader.fetchPublic(SITE, { consent, robots: 'obey' }), (e) => ['PRIVATE_ADDRESS', 'ROBOTS_UNREACHABLE'].includes(e.code), target.why);
      assert.deepEqual(calls.map((c) => c.url), ['http://www.example.com/robots.txt'], target.why);
    }
  });
}

test('an owner connected at a private address is read there, link-local never', async () => {
  for (const target of hostileTargets()) {
    const host = new URL(target.url).hostname;
    const { reader, calls } = setup(() => '<p>private intranet page text</p>', {}, { siteKind: (h) => (h === host ? 'private' : undefined) });
    const p = reader.fetchPublic(target.url, { consent: 'owner', robots: 'warn' });
    if (target.linkLocal) { await refused(p); assert.equal(calls.length, 0); continue; }
    const r = await p;
    assert.equal(r.status, 200, target.why);
  }
});

test('the private classification of a parent domain covers its subdomains, a stranger never', async () => {
  const kind = (h) => (h === 'example.com' ? 'private' : undefined);
  const { reader } = setup({ 'http://loop.example.com/': 'x' }, {}, { siteKind: kind });
  assert.equal((await reader.fetchPublic('http://loop.example.com/', { consent: 'owner', robots: 'warn' })).status, 200);
  await refused(reader.fetchPublic('http://loop.example.com/', { consent: 'none', robots: 'warn' }));
});

test('a redirect between private addresses is followed only when the read started private', async () => {
  const kind = (h) => (h === 'loop.example.com' ? 'private' : undefined);
  const { reader } = setup({
    'http://loop.example.com/': { status: 302, headers: { location: 'http://private.example.com/' } },
    'http://private.example.com/': 'inside',
  }, {}, { siteKind: kind });
  assert.equal((await reader.fetchPublic('http://loop.example.com/', { consent: 'owner', robots: 'warn' })).text, 'inside');
});

test('a name the connection was not handed is judged where it is resolved: pinned addresses', async () => {
  const { reader, calls, lookups } = setup({ 'http://rebind.example.com/': 'ok' }, { 'rebind.example.com': [[PUB], ['127.0.0.1']] });
  await reader.fetchPublic('http://rebind.example.com/', { consent: 'none', robots: 'warn' });
  assert.deepEqual(calls[0].addresses, [PUB]);
  assert.deepEqual(lookups.filter((h) => h === 'rebind.example.com'), ['rebind.example.com']);
  await refused(reader.fetchPublic('http://rebind.example.com/', { consent: 'none', robots: 'warn' }));
  assert.equal(calls.length, 1, 'the second answer is never connected to');
  await assert.rejects(reader.guard.connectAddresses('other.example.com'), (e) => e.code === 'ENOTFOUND');
});

test('a name the guard could not resolve is approved for nothing', async () => {
  const { reader, calls } = setup({});
  await assert.rejects(reader.fetchPublic('http://nowhere.example.com/', { consent: 'owner', robots: 'warn' }), (e) => e.code === 'ENOTFOUND');
  assert.equal(calls.length, 0);
  const { reader: r2 } = setup({}, { 'empty.example.com': [] });
  await assert.rejects(r2.fetchPublic('http://empty.example.com/', { consent: 'owner', robots: 'warn' }), (e) => e.code === 'ENOTFOUND');
});

test('one private address among public ones refuses the whole answer', async () => {
  const { reader } = setup({}, { 'mixed.example.com': [PUB, '10.0.0.1'] });
  await refused(reader.fetchPublic('http://mixed.example.com/', { consent: 'none', robots: 'warn' }));
});

test('DEMO_ALLOW_PRIVATE_ADDRESSES relaxes stranger reads to the link-local rule only', async () => {
  for (const target of hostileTargets()) {
    const { reader } = setup(() => 'x', {}, { config: { DEMO_ALLOW_PRIVATE_ADDRESSES: true } });
    const p = reader.fetchPublic(target.url, { consent: 'none', robots: 'warn' });
    if (target.linkLocal) await refused(p); else assert.equal((await p).status, 200, target.why);
  }
});

test('redirects: at most five hops, only http and https, credentials dropped, fragment removed', async () => {
  const chain = {};
  for (let i = 0; i < 7; i++) chain[`http://www.example.com/r${i}`] = { status: 301, headers: { location: `/r${i + 1}` } };
  const { reader } = setup(chain);
  await refused(reader.fetchPublic('http://www.example.com/r0', { robots: 'warn' }), 'ETOOMANYREDIRECTS');
  const five = {};
  for (let i = 0; i < 5; i++) five[`http://www.example.com/r${i}`] = { status: 302, headers: { location: `/r${i + 1}` } };
  five['http://www.example.com/r5'] = 'end';
  const ok = setup(five);
  const r = await ok.reader.fetchPublic('http://www.example.com/r0', { robots: 'warn' });
  assert.equal(r.url, 'http://www.example.com/r5');
  assert.equal(ok.calls.length, 6);
  for (const loc of ['ftp://www.example.com/x', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'gopher://www.example.com/']) {
    const s = setup({ [SITE]: { status: 302, headers: { location: loc } } });
    await refused(s.reader.fetchPublic(SITE, { robots: 'warn' }), 'REDIRECT_LEFT_WEB');
  }
  const cred = setup({ 'http://www.example.com/a': 'x' });
  await cred.reader.fetchPublic('http://user:secret@www.example.com/a#frag', { robots: 'warn' });
  assert.equal(cred.calls[0].url, 'http://www.example.com/a');
});

test('scope is checked before the first request; schemes other than http and https are refused', async () => {
  const { reader, calls } = setup({});
  await refused(reader.fetchPublic('http://example.example.net/', { scope: 'example.com', robots: 'warn' }), 'OUT_OF_SCOPE');
  await refused(reader.fetchPublic('file:///etc/passwd', { robots: 'warn' }), 'BAD_URL');
  await refused(reader.fetchPublic('not a url', { robots: 'warn' }), 'BAD_URL');
  assert.equal(calls.length, 0);
});

test('the reader sends the product user agent and accept headers', async () => {
  const { reader, calls } = setup({ [SITE]: 'x', 'http://www.example.com/robots.txt': { status: 404 } });
  await reader.fetchPublic(SITE, { robots: 'obey' });
  const robots = calls.find((c) => c.url.endsWith('/robots.txt'));
  const page = calls.find((c) => c.url === SITE);
  assert.equal(page.headers['user-agent'], 'Mozilla/5.0 (compatible; EveryReplyBot/0.1; +https://kiwina.ai)');
  assert.equal(page.headers.accept, 'text/html,application/xhtml+xml,application/xml');
  assert.equal(robots.headers.accept, 'text/plain');
});

test('a hung connection fails as a timeout', async () => {
  const { reader } = setup({ [SITE]: { hang: true } });
  await refused(reader.fetchPublic(SITE, { robots: 'warn', timeoutMs: 50 }), 'ETIMEDOUT');
});

test('a read whose caller stops waiting ends at once, before or during the connection', async () => {
  const { reader } = setup({ [SITE]: { hang: true } });
  const ctl = new AbortController();
  const t0 = Date.now();
  const p = reader.fetchPublic(SITE, { robots: 'warn', timeoutMs: 60_000, signal: ctl.signal });
  setTimeout(() => ctl.abort(), 20);
  await refused(p, 'ETIMEDOUT');
  assert.ok(Date.now() - t0 < 5_000);
  await refused(reader.fetchPublic(SITE, { robots: 'warn', timeoutMs: 60_000, signal: AbortSignal.abort() }), 'ETIMEDOUT');
});

test('a non-2xx answer is a failure with its status; bot protection is flagged', async () => {
  const cases = [
    [{ status: 403, headers: { 'cf-ray': 'x' } }, true],
    [{ status: 503, headers: { 'x-datadome': '1' } }, true],
    [{ status: 200, headers: { 'cf-mitigated': 'challenge' } }, false],
    [{ status: 429, headers: { 'cf-mitigated': 'challenge' } }, true],
    [{ status: 403 }, false],
    [{ status: 500 }, false],
  ];
  for (const [spec, blocked] of cases) {
    const { reader } = setup({ [SITE]: spec });
    const p = reader.fetchPublic(SITE, { robots: 'warn' });
    if (spec.status === 200) { await p; continue; }
    await assert.rejects(p, (e) => e.code === 'HTTP_STATUS' && e.status === spec.status && e.blocked === blocked);
  }
});

test('a website recorded public whose name now answers a private address is never read there, from any start', async () => {
  const kind = (h) => (h === 'www.example.com' ? 'public' : h === 'loop.example.com' ? 'private' : undefined);
  const { reader, calls } = setup({}, { 'www.example.com': ['10.0.0.7'], 'shop.example.com': ['10.0.0.8'] }, { siteKind: kind });
  await refused(reader.fetchPublic('http://www.example.com/about', { consent: 'owner', robots: 'warn', from: SITE }));
  await refused(reader.fetchPublic('http://shop.example.com/', { consent: 'owner', robots: 'warn', from: SITE }));
  await refused(reader.fetchPublic(SITE, { consent: 'owner', robots: 'warn' }));
  await refused(reader.fetchPublic('http://www.example.com/x', { consent: 'owner', robots: 'warn', from: 'http://loop.example.com/' }));
  assert.equal(calls.length, 0, 'no connection to the private answer');
});

test('a read started from a website nobody recorded private is refused at a private address, though the start now answers privately', async () => {
  const { reader, calls } = setup({}, { 'www.example.com': ['10.0.0.7'], 'shop.example.com': ['10.0.0.8'] });
  await refused(reader.fetchPublic('http://www.example.com/about', { consent: 'owner', robots: 'warn', from: SITE }));
  await refused(reader.fetchPublic('http://shop.example.com/', { consent: 'owner', robots: 'warn', from: SITE }));
  assert.equal(calls.length, 0);
});

test('a scoped read stays in scope on every redirect hop; the canonical www and https hops stay allowed', async () => {
  const { reader, calls } = setup({
    'http://www.example.com/out': { status: 302, headers: { location: 'https://elsewhere.example.net/page' } },
    'https://elsewhere.example.net/page': 'spoofed',
    'http://www.example.com/in': { status: 301, headers: { location: 'https://example.com/in' } },
    'https://example.com/in': 'own page',
  }, { 'elsewhere.example.net': [publicAddress(1)] });
  await refused(reader.fetchPublic('http://www.example.com/out', { consent: 'owner', robots: 'warn', scope: 'example.com' }), 'OUT_OF_SCOPE');
  assert.ok(!calls.some((c) => String(c.url ?? c).includes('elsewhere')), 'the out-of-scope hop is never requested');
  assert.equal((await reader.fetchPublic('http://www.example.com/in', { consent: 'owner', robots: 'warn', scope: 'example.com' })).text, 'own page');
  assert.equal((await reader.fetchPublic('http://www.example.com/out', { consent: 'owner', robots: 'warn' })).text, 'spoofed', 'an unscoped read follows as before');
});

for (const consent of ['owner', 'none']) {
  test(`a redirect into a private range reads nothing there, its robots.txt included, when robots are obeyed (${consent})`, async () => {
    for (const target of hostileTargets()) {
      const { reader, calls } = setup({ [SITE]: { status: 302, headers: { location: target.url } }, [`${SITE}robots.txt`]: { status: 404 } });
      await refused(reader.fetchPublic(SITE, { consent, robots: 'obey' }));
      const host = new URL(target.url).host;
      assert.deepEqual(calls.filter((c) => new URL(c.url).host === host).map((c) => c.url), [], `${target.why}: a read reached the refused address`);
    }
  });
}

test('a robots.txt that redirects off its site is not followed: the other host is never asked', async () => {
  const other = publicAddress(1);
  const { reader, calls } = setup({
    'http://www.example.com/robots.txt': { status: 301, headers: { location: 'http://third.example.net:8080/probe?x=1' } },
    'http://third.example.net:8080/probe?x=1': { status: 200, body: 'User-agent: *\nAllow: /\n' },
    'http://example.com/robots.txt': { status: 301, headers: { location: 'http://www.example.com/robots2.txt' } },
    'http://www.example.com/robots2.txt': { status: 200, body: 'User-agent: *\nAllow: /\n' },
    [SITE]: { status: 200, body: '<p>hi</p>' },
  }, { 'third.example.net': [other] });
  await assert.rejects(reader.fetchPublic(SITE, { consent: 'none', robots: 'obey' }));
  assert.ok(!calls.some((c) => c.url.includes('third.example.net')), 'the off-site address was requested');
  const state = await reader.robotsFor('http://example.com');
  assert.equal(state.kind, 'rules', 'a redirect within the site is followed');
});

test('an owner site whose name did not resolve when added is classified at its next read, then read', async () => {
  const kinds = new Map();
  let classified = 0;
  const g = createGuard({
    resolve: async () => ['10.0.0.7'],
    siteKind: (h) => kinds.get(h),
    classifyUnknown: async (h) => { classified++; kinds.set(h, 'private'); },
  });
  const url = new URL('http://intranet.bakery.example/menu');
  assert.deepEqual(await g.approve(url, { consent: 'owner', start: url }), ['10.0.0.7']);
  assert.equal(classified, 1);
  await g.approve(url, { consent: 'owner', start: url });
  assert.equal(classified, 1, 'a classified host is not classified again');
  await assert.rejects(() => createGuard({ resolve: async () => ['10.0.0.7'], classifyUnknown: async () => {} })
    .approve(url, { consent: 'none' }));
});
