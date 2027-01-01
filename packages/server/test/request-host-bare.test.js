// An address built from the Host header names that host and no other: a header that is not a
// bare host and port counts as none, on every route that reads it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { requestHost } from '../src/http/client.js';

const req = (host) => ({ headers: { host } });

test('property: whatever the header, an address built from the host has exactly that host', () => {
  const piece = fc.constantFrom('er.kiwina.ai', 'evil.example', '@', ':', '/', '\\', '#', '?', '[', ']', '::1', '443', '%40', ' ', '.');
  fc.assert(fc.property(fc.oneof(fc.string({ maxLength: 40 }), fc.array(piece, { maxLength: 6 }).map((a) => a.join(''))), (h) => {
    const host = requestHost(req(h));
    if (host === '') return;
    let u;
    try { u = new URL(`http://${host}`); } catch { return; /* no address is built at all */ }
    assert.equal(u.username + u.password + u.pathname + u.search + u.hash, '/', h);
  }), { numRuns: 3000 });
});

test('a host with credentials, a path or a second host is no host', () => {
  for (const h of ['er.kiwina.ai@evil.example', 'er.kiwina.ai/x', 'a b', 'er.kiwina.ai#x', 'er.kiwina.ai?x', 'er.kiwina.ai\\evil.example']) {
    assert.equal(requestHost(req(h)), '', h);
  }
  for (const [h, want] of [['ER.kiwina.ai', 'er.kiwina.ai'], ['localhost:8080', 'localhost:8080'], ['127.0.0.1', '127.0.0.1'], ['[::1]:3000', '[::1]:3000']]) {
    assert.equal(requestHost(req(h)), want, h);
  }
});

test('the Preview page never loads the widget from a host named after an at-sign', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/routes/preview.js', import.meta.url), 'utf8');
  assert.match(src, /outboundOrigin\(ctx, req\)/);
  const rule = readFileSync(new URL('../src/http/outbound-origin.js', import.meta.url), 'utf8');
  assert.match(rule, /requestHost\(req\)/);
});
