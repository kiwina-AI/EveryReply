// A response sent with an encoding and no body reads as an empty body, never as a corrupt one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { decodedBody } from '../src/fetch-public.js';

const read = async (encoding, bytes) => {
  const res = new PassThrough();
  const { body } = decodedBody(encoding, res);
  res.end(bytes);
  const out = [];
  for await (const c of body) out.push(c);
  return Buffer.concat(out).toString();
};

test('an empty gzip or brotli body is empty, a real one decodes, a broken one is corrupt', async () => {
  for (const enc of ['gzip', 'deflate', 'br']) assert.equal(await read(enc, Buffer.alloc(0)), '', enc);
  assert.equal(await read('gzip', gzipSync('bakery')), 'bakery');
  await assert.rejects(read('gzip', Buffer.from('not gzip at all')), (e) => /corrupt/i.test(String(e.detail ?? e.message)));
});
