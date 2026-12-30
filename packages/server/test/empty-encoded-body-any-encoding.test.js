// A website that answers with no bytes at all has answered with nothing, not
// with something broken: the read ends empty, whatever encoding the website
// declared, and a body that really is corrupt is still refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { gzipSync, deflateSync, brotliCompressSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { decodedBody } from '../../../packages/server/src/fetch-public.js';

const PAGE = '<html>Fresh bread from six.</html>';
/** The encodings a website may declare, and a real body of each. */
const WIRE = {
  gzip: (b) => gzipSync(b),
  deflate: (b) => deflateSync(b),
  br: (b) => brotliCompressSync(b),
};

/** Read a body through the product's one reader, as the crawler of a website does. */
async function read(encoding, bytes) {
  const res = Readable.from([bytes]);
  const { body, decoded } = decodedBody(encoding, res);
  let out = '';
  for await (const c of body) out += c.toString();
  return { out, decoded };
}

test('a website that sends no bytes at all is read as an empty page, not a corrupt one', async () => {
  for (const encoding of Object.keys(WIRE)) {
    const r = await read(encoding, Buffer.alloc(0));
    assert.equal(r.out, '', `a page declared as ${encoding} with no bytes was not read as empty`);
  }
});

test('a real body of every encoding is still read whole', async () => {
  for (const [encoding, compress] of Object.entries(WIRE)) {
    const r = await read(encoding, compress(Buffer.from(PAGE)));
    assert.equal(r.out, PAGE, `a page declared as ${encoding} is read whole`);
  }
});

test('a body that really is corrupt is still refused', async () => {
  for (const encoding of Object.keys(WIRE)) {
    await assert.rejects(read(encoding, Buffer.from([1, 2, 3, 4, 5, 6, 7, 8])),
      (err) => String(err.code ?? '').includes('CORRUPT') || /corrupt/i.test(String(err.detail ?? err.message)),
      `a corrupt body declared as ${encoding} is refused`);
  }
});

test('an empty body is read as empty whichever way the encoding is written', async () => {
  await fc.assert(fc.asyncProperty(
    fc.constantFrom('gzip', 'GZIP', ' gzip ', 'deflate', 'DEFLATE', 'br', 'BR', 'identity', '', 'identity, gzip'),
    async (encoding) => {
      const r = await read(encoding, Buffer.alloc(0));
      assert.equal(r.out, '', `a page declared as ${JSON.stringify(encoding)} with no bytes was not read as empty`);
    },
  ), { numRuns: 30 });
});

test('a real body of an encoding written in capitals is still read whole', async () => {
  const r = await read('GZIP', gzipSync(Buffer.from(PAGE)));
  assert.equal(r.out, PAGE, 'an encoding written in capitals is read');
});

test('the one reader counts the bytes a website really sent', () => {
  const text = readFileSync(new URL('../../../packages/server/src/fetch-public.js', import.meta.url), 'utf8');
  const reader = text.slice(text.indexOf('export function decodedBody'));
  const body = reader.slice(0, reader.indexOf('\n}'));
  assert.match(body, /res\.on\('data'/, 'the reader does not count the bytes the website sent');
  assert.match(body, /=== 0/, 'the reader does not tell an empty body from a corrupt one');
});
