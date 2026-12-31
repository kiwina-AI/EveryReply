// A small change sent while the console page is being left outlives the page;
// a read, a large body or a change sent while the page is shown is sent as usual.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { outlivesPage, KEEPALIVE_MAX } from '../ui/console/lib/leaving.js';

test('only a small change sent while the page is hidden outlives the page', () => {
  const was = globalThis.document;
  try {
    globalThis.document = /** @type {any} */ ({ visibilityState: 'hidden' });
    assert.equal(outlivesPage({ method: 'POST', body: '{"a":1}' }), true);
    assert.equal(outlivesPage({ method: 'put', body: 'x'.repeat(KEEPALIVE_MAX) }), true);
    assert.equal(outlivesPage({ method: 'DELETE' }), true);
    assert.equal(outlivesPage({ method: 'POST', body: 'x'.repeat(KEEPALIVE_MAX + 1) }), false);
    assert.equal(outlivesPage({ method: 'POST', body: /** @type {any} */ ({}) }), false);
    assert.equal(outlivesPage({}), false);
    globalThis.document = /** @type {any} */ ({ visibilityState: 'visible' });
    assert.equal(outlivesPage({ method: 'POST', body: '{"a":1}' }), false);
  } finally { globalThis.document = was; }
  assert.ok(KEEPALIVE_MAX * 4 <= 65536);
});

test('every console request goes through the rule', () => {
  const net = readFileSync(new URL('../ui/console/lib/net.js', import.meta.url), 'utf8');
  assert.match(net, /return fetch\(path, \{ \.\.\.opts, headers, credentials: 'same-origin', keepalive: outlivesPage\(opts\) \}\);/);
  assert.equal((net.match(/\bfetch\(/g) || []).length, 1, 'a request is sent outside the one request maker');
});
