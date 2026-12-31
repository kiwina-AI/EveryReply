// Every line the model is shown names the page it was made from: where two
// stored addresses decode to the same text, each line keeps the address that
// maps back to its own page, and no page is hidden behind another page's line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { catalogueLines, pickedPages } from '../../../packages/core/src/answer-context.js';

const HOST = 'https://www.bakery.example';

/** Addresses that collide once decoded, in pairs. */
const collidingPairs = fc.constantFrom(
  [`${HOST}/menu%20a`, `${HOST}/menu a`],
  [`${HOST}/caf%C3%A9`, `${HOST}/café`],
  [`${HOST}/a%2Fb`, `${HOST}/a%252Fb`],
  [`${HOST}/order%3Fx`, `${HOST}/order?x`],
);

/** The address a line names, before the ' - ' that carries the title. */
const addressOf = (line) => line.slice(0, line.indexOf(' - '));

test('property: every catalogue line names a page that maps back to that page', () => {
  fc.assert(fc.property(collidingPairs, fc.boolean(), fc.uniqueArray(fc.integer({ min: 1, max: 9 }), { maxLength: 3 }), (pair, swapped, extra) => {
    const urls = swapped ? [pair[1], pair[0]] : pair;
    const visible = urls.map((url, i) => ({ url, title: `Page ${i + 1}`, slug: `page-${i + 1}` }))
      .concat(extra.map((n) => ({ url: `${HOST}/p${n}`, title: `P${n}`, slug: `p${n}` })));
    const { lines, back } = catalogueLines(visible);
    assert.equal(lines.length, visible.length, 'a page was left out of the catalogue');
    for (let i = 0; i < visible.length; i++) {
      const named = addressOf(lines[i]);
      assert.equal(back.get(named), visible[i].url, `the line of ${visible[i].url} names ${named}, which maps back to ${back.get(named)}`);
      const picked = pickedPages([named], back, []);
      assert.deepEqual(picked, [visible[i].url], `picking the line of ${visible[i].url} reached ${JSON.stringify(picked)}`);
    }
    // No page is hidden: each page is reachable through its own line.
    const addresses = new Set(lines.map(addressOf));
    assert.equal(addresses.size, visible.length, 'two pages were listed under one address');
  }), { numRuns: 300 });
});

test('the two menu pages of the bakery are each reachable through their own line', () => {
  const visible = [
    { url: `${HOST}/menu%20a`, title: 'Menu A', slug: 'menu-a' },
    { url: `${HOST}/menu a`, title: 'Menu B', slug: 'menu-b' },
  ];
  const { lines, back } = catalogueLines(visible);
  assert.deepEqual(lines.map(addressOf), [`${HOST}/menu%20a`, `${HOST}/menu a`]);
  assert.deepEqual(pickedPages([addressOf(lines[0])], back, []), [`${HOST}/menu%20a`]);
  assert.deepEqual(pickedPages([addressOf(lines[1])], back, []), [`${HOST}/menu a`]);
});

test('a page with no collision is still listed in its readable form', () => {
  const { lines } = catalogueLines([{ url: `${HOST}/caf%C3%A9`, title: 'Café', slug: 'cafe' }]);
  assert.equal(addressOf(lines[0]), `${HOST}/café`, 'the readable form is not listed');
});

test('property: the page list the pick is shown stays within its budget, however many and however long the addresses', async () => {
  const { CATALOGUE_BUDGET } = await import('../src/answer-context.js');
  const fc = (await import('fast-check')).default;
  fc.assert(fc.property(fc.integer({ min: 1, max: 5000 }), fc.integer({ min: 1, max: 2000 }), fc.integer({ min: 0, max: 300 }), (n, pathLen, titleLen) => {
    const visible = Array.from({ length: n }, (_, i) => ({ url: `${HOST}/${i}-${'p'.repeat(pathLen)}`, title: 't'.repeat(titleLen) }));
    const { lines, dropped } = catalogueLines(visible);
    assert.ok(lines.join('\n').length <= CATALOGUE_BUDGET, `${n} pages`);
    assert.equal(lines.length + dropped, n);
    assert.ok(lines.length > 0, 'the first page is always shown');
    assert.ok(lines[0].startsWith(`${HOST}/0-`), 'the first entries are the ones shown');
  }), { numRuns: 40 });
});

test('property: a page cut off the list at the budget can never be picked, by its address, its decoded form or its line', () => {
  fc.assert(fc.property(fc.integer({ min: 2, max: 60 }), fc.integer({ min: 20, max: 400 }), (n, budget) => {
    const visible = Array.from({ length: n }, (_, i) => ({ url: `${HOST}/caf%C3%A9-${i}`, title: `Page ${i}` }));
    const { lines, back } = catalogueLines(visible, budget);
    const shown = visible.slice(0, lines.length);
    const cut = visible.slice(lines.length);
    for (const e of cut) {
      assert.deepEqual(pickedPages([e.url, decodeURIComponent(e.url), `${decodeURIComponent(e.url)} - ${e.title}`], back, []), [], e.url);
    }
    for (const e of shown.slice(0, 3)) assert.deepEqual(pickedPages([e.url], back, []), [e.url]);
  }), { numRuns: 200 });
});
