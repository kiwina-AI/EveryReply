// The outage breaker hears only Cloudflare: a refusal decided without calling it neither opens nor closes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyTurnstile } from '../src/turnstile-verify.js';
import { createBreaker } from '../src/turnstile.js';

test('a missing token does not close an open breaker, and costs no call', async () => {
  let t = 1_000_000;
  const b = createBreaker(() => t);
  for (let i = 0; i < 3; i++) { b.record({ outcome: 'unknown', reachable: false, codes: [] }); t += 1000; }
  assert.equal(b.isOpen(), true);
  let calls = 0;
  const r = await verifyTurnstile({ fetch: async () => { calls++; throw new Error('no'); }, secret: 's', token: '' });
  b.record(r);
  assert.equal(calls, 0);
  assert.equal(b.isOpen(), true, 'a local refusal left the breaker as it was');
});
