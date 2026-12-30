// fetchPublic on Node against local servers owned by each test: the pinned
// lookup, redirects to hostile literals, caps on a real socket, gzip sitemaps,
// and the refusal of real network under the test runner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { createFetchPublic, pinnedLookup } from '../src/fetch-public.js';
import { bindSiteRead, buildCatalogue } from '@everyreply/core/src/catalogue.js';
import { HOSTILE_LITERALS } from '@everyreply/core/test/helpers/hostile-addresses.js';

/** Start a server on 127.0.0.1; run fn; always close. */
async function withServer(handler, fn) {
  const sockets = new Set();
  const srv = http.createServer(handler);
  srv.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    return await fn(srv.address().port);
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise((r) => srv.close(r));
  }
}

const SITE_HOST = 'intranet.example.com';
/** An owner's site recorded private, resolving to loopback first and somewhere else after. */
function ownerReader(answers = [['127.0.0.1'], ['192.0.2.10']], extra = {}) {
  let n = 0;
  const lookups = [];
  const resolve = async (h) => {
    lookups.push(h);
    if (h !== SITE_HOST) { const e = new Error('nx'); /** @type {any} */ (e).code = 'ENOTFOUND'; throw e; }
    return answers[Math.min(n++, answers.length - 1)];
  };
  const reader = createFetchPublic({ config: { NODE_TEST_CONTEXT: '1', ...extra }, siteKind: (h) => (h === SITE_HOST ? 'private' : undefined), resolve });
  return { reader, lookups };
}

test('the connection goes to the approved address even when the name answers differently later', async () => {
  await withServer((req, res) => res.end(`<p>host ${req.headers.host}</p>`), async (port) => {
    const { reader, lookups } = ownerReader();
    const r = await reader.fetchPublic(`http://${SITE_HOST}:${port}/`, { consent: 'owner', robots: 'warn' });
    assert.equal(r.text, `<p>host ${SITE_HOST}:${port}</p>`);
    assert.deepEqual(lookups, [SITE_HOST], 'resolved once, by the guard');
  });
});

test('the pinned lookup answers only the approved host and refuses link-local and empty answers', async () => {
  const fallback = async () => ['10.0.0.1'];
  const call = (lookup, host, opts) => new Promise((res) => lookup(host, opts, (err, a, f) => res({ err, a, f })));
  const ok = await call(pinnedLookup('a.example.com', ['127.0.0.1'], fallback), 'a.example.com', { all: true });
  assert.deepEqual(ok.a, [{ address: '127.0.0.1', family: 4 }]);
  const single = await call(pinnedLookup('a.example.com', ['::1'], fallback), 'a.example.com', {});
  assert.equal(single.a, '::1');
  assert.equal(single.f, 6);
  const other = await call(pinnedLookup('a.example.com', ['127.0.0.1'], fallback), 'b.example.com', { all: true });
  assert.deepEqual(other.a, [{ address: '10.0.0.1', family: 4 }], 'another name goes to the strict fallback');
  const ll = await call(pinnedLookup('a.example.com', ['169.254.169.254'], fallback), 'a.example.com', {});
  assert.equal(ll.err.code, 'PRIVATE_ADDRESS');
  const empty = await call(pinnedLookup('a.example.com', [], fallback), 'a.example.com', {});
  assert.equal(empty.err.code, 'PRIVATE_ADDRESS');
});

test('a redirect from the owner site to every hostile literal is refused before connecting', async () => {
  let target = '';
  await withServer((req, res) => { res.statusCode = 302; res.setHeader('location', target); res.end(); }, async (port) => {
    for (const e of HOSTILE_LITERALS) {
      if (!e.linkLocal) continue;
      target = e.url;
      const { reader } = ownerReader([['127.0.0.1']]);
      await assert.rejects(reader.fetchPublic(`http://${SITE_HOST}:${port}/`, { consent: 'owner', robots: 'warn' }), (err) => err.code === 'PRIVATE_ADDRESS', e.why);
    }
  });
});

