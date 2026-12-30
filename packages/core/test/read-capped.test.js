import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import fc from 'fast-check';
import { readCapped, readTextCapped, readRobotsCapped, readJsonCapped, decodeText, cutToLastLine, PAGE_CAP, ROBOTS_CAP } from '../src/read-capped.js';
import { createReader } from '../src/reader.js';
import { scriptedTransport, tableResolver, publicAddress } from './helpers/net.js';

/** An endless body: chunks until the reader stops pulling. Counts what was produced. */
function endless(chunk = 64 * 1024) {
  const state = { produced: 0 };
  const body = new ReadableStream({
    pull(ctl) { state.produced += chunk; ctl.enqueue(new Uint8Array(chunk).fill(97)); },
  });
  return { body, state };
}

test('the stream is counted whatever the header says, and reading stops past the cap', async () => {
  const { body, state } = endless();
  await assert.rejects(readCapped(body, { cap: PAGE_CAP }), (e) => e.code === 'TOO_LARGE');
  assert.ok(state.produced <= PAGE_CAP + 4 * 64 * 1024, 'stopped soon after the cap');
});

test('a Content-Length over the cap is refused before reading', async () => {
  let pulled = false;
  const body = { getReader() { pulled = true; return new ReadableStream().getReader(); } };
  await assert.rejects(readCapped(body, { cap: 10, declaredLength: 11 }), (e) => e.code === 'TOO_LARGE');
  assert.equal(pulled, false);
});

test('a gzipped body is unpacked and the cap applies to the unpacked size', async () => {
  const xml = '<urlset>' + '<url><loc>https://www.example.com/a</loc></url>'.repeat(10) + '</urlset>';
  assert.equal(await readTextCapped(gzipSync(xml)), xml);
  const bomb = gzipSync(Buffer.alloc(PAGE_CAP + 10, 97));
  assert.ok(bomb.length < 10000);
  await assert.rejects(readCapped(bomb), (e) => e.code === 'TOO_LARGE');
});

test('a corrupt or truncated gzip page is a failure, never empty text', async () => {
  const gz = gzipSync('hello world '.repeat(1000));
  await assert.rejects(readCapped(gz.subarray(0, gz.length - 20)), (e) => e.code === 'CORRUPT_BODY');
  const bad = Buffer.from(gz);
  bad.fill(0, 20, 60);
  await assert.rejects(readCapped(bad), (e) => e.code === 'CORRUPT_BODY');
  await assert.rejects(readCapped(Buffer.from([0x1f, 0x8b])), (e) => e.code === 'CORRUPT_BODY');
});

test('an over-cap robots.txt is cut to its last whole line, not refused', async () => {
  const line = 'Disallow: /private/\n';
  const text = line.repeat(Math.ceil((ROBOTS_CAP + 100) / line.length));
  const r = await readRobotsCapped(text);
  assert.equal(r.truncated, true);
  assert.ok(r.text.length <= ROBOTS_CAP);
  assert.ok(r.text.endsWith('\n'));
  assert.equal(r.text.length % line.length, 0);
});

test('an over-cap robots.txt with no line break keeps the partial line', async () => {
  const r = await readRobotsCapped('Disallow: /' + 'a'.repeat(ROBOTS_CAP + 10));
  assert.equal(r.text.length, ROBOTS_CAP);
  assert.ok(r.text.startsWith('Disallow: /'));
});

test('a gzipped robots.txt over the cap is unpacked first, then cut', async () => {
  const text = 'User-agent: *\nDisallow: /x\n'.repeat(30000);
  const r = await readRobotsCapped(gzipSync(text));
  assert.equal(r.truncated, true);
  assert.ok(r.text.startsWith('User-agent: *\nDisallow: /x\n'));
  assert.ok(r.text.length <= ROBOTS_CAP);
});

