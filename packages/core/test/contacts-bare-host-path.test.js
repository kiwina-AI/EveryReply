// The digits of a web address written without a scheme or www. are part of the address, not a number.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkContacts, groundsIndex } from '../src/answer-contacts.js';

const digits = fc.stringMatching(/^[0-9]{7,12}$/);
const host = fc.constantFrom('bakery.example', 'shop.bakery.example', 'bakery-two.example');

test('property: digits in the path of a scheme-less address are never an unverified number', () => {
  fc.assert(fc.property(host, digits, (h, d) => {
    const answer = `The price list is at ${h}/files/${d} for now.`;
    assert.deepEqual(checkContacts(answer, groundsIndex('Our price list.')).unverifiedNumbers, []);
  }));
});

test('a number outside any address is still checked', () => {
  const idx = groundsIndex('Our price list.');
  assert.deepEqual(checkContacts('Call 020 7946 0123 today.', idx).unverifiedNumbers, ['020 7946 0123']);
  assert.deepEqual(checkContacts('Call 020/7946 0123 today.', idx).unverifiedNumbers.length, 1);
});