test('a stranger read of a loopback literal is refused, an owner read of an unrecorded one too', async () => {
  await withServer((req, res) => res.end('secret'), async (port) => {
    const { reader } = ownerReader();
    for (const host of ['127.0.0.1', '[::ffff:7f00:1]', '0x7f000001', '2130706433']) {
      await assert.rejects(reader.fetchPublic(`http://${host}:${port}/`, { consent: 'none', robots: 'warn' }), (e) => e.code === 'PRIVATE_ADDRESS', host);
      await assert.rejects(reader.fetchPublic(`http://${host}:${port}/`, { consent: 'owner', robots: 'warn' }), (e) => e.code === 'PRIVATE_ADDRESS', host);
    }
  });
});

test('under the test runner a non-loopback address is never connected to', async () => {
  const reader = createFetchPublic({
    config: { NODE_TEST_CONTEXT: '1', DEMO_ALLOW_PRIVATE_ADDRESSES: true },
    resolve: async () => ['192.0.2.1'],
  });
  await assert.rejects(reader.fetchPublic('http://www.example.com/', { consent: 'none', robots: 'warn' }), (e) => e.code === 'NETWORK_REFUSED_UNDER_TEST');
});

test('an endless body over a real socket stops at the cap; Content-Length over the cap is refused', async () => {
  await withServer((req, res) => {
    if (req.url === '/declared') { res.setHeader('content-length', String(3 * 1024 * 1024)); res.write('x'); return; }
    const chunk = Buffer.alloc(64 * 1024, 97);
    const pump = () => { while (res.write(chunk)) { /* fill until the socket pushes back */ } };
    res.on('drain', pump);
    pump();
  }, async (port) => {
    const { reader } = ownerReader([['127.0.0.1']]);
    await assert.rejects(reader.fetchPublic(`http://${SITE_HOST}:${port}/`, { consent: 'owner', robots: 'warn' }), (e) => e.code === 'TOO_LARGE');
    await assert.rejects(reader.fetchPublic(`http://${SITE_HOST}:${port}/declared`, { consent: 'owner', robots: 'warn' }), (e) => e.code === 'TOO_LARGE');
  });
});

test('a server that never answers fails as a timeout', async () => {
  await withServer(() => { /* never answers */ }, async (port) => {
    const { reader } = ownerReader([['127.0.0.1']]);
    await assert.rejects(reader.fetchPublic(`http://${SITE_HOST}:${port}/`, { consent: 'owner', robots: 'warn', timeoutMs: 200 }), (e) => e.code === 'ETIMEDOUT');
  });
});

test('a refused connection carries its network code', async () => {
  let freePort;
  await withServer(() => {}, async (port) => { freePort = port; });
  const { reader } = ownerReader([['127.0.0.1']]);
  await assert.rejects(reader.fetchPublic(`http://${SITE_HOST}:${freePort}/`, { consent: 'owner', robots: 'warn' }), (e) => e.code === 'ECONNREFUSED');
});

test('a catalogue is built from a gzipped sitemap on a real server in obey mode', async () => {
  await withServer((req, res) => {
    const base = `http://${req.headers.host}`;
    if (req.url === '/robots.txt') return res.end(gzipSync('User-agent: *\nDisallow: /hidden\n'));
    if (req.url === '/sitemap.xml') return res.end(gzipSync(`<urlset><url><loc>${base}/a</loc></url><url><loc>${base}/hidden</loc></url></urlset>`));
    res.statusCode = 404;
    res.end();
  }, async (port) => {
    const { reader } = ownerReader([['127.0.0.1']]);
    const siteUrl = `http://${SITE_HOST}:${port}/`;
    const bound = bindSiteRead(reader, { siteUrl, consent: 'owner', robotsMode: 'obey' });
    const r = await buildCatalogue({ siteUrl, ...bound, robotsMode: 'obey', maxStored: 100 });
    assert.deepEqual(r.entries.map((e) => e.url), [siteUrl, `${siteUrl}a`]);
  });
});
