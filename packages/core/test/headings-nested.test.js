// A heading the parser leaves inside another heading (<h1><span><h2>) keeps the outer heading:
// every heading of the page is listed with its own words, at its own level.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { pageModel } from '../src/page-model.js';

const word = fc.stringMatching(/^[A-Za-z]{3,10}$/);

test('property: an outer heading keeps its words when a heading sits inside it', () => {
  fc.assert(fc.property(word, word, word, fc.integer({ min: 1, max: 2 }), (a, b, c, lv) => {
    const inner = lv + 1;
    const html = `<html><body><h${lv}>${a} <span><h${inner}>${b}</h${inner}></span> ${c}</h${lv}><p>${'x '.repeat(10)}</p></body></html>`;
    const m = pageModel(html, 'https://www.bakery.example/');
    const outer = m.headings.find((h) => h.level === lv);
    const own = m.headings.find((h) => h.level === inner);
    assert.ok(own && own.text.includes(b), JSON.stringify(m.headings));
    assert.ok(outer && outer.text.includes(a) && outer.text.includes(c), JSON.stringify(m.headings));
  }), { numRuns: 100 });
});
