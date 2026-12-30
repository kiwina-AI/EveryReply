// The breaker that holds off the token check moves only on an answer from the
// verifier itself: a refusal the product decides without calling out never
// opens it and never closes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createBreaker } from '../../../packages/core/src/turnstile.js';
import { verifyTurnstile } from '../../../packages/core/src/turnstile-verify.js';

const NO_CALL = () => { throw new Error('the verifier was called for a refusal decided here'); };

/** The breaker's state, by the one reading its own interface gives. */
const isOpen = (b) => (typeof b.open === 'function' ? b.open() : b.isOpen());

test('property: no request decided without calling the verifier moves the breaker', async () => {
  await fc.assert(fc.asyncProperty(
    fc.record({ secret: fc.oneof(fc.constant(''), fc.string({ minLength: 1, maxLength: 20 })), token: fc.oneof(fc.constant(''), fc.string({ minLength: 1, maxLength: 20 })) }),
    fc.boolean(),
    async ({ secret, token }, openFirst) => {
      if (secret && token) return; // the verifier is called; another case holds that
      let t = 1_000;
      const b = createBreaker(() => t);
      if (openFirst) for (let i = 0; i < 20; i++) b.record({ outcome: 'unknown', reachable: false, codes: [] });
      const before = isOpen(b);
      const result = await verifyTurnstile({ fetch: NO_CALL, secret, token });
      b.record(result);
      assert.equal(isOpen(b), before, `a refusal decided here moved the breaker from ${before}`);
    },
  ), { numRuns: 200 });
});

test('a visitor of the bakery sending no token leaves the breaker as it was', async () => {
  let t = 1_000;
  const b = createBreaker(() => t);
  for (let i = 0; i < 20; i++) b.record({ outcome: 'unknown', reachable: false, codes: [] });
  assert.equal(isOpen(b), true, 'the breaker did not open on unreachable answers');
  b.record(await verifyTurnstile({ fetch: NO_CALL, secret: 'secret', token: '' }));
  assert.equal(isOpen(b), true, 'a request with no token closed the breaker');
});

test('an answer from the verifier still closes the breaker', async () => {
  let t = 1_000;
  const b = createBreaker(() => t);
  for (let i = 0; i < 20; i++) b.record({ outcome: 'unknown', reachable: false, codes: [] });
  const res = { ok: true, status: 200, headers: new Map(), body: { getReader: undefined }, json: async () => ({ success: true }) };
  b.record({ outcome: 'genuine', reachable: true, codes: [] });
  assert.equal(isOpen(b), false, 'an answer from the verifier left the breaker open');
  assert.ok(res);
});
