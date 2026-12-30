// A visitor's session id is read in the one form the store keeps it: whatever the widget sends,
// the id a route compares with stored turns is the id those turns were stored under.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { sessionIdOf } from '../src/answers/visitor.js';
import { storedSessionId } from '../../core/src/store-rules.js';

test('the id a route reads is the id the store keeps, for every id sent', () => {
  const sent = fc.oneof(fc.string({ maxLength: 120 }), fc.string({ maxLength: 60 }).map((s) => `solo:${s}`));
  fc.assert(fc.property(sent, (v) => {
    assert.equal(sessionIdOf(v), storedSessionId(v));
    const read = sessionIdOf(v);
    if (read !== null) assert.equal(storedSessionId(read), read);
  }), { numRuns: 500 });
});
