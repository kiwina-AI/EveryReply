// Every label offered to the model, written back by the model as a link, is read as that link
// by the one tokenizer the link check and the renderer share.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { offeredLabel, linkList } from '../src/answer-context.js';
import { tokenize } from '../src/answer-tokens.js';

const URL = 'https://www.bakery.example/menu';

function readsAsLink(label) {
  const toks = tokenize(`See [${label}](${URL}) today.`).filter((k) => k.kind !== 'text');
  return toks.length === 1 && toks[0].kind === 'link' && toks[0].label === label && toks[0].target === URL;
}

test('property: an offered label, however long or whatever it holds, reads back as a link', () => {
  fc.assert(fc.property(fc.string({ unit: 'grapheme', maxLength: 400 }), (raw) => {
    const label = offeredLabel(raw);
    fc.pre(label.trim() !== '');
    assert.ok(readsAsLink(label), JSON.stringify(label));
  }), { numRuns: 500 });
});

test('a 110-character page label offered in the link list reads back as a link', () => {
  const long = 'Our seasonal menu of breads, cakes, pastries and celebration orders for every weekend and holiday of the year';
  const { offered } = linkList([{ url: URL, label: long }], [], [], 'https://www.bakery.example/');
  assert.equal(offered.length, 1);
  assert.ok(readsAsLink(offered[0].label), offered[0].label);
});
