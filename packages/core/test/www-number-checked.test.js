// A number written after www. that names no domain is a number a reader reads: it is checked
// against the grounds like any other. A www. address with a domain keeps its digits as its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkContacts, groundsIndex } from '../src/answer-contacts.js';

const phone = fc.tuple(fc.integer({ min: 100, max: 999 }), fc.integer({ min: 1000, max: 9999 }), fc.integer({ min: 1000, max: 9999 }))
  .map(([a, b, c]) => `0${a}-${b}-${c}`);

test('property: an ungrounded number written after www. is unverified', () => {
  fc.assert(fc.property(phone, fc.constantFrom('', '/', '/menu'), (p, tail) => {
    const c = checkContacts(`Call www.${p}${tail} today.`, groundsIndex('Open daily.'));
    assert.deepEqual(c.unverifiedNumbers.length, 1, `www.${p}${tail}`);
  }));
});

test('property: a www. address with a domain keeps its digits', () => {
  fc.assert(fc.property(phone, fc.constantFrom('bakery.example', 'shop-24.example.co'), (p, host) => {
    const c = checkContacts(`See www.${host}/${p.replace(/-/g, '')} today.`, groundsIndex('Open daily.'));
    assert.deepEqual(c.unverifiedNumbers, []);
  }));
});
