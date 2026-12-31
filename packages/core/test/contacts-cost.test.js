// Reading the contact details of a text costs work in proportion to the text,
// however many web addresses it holds, and an address never counts as one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groundsIndex, checkContacts } from '../src/answer-contacts.js';
import { timed, meetsBound } from './helpers/timing.js';

const text = (n) => Array.from({ length: n }, (_, i) => `see https://www.bakery.example/menu/${i}?call=0312345${i % 10}`).join(' ');
const cost = (n) => { const s = text(n); const t = performance.now(); groundsIndex(s); checkContacts(s, groundsIndex('')); return performance.now() - t; };

test('a text four times longer in addresses costs about four times as much, never sixteen', () => {
  cost(500);
  assert.equal(meetsBound(() => {
    const small = Math.max(1, Math.min(cost(1000), cost(1000)));
    const large = Math.min(cost(4000), cost(4000));
    return large / small < 9 ? '' : `1000 addresses: ${small.toFixed(1)} ms; 4000: ${large.toFixed(1)} ms`;
  }), '');
});

test('the digits inside a web address are never read as a phone number', () => {
  const r = checkContacts(text(50), groundsIndex(''));
  assert.deepEqual(r.unverifiedNumbers, []);
  assert.deepEqual(r.unverifiedEmails, []);
});
