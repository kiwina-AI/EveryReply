// What a short document leaves of the drafting budget is shared among the other documents in turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { starterSections } from '../src/answer-starter.js';

const doc = (name, n, size) => ({ name, chunks: Array.from({ length: n }, (_, i) => ({ header: `h${i}`, text: 'x'.repeat(size) })) });

test('property: the documents that still have sections end within one section of each other', () => {
  fc.assert(fc.property(fc.integer({ min: 2, max: 5 }), fc.integer({ min: 1, max: 3 }), fc.integer({ min: 2000, max: 20000 }), (long, shortN, budget) => {
    const docs = [doc('short', shortN, 50), ...Array.from({ length: long }, (_, i) => doc(`d${i}`, 200, 100))];
    const out = starterSections(docs, budget);
    const counts = Array.from({ length: long }, (_, i) => out.filter((s) => s.doc === `d${i}`).length);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, JSON.stringify(counts));
  }));
});
