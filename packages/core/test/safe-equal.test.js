// The secret comparison: equal non-empty secrets match, anything else does not, and an
// empty or absent secret matches nothing, not even another empty one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { safeEqual } from '../src/safe-equal.js';

const ABSENT = ['', null, undefined, 0, {}, []];

test('an empty or absent secret matches nothing', () => {
  for (const a of ABSENT) for (const b of ABSENT) assert.equal(safeEqual(/** @type {any} */ (a), /** @type {any} */ (b)), false);
  fc.assert(fc.property(fc.string(), (s) => {
    for (const a of ABSENT) {
      assert.equal(safeEqual(/** @type {any} */ (a), s), false);
      assert.equal(safeEqual(s, /** @type {any} */ (a)), false);
    }
  }));
});

test('two non-empty secrets match exactly when they are the same string', () => {
  fc.assert(fc.property(fc.string({ minLength: 1 }), fc.string({ minLength: 1 }), (a, b) => {
    assert.equal(safeEqual(a, a), true);
    assert.equal(safeEqual(a, b), a === b);
    assert.equal(safeEqual(a, a + b), false);
  }));
});
