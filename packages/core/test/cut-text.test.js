// A text cut to a length never ends inside a character written as two code units.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { cutText } from '../src/cut.js';
import { deliverAnswer } from '../src/answer.js';

test('property: a cut is a prefix no longer than the limit and never ends on half a character', () => {
  fc.assert(fc.property(fc.string({ unit: 'binary' }), fc.nat(40), (s, max) => {
    const out = cutText(s, max);
    assert.ok(s.startsWith(out) && out.length <= max && out.length >= Math.min(max, s.length) - 1);
    assert.ok(!(/[\uD800-\uDBFF]$/.test(out) && /^[\uDC00-\uDFFF]/.test(s.slice(out.length))), 'a pair was split');
  }), { numRuns: 2000 });
  assert.equal(cutText('ab\u{1F35E}', 3), 'ab');
  assert.equal(cutText('ab\u{1F35E}', 4), 'ab\u{1F35E}');
});

test('a delivered answer cut at its length keeps every character whole', () => {
  const long = 'Bread \u{1F35E} '.repeat(10000);
  const d = deliverAnswer(long, { allowed: [], failed: [], grounds: '', citable: [], source: null, found: true, notFound: null, cutOff: null });
  assert.ok(d.answer.length > 0);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(d.answer), 'no lone half of a character');
});

test('property: an answer cut to make room for its cut-off note keeps every character whole', () => {
  const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  fc.assert(fc.property(fc.nat(3), fc.integer({ min: 1, max: 40 }), (pad, noteLen) => {
    const long = 'a'.repeat(pad) + '\u{1F35E}'.repeat(40000);
    const d = deliverAnswer(long, { allowed: [], failed: [], grounds: '', citable: [], source: null, found: true,
      notFound: null, cutOff: 'n'.repeat(noteLen), truncated: true });
    assert.ok(!lone.test(d.answer), 'no lone half of a character');
  }), { numRuns: 60 });
});
