// A contact in the grounds is recognised in the answer in any canonical form of either.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { groundsIndex, checkContacts } from '../src/answer-contacts.js';

const local = fc.array(fc.constantFrom('a', 'o', 'n', 'é', 'ü', 'ñ', 'ç'), { minLength: 1, maxLength: 10 }).map((a) => a.join(''));
const form = fc.constantFrom('NFC', 'NFD');

test('an e-mail address with accents is grounded whatever composition each side uses', () => {
  fc.assert(fc.property(local, form, form, (name, g, a) => {
    const email = `${name}@bakery.example`;
    const index = groundsIndex(`Write to ${email.normalize(g)} for orders.`);
    const r = checkContacts(`You can email ${email.normalize(a)} today.`, index);
    assert.deepEqual(r.unverifiedEmails, []);
  }));
});

test('property: an invented address in any script is unverified, never cut to a grounded suffix or missed', () => {
  const letters = fc.constantFrom('é', 'ü', 'ñ', 'ç', 'ø', 'ß', 'א', 'ש', 'ж', 'λ');
  fc.assert(fc.property(letters, form, form, fc.boolean(), (extra, g, a, lead) => {
    const index = groundsIndex(`Write to hello@bakery.example.`.normalize(g));
    const invented = lead ? `${extra}hello@bakery.example` : `hello${extra}@bakery.example`;
    const script = /\p{Script=Latin}/u.test(extra);
    const r = checkContacts(`Write to ${invented.normalize(a)}.`, index);
    // A letter of another script than the address's own, written before it, is text before the address.
    if (lead && !script) assert.deepEqual(r.unverifiedEmails, []);
    else assert.equal(r.unverifiedEmails.length, 1, `${invented} passed as grounded`);
  }));
});

test('the bakery answer naming supporté@bakery.example is unverified against hello@bakery.example', () => {
  const index = groundsIndex('Write to hello@bakery.example.');
  assert.deepEqual(checkContacts('Write to supporté@bakery.example.', index).unverifiedEmails, ['supporté@bakery.example']);
  assert.deepEqual(checkContacts('Write to xévil@bakery.example.', index).unverifiedEmails, ['xévil@bakery.example']);
  assert.deepEqual(checkContacts('כתבו לhello@bakery.example', index).unverifiedEmails, []);
});

test('property: an invisible character anywhere in a grounded address, a letter and its mark included, leaves it grounded', () => {
  const invisible = fc.constantFrom('​', '‌', '‍', '⁠', '﻿', '­');
  fc.assert(fc.property(local, form, form, fc.array(fc.tuple(fc.nat(), invisible), { minLength: 1, maxLength: 4 }), (name, g, a, inserts) => {
    const email = `${name}@bakery.example`;
    const index = groundsIndex(`Write to ${email.normalize(g)} for orders.`);
    let written = email.normalize(a);
    const cut = written.indexOf('@');
    for (const [at, ch] of inserts) { const i = at % (cut + 1); written = written.slice(0, i) + ch + written.slice(i); }
    assert.deepEqual(checkContacts(`You can email ${written} today.`, index).unverifiedEmails, []);
  }));
  const index = groundsIndex('Write to café@bakery.example.');
  assert.deepEqual(checkContacts('Write to cafe​́@bakery.example.', index).unverifiedEmails, []);
});
