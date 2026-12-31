// The rate-limit table stays bounded, keeps counting the keys it holds, and
// sweeps at most once per tenth of the cap of new keys, and drops every expired window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Limiter } from '../src/http/ratelimit.js';
import fc from 'fast-check';

test('over the cap the table drops its oldest keys in bulk and never grows past the cap', () => {
  let t = 0;
  const l = new Limiter({ windowMs: 60_000, maxKeys: 1000, now: () => t });
  let sweeps = 0;
  const sweep = l.sweep.bind(l);
  l.sweep = (now) => { if (l.table.size > l.maxKeys) sweeps += 1; return sweep(now); };
  for (let i = 0; i < 20_000; i++) { l.hit(`k${i}`, 5); assert.ok(l.table.size <= 1001); }
  assert.ok(sweeps <= 20_000 / 100 + 1, `swept ${sweeps} times over 20,000 new keys`);
  assert.equal(l.count('k19999'), 1, 'the newest key is still counted');
  t += 61_000;
  l.hit('fresh', 5);
  assert.ok(l.table.size <= 1001);
});

test('however small the table, the key just counted is never swept: its limit still trips', () => {
  for (const maxKeys of [1, 2, 3, 5, 10]) {
    for (let others = 0; others <= maxKeys + 3; others++) {
      let t = 0;
      const l = new Limiter({ windowMs: 60_000, maxKeys, now: () => t });
      for (let k = 0; k < others; k++) { t += 1; l.hit(`other-${k}`, 100); }
      t += 1;
      assert.equal(l.hit('caller', 1), 0);
      assert.ok(l.hit('caller', 1) > 0, `maxKeys ${maxKeys}, ${others} other keys: the second request in the window is refused`);
      assert.ok(l.table.size <= maxKeys + 1);
    }
  }
});

test('a caller over its limit stays refused whatever flood of other keys fills the table', async () => {
  const fc = (await import('fast-check')).default;
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 40 }), fc.integer({ min: 1, max: 8 }), fc.integer({ min: 0, max: 200 }), fc.integer({ min: 0, max: 8 }), fc.nat(30),
    (maxKeys, limit, flood, each, overKeys) => {
      let t = 0;
      const l = new Limiter({ windowMs: 60_000, maxKeys, now: () => t });
      for (let i = 0; i <= limit; i++) l.hit('caller', limit);
      const wait = l.hit('caller', limit);
      assert.ok(wait > 0);
      // Keys at or under their own limit, then fewer over-limit keys than the cap allows.
      for (let k = 0; k < flood; k++) { t += 1; for (let i = 0; i < Math.min(each, limit) || i < 1; i++) l.hit(`k${k}`, limit); }
      for (let k = 0; k < Math.min(overKeys, maxKeys - 1); k++) { t += 1; for (let i = 0; i <= limit; i++) l.hit(`o${k}`, limit); }
      assert.ok(l.count('caller') > limit, `maxKeys ${maxKeys}, limit ${limit}: the caller's count was cleared`);
      assert.ok(l.hit('caller', limit) > 0, 'the caller is no longer refused');
      assert.ok(l.table.size <= maxKeys * 2 + 1, `the table holds ${l.table.size}`);
    }), { numRuns: 400 });
});

test('a sweep drops every expired window, wherever a clock step left it', () => {
  fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 7000 }), { minLength: 1, maxLength: 30 }), (times) => {
    let clock = 0;
    const l = new Limiter({ windowMs: 1000, maxKeys: 10, now: () => clock });
    times.forEach((t, i) => { clock = t; l.hit(`old${i}`, 1); l.hit(`old${i}`, 1); });
    clock = 6000;
    for (let i = 0; i < 11; i++) l.hit(`new${i}`, 100);
    for (const [k, w] of l.table) assert.ok(clock - w.start < 1000 || k.startsWith('new'), `${k} expired and kept`);
  }));
});

test('a table full of callers over their limit still costs a constant amount per new key', () => {
  let t = 0;
  const maxKeys = 1000;
  const l = new Limiter({ windowMs: 60_000, maxKeys, now: () => t });
  for (let i = 0; i < maxKeys; i++) { l.hit(`over${i}`, 1); l.hit(`over${i}`, 1); }
  // Every walk of the table starts an iteration of it.
  let walks = 0;
  const iterate = Map.prototype[Symbol.iterator];
  l.table[Symbol.iterator] = function () { walks += 1; return iterate.call(this); };
  for (let i = 0; i < 20_000; i++) { t += 1; l.hit(`new${i}`, 5); assert.ok(l.table.size <= maxKeys * 2 + 1); }
  assert.ok(walks <= 3 * (20_000 / (maxKeys / 10) + 1), `the table was walked ${walks} times for 20,000 new keys`);
});
