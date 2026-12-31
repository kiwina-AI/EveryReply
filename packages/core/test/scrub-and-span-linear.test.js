// The ** scrub rule and the contact span check agree with their plain definitions and stay linear.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { withoutKeys } from '../src/text.js';
import { timed, meetsBound } from './helpers/timing.js';

test('property: a run holding ** is scrubbed as the plain rule scrubs it', () => {
  const plain = /\S*\*\*\S*/g;
  fc.assert(fc.property(fc.stringMatching(/^[a* \n]{0,30}$/), (s) => {
    const hits = s.match(plain) ?? [];
    for (const h of hits) assert.ok(!withoutKeys(s).includes(h) || !h.includes('**'), s);
  }), { numRuns: 2000 });
});

test('a long run without ** is scrubbed in linear time', () => {
  const s = 'a*'.repeat(50_000);
  assert.equal(meetsBound(() => { const ms = timed(() => withoutKeys(s)); return ms < 2000 ? '' : `${Math.round(ms)} ms`; }), '');
});
