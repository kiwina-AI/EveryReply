// The Postgres store's time stamps are valid microsecond literals whatever the
// injected clock answers, and strictly increase within one store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { PgStore } from '../src/store/pg-store.js';

const LITERAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

test('a fractional or repeated clock still gives valid, increasing microsecond stamps', () => {
  fc.assert(fc.property(fc.array(fc.double({ min: 1e12, max: 2e12, noNaN: true }), { minLength: 1, maxLength: 20 }), (times) => {
    const self = { _lastUs: -1, _now: () => 0 };
    let prev = '';
    for (const t of times.sort((a, b) => a - b)) {
      self._now = () => t;
      const s = PgStore.prototype._stamp.call(self);
      assert.match(s, LITERAL, s);
      assert.ok(s > prev, `${s} after ${prev}`);
      prev = s;
    }
  }));
});

test('a burst of more than a thousand writes in one millisecond keeps the stamps strictly increasing', () => {
  const self = { _lastUs: 0, _now: () => 1764000000000.25 };
  let prev = '';
  for (let i = 0; i < 2500; i++) {
    const s = PgStore.prototype._stamp.call(self);
    assert.match(s, LITERAL, s);
    assert.ok(s > prev, `${s} after ${prev} at write ${i}`);
    prev = s;
  }
});
