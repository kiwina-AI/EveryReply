// A caller already over its limit stays over it: no number of new callers can
// push its counter out of the table and set it free. The limiter's table is
// bounded, and what it drops is an expired window or a caller under its limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { Limiter } from '../../../packages/server/src/http/ratelimit.js';

const LIMIT = 5;
/** The bakery's own visitor, whose counter must survive every flood. */
const BAKERY = 'bakery-visitor';
const limiter = (maxKeys, now = () => 1_000_000) => new Limiter({ windowMs: 60_000, maxKeys, now });

/** Count one caller past its limit. */
function pastTheLimit(l, key) {
  let wait = 0;
  for (let i = 0; i <= LIMIT; i++) wait = l.hit(key, LIMIT);
  assert.ok(wait > 0, `${key} is over its limit after ${LIMIT + 1} requests`);
  return wait;
}

test('a caller over its limit is still refused after a hundred new callers', () => {
  const l = limiter(32);
  pastTheLimit(l, BAKERY);
  for (let i = 0; i < 100; i++) l.hit(`flood-${i}`, LIMIT);
  assert.ok(l.hit(BAKERY, LIMIT) > 0, 'a flood of new callers set a caller over its limit free');
  assert.ok(l.count(BAKERY) > LIMIT, `the count of the bakery's visitor was lost: ${l.count(BAKERY)}`);
});

test('the table stays inside its cap while the flood runs', () => {
  const l = limiter(32);
  pastTheLimit(l, BAKERY);
  for (let i = 0; i < 500; i++) {
    l.hit(`flood-${i}`, LIMIT);
    assert.ok(l.table.size <= 32 + 1, `the table grew to ${l.table.size} keys, over its cap of 32`);
  }
  assert.ok(l.hit(BAKERY, LIMIT) > 0, 'a flood of five hundred callers set a caller over its limit free');
});

test('however many callers arrive, and in whatever order, the limited caller stays limited', () => {
  fc.assert(fc.property(
    fc.integer({ min: 8, max: 40 }),
    fc.array(fc.integer({ min: 0, max: 400 }), { minLength: 20, maxLength: 200 }),
    (maxKeys, flood) => {
      const l = limiter(maxKeys);
      pastTheLimit(l, BAKERY);
      for (const n of flood) l.hit(`flood-${n}`, LIMIT);
      assert.ok(l.hit(BAKERY, LIMIT) > 0, `a flood of ${flood.length} callers against a cap of ${maxKeys} set the limited caller free`);
    },
  ), { numRuns: 120 });
});

test('a caller under its limit is dropped before one over it, and an expired window before either', () => {
  let clock = 1_000_000;
  const l = limiter(4, () => clock);
  l.hit('went-quiet', LIMIT);
  clock += 61_000;
  pastTheLimit(l, BAKERY);
  l.hit('under-the-limit', LIMIT);
  for (let i = 0; i < 12; i++) l.hit(`flood-${i}`, LIMIT);
  assert.equal(l.count('went-quiet'), 0, 'an expired window is dropped');
  assert.ok(l.hit(BAKERY, LIMIT) > 0, 'the caller over its limit was dropped before the callers under theirs');
});

test('a window that has run out still starts afresh, and the caller is served again', () => {
  let clock = 1_000_000;
  const l = limiter(32, () => clock);
  pastTheLimit(l, BAKERY);
  clock += 61_000;
  assert.equal(l.hit(BAKERY, LIMIT), 0, 'a caller is served again once its window has run out');
});