test('a corrupt gzipped robots.txt keeps the whole lines it yielded; yielding none fails', async () => {
  const text = 'User-agent: *\nDisallow: /\n'.repeat(5000);
  const gz = gzipSync(text);
  const cut = gz.subarray(0, Math.floor(gz.length / 2));
  const r = await readRobotsCapped(cut);
  assert.ok(r.text.startsWith('User-agent: *\nDisallow: /\n'));
  assert.ok(r.text.endsWith('\n'));
  await assert.rejects(readRobotsCapped(Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3, 0xff, 0xff])), (e) => e.code === 'CORRUPT_BODY');
  await assert.rejects(readRobotsCapped(gzipSync('Disallow: /').subarray(0, 12)), (e) => e.code === 'CORRUPT_BODY');
});

test('byte-order marks select the decoding; invalid UTF-8 never throws', () => {
  assert.equal(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])), 'a');
  assert.equal(decodeText(new Uint8Array([0xff, 0xfe, 0x61, 0x00])), 'a');
  assert.equal(decodeText(new Uint8Array([0xfe, 0xff, 0x00, 0x61])), 'a');
  assert.equal(decodeText(new Uint8Array([0xc3, 0x28])), '�(');
});

test('property: any body up to the cap is read whole; any body over it is refused', async () => {
  await fc.assert(fc.asyncProperty(fc.uint8Array({ maxLength: 300 }), fc.integer({ min: 1, max: 300 }), async (bytes, cap) => {
    const plain = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b ? bytes.slice(1) : bytes;
    if (plain.length <= cap) assert.deepEqual(Array.from((await readCapped(plain, { cap })).bytes), Array.from(plain));
    else await assert.rejects(readCapped(plain, { cap }), (e) => e.code === 'TOO_LARGE');
    const t = await readCapped(plain, { cap, mode: 'truncate' });
    assert.equal(t.bytes.length, Math.min(cap, plain.length));
    assert.equal(t.truncated, plain.length > cap);
  }), { numRuns: 300 });
});

test('property: cutting to the last line never lengthens the text and ends at a break', () => {
  fc.assert(fc.property(fc.string({ unit: fc.constantFrom('a', '\n', '\r', 'b', ' ') }), (s) => {
    const c = cutToLastLine(s);
    assert.ok(s.startsWith(c));
    if (/[\r\n]/.test(s)) assert.match(c, /[\r\n]$/); else assert.equal(c, s);
  }));
});

test('malformed JSON is a failure', async () => {
  await assert.rejects(readJsonCapped('{', 100), (e) => e.code === 'CORRUPT_BODY');
  assert.deepEqual(await readJsonCapped('{"a":1}', 100), { a: 1 });
});

test('fetchPublic applies the page cap to every body, sitemaps included', async () => {
  const pub = publicAddress();
  const { body } = endless();
  const { transport } = scriptedTransport({ 'http://www.example.com/sitemap.xml': { body } });
  const { resolve } = tableResolver({ 'www.example.com': [pub] });
  const reader = createReader({ transport, resolve });
  await assert.rejects(reader.fetchPublic('http://www.example.com/sitemap.xml', { robots: 'warn' }), (e) => e.code === 'TOO_LARGE');
});

test('a body that yields only empty chunks, without end, is refused and never held', { timeout: 10000 }, async () => {
  const { readCapped: read, EMPTY_RUN_MAX } = await import('../src/read-capped.js');
  let pulled = 0;
  const endless = { async *[Symbol.asyncIterator]() { for (;;) { pulled += 1; yield new Uint8Array(0); } } };
  await assert.rejects(read(endless, { cap: 1024 }), (err) => err?.code !== undefined);
  assert.ok(pulled <= EMPTY_RUN_MAX + 1, `${pulled} chunks pulled`);
});

test('empty chunks between bytes are left out: the body reads as its bytes', async () => {
  const { readCapped: read } = await import('../src/read-capped.js');
  const enc = new TextEncoder();
  const parts = [new Uint8Array(0), enc.encode('h'), new Uint8Array(0), new Uint8Array(0), enc.encode('ello')];
  const body = { async *[Symbol.asyncIterator]() { for (const p of parts) yield p; } };
  const out = await read(body, { cap: 1024 });
  const bytes = out.bytes ?? out.body ?? out;
  assert.equal(new TextDecoder().decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)), 'hello');
});
