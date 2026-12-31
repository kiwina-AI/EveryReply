// Every address the server keeps for a site is no longer than a page address:
// the site's own address, and every action link found on its pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { siteAddress } from '../src/sites/site-input.js';
import { PAGE_URL_MAX } from '../../core/src/scope.js';
import { collectActionLinks } from '../../core/src/page-links.js';

test('property: a site address over the page-address bound is refused as an invalid address; one within it is kept', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 4000 }), (n) => {
    const raw = `https://www.bakery.example/${'a'.repeat(n)}`;
    const r = siteAddress(raw);
    if (raw.length <= PAGE_URL_MAX) assert.deepEqual(r, { ok: true, url: raw });
    else assert.deepEqual(r, { ok: false, blank: false });
  }), { numRuns: 200 });
});

test('property: an action link longer than a page address is never collected', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 4000 }), (n) => {
    const href = `https://www.bakery.example/order/${'a'.repeat(n)}`;
    const el = { tagName: 'a', attrs: [{ name: 'href', value: href }], childNodes: [{ nodeName: '#text', value: 'Order online' }] };
    const links = collectActionLinks([el], 'https://www.bakery.example/', []);
    for (const l of links) assert.ok(l.url.length <= PAGE_URL_MAX);
    if (href.length <= PAGE_URL_MAX) assert.ok(links.some((l) => l.url === href), 'a link within the bound is kept');
  }), { numRuns: 100 });
});
