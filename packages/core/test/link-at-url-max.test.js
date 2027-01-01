// An allowed address of any length up to URL_MAX is kept whole, as a link or bare.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkLinks } from '../src/answer-linkcheck.js';
import { URL_MAX, tokenize } from '../src/answer-tokens.js';

const base = 'https://www.bakery.example/';
const at = (n) => base + 'a'.repeat(n - base.length);

test('property: a link or bare address up to URL_MAX is read whole and kept', () => {
  fc.assert(fc.property(fc.integer({ min: URL_MAX - 8, max: URL_MAX }), fc.boolean(), (n, linked) => {
    const url = at(n);
    const text = linked ? `See [the menu](${url}) today.` : `See ${url} today.`;
    const r = checkLinks(text, [url]);
    assert.equal(r.text, text);
    const read = tokenize(r.text).filter((t) => t.kind !== 'text');
    assert.deepEqual(read.map((t) => t.kind), [linked ? 'link' : 'bare']);
  }));
});
