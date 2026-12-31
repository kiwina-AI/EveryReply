// A text file served as its own bytes is labelled with the encoding the server read it in:
// labelled and read, the same bytes give the same text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { decodeTextBytes, textCharset } from '../src/util/sniff.js';

const asLabelled = (b) => {
  const cs = textCharset(b);
  const body = cs.startsWith('utf-16') ? b.subarray(2) : b;
  return cs === 'iso-8859-1' ? Buffer.from(body).toString('latin1') : new TextDecoder(cs).decode(body);
};

test('property: the label read back gives the text the server read', () => {
  const text = fc.string({ unit: 'grapheme', maxLength: 80 });
  const latin = fc.array(fc.integer({ min: 0x20, max: 0xff }), { maxLength: 80 }).map((a) => Uint8Array.from(a));
  fc.assert(fc.property(fc.oneof(
    text.map((t) => new TextEncoder().encode(t)),
    text.map((t) => Uint8Array.from([0xff, 0xfe, ...Buffer.from(t, 'utf16le')])),
    latin,
  ), (b) => {
    const read = decodeTextBytes(b);
    fc.pre(read !== null);
    assert.equal(asLabelled(b), read);
  }));
});

test('a Latin-1 file is not labelled UTF-8', () => {
  assert.equal(textCharset(Uint8Array.from([0x63, 0x61, 0x66, 0xe9])), 'iso-8859-1');
});

test('an uploaded Latin-1 or UTF-16 text file is served labelled with its own encoding', async () => {
  const { sitesApp, as, addSite, multipart } = await import('./helpers/sites-app.js');
  const a = await sitesApp();
  try {
    const id = await addSite(a);
    const up = (name, bytes) => { const m = multipart({}, { name, type: 'text/plain', bytes }); return a.inject({ method: 'POST', url: `/api/tenants/${id}/docs`, headers: { ...as(a, 'full'), ...m.headers }, payload: m.payload }); };
    const served = async (name, bytes) => {
      const d = await up(name, bytes);
      assert.equal(d.statusCode, 200, d.body);
      return (await a.inject({ method: 'GET', url: `/api/tenants/${id}/docs/${d.json().id}/file`, headers: as(a, 'read') })).headers['content-type'];
    };
    const words = 'Opening hours of the bakery at www.bakery.example are nine to five, caf\u00e9 open late.';
    assert.equal(await served('latin.txt', Buffer.from(words, 'latin1')), 'text/plain; charset=iso-8859-1');
    assert.equal(await served('wide.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(words, 'utf16le')])), 'text/plain; charset=utf-16le');
    assert.equal(await served('plain.txt', Buffer.from(words, 'utf8')), 'text/plain; charset=utf-8');
  } finally { await a.close(); }
});
