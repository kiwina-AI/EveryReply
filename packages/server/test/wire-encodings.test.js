// Every reader of a response body (a page, robots.txt, a model reply) is handed
// decoded bytes: a real server answering in each wire encoding the transport
// decodes is read correctly, and the model adapter, whose fetch decodes for
// itself, reads a Brotli reply. Enumerated from WIRE_DECODERS, not by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { createFetchPublic, WIRE_DECODERS } from '../src/fetch-public.js';
import { callOpenAI } from '@everyreply/core/src/llm-providers.js';
import { ACCEPT_ENCODING } from '@everyreply/core/src/reader.js';
import { PAGE_CAP } from '@everyreply/core/src/read-capped.js';

const ENCODE = {
  gzip: zlib.gzipSync, 'x-gzip': zlib.gzipSync, deflate: zlib.deflateSync, br: zlib.brotliCompressSync,
};

async function withServer(handler, fn) {
  const sockets = new Set();
  const srv = http.createServer(handler);
  srv.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try { return await fn(srv.address().port); } finally {
    for (const s of sockets) s.destroy();
    await new Promise((r) => srv.close(r));
  }
}

const HOST = 'intranet.example.com';
const reader = () => createFetchPublic({
  config: { NODE_TEST_CONTEXT: '1' }, siteKind: (h) => (h === HOST ? 'private' : undefined), resolve: async () => ['127.0.0.1'],
});

/** A site answering every path in one encoding, with robots.txt refusing /no. */
function site(enc, body = (path) => (path === '/robots.txt' ? 'User-agent: *\nDisallow: /no\n' : `<p>page ${path}</p>`)) {
  return (req, res) => {
    const plain = Buffer.from(body(req.url));
    const out = enc === 'identity' ? plain : ENCODE[enc](plain);
    res.writeHead(200, { 'content-type': req.url === '/robots.txt' ? 'text/plain' : 'text/html', 'content-encoding': enc, 'content-length': out.length });
    res.end(out);
  };
}

test('every wire encoding the transport decodes is also one the reader asks for, and the reverse', () => {
  const asked = ACCEPT_ENCODING.split(',').map((e) => e.trim()).sort();
  assert.deepEqual(asked, Object.keys(WIRE_DECODERS).filter((e) => e !== 'x-gzip').sort());
  assert.deepEqual(Object.keys(ENCODE).sort(), Object.keys(WIRE_DECODERS).sort(), 'the test encodes every decoder');
});

for (const enc of ['identity', ...Object.keys(WIRE_DECODERS)]) {
  test(`a site answering in ${enc}: the page is read and its robots.txt is obeyed`, async () => {
    await withServer(site(enc), async (port) => {
      const r = reader();
      const page = await r.fetchPublic(`http://${HOST}:${port}/yes`, { consent: 'owner', robots: 'obey' });
      assert.equal(page.text, '<p>page /yes</p>');
      await assert.rejects(r.fetchPublic(`http://${HOST}:${port}/no`, { consent: 'owner', robots: 'obey' }), { code: 'ROBOTS_DISALLOWED' });
    });
  });

  test(`a model reply in ${enc} is read`, async () => {
    const json = JSON.stringify({ output_text: 'OK', status: 'completed', usage: { input_tokens: 1, output_tokens: 1 } });
    await withServer(site(enc, () => json), async (port) => {
      const tg = { model: 'm', key: 'k', baseUrl: `http://127.0.0.1:${port}` };
      const out = await callOpenAI(fetch, tg, { system: 's', user: 'u' }, AbortSignal.timeout(5000));
      assert.equal(out.text, 'OK');
    });
  });
}

test('an encoding with no decoder is refused, a corrupt compressed body is corrupt, and the cap counts decoded bytes', async () => {
  await withServer((req, res) => {
    if (req.url === '/zstd') { res.writeHead(200, { 'content-encoding': 'zstd' }); res.end('x'); return; }
    if (req.url === '/broken') { res.writeHead(200, { 'content-encoding': 'br' }); res.end(Buffer.from('not brotli at all')); return; }
    res.writeHead(200, { 'content-encoding': 'br' });
    res.end(zlib.brotliCompressSync(Buffer.alloc(PAGE_CAP + 1, 0x61)));
  }, async (port) => {
    const r = reader();
    const at = (p) => r.fetchPublic(`http://${HOST}:${port}${p}`, { consent: 'owner', robots: 'warn' });
    await assert.rejects(at('/zstd'), { code: 'UNSUPPORTED_ENCODING' });
    await assert.rejects(at('/broken'), { code: 'CORRUPT_BODY' });
    await assert.rejects(at('/large'), { code: 'TOO_LARGE' });
  });
});
