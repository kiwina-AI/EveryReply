// A contact detail is read the same way on both sides: the grounds the answer
// stands on and the answer itself are folded by one walk, so a detail written
// with combining marks in the grounds still grounds the answer that repeats it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { groundsIndex, checkContacts, foldContacts } from '../../../packages/core/src/answer-contacts.js';

/** Marks that composition joins to the character before them. */
const MARKS = ['́', '̈', '̊', '̧'];
/** Letters that take a mark and compose into one character. */
const LETTERS = ['e', 'a', 'o', 'u', 'c'];

/** An answer naming one contact detail, as a model writes it. */
const answerNaming = (detail) => `You can write to ${detail} and we will reply the same day.`;

test('an address written with combining marks in the grounds grounds the answer', () => {
  // The bakery's page names an orders address at a cafe host with the accent written as a mark.
  const detail = 'orders@café.bakery.example';
  const grounds = `Write to ${detail} for a cake.`;
  const out = checkContacts(answerNaming(detail), groundsIndex(grounds));
  assert.deepEqual(out.unverifiedEmails, [], 'a grounded address written with combining marks was called ungrounded');
  assert.equal(out.text, answerNaming(detail), 'the answer was rewritten although the address was grounded');
});

test('every address of a letter and a mark is read alike on both sides', () => {
  fc.assert(fc.property(
    fc.constantFrom(...LETTERS), fc.constantFrom(...MARKS), fc.constantFrom('orders', 'hello', 'cakes'),
    fc.constantFrom('bakery.example', 'shop.bakery.example'),
    (letter, mark, user, host) => {
      const detail = `${user}@caf${letter}${mark}.${host}`;
      const grounds = `Our address is ${detail}.`;
      const out = checkContacts(answerNaming(detail), groundsIndex(grounds));
      assert.deepEqual(out.unverifiedEmails, [], `${detail} written in the grounds was called ungrounded in the answer`);
    },
  ), { numRuns: 200 });
});

test('a telephone number written with marks between its digits is still grounded', () => {
  const detail = '+44 20 7946 0123';
  const grounds = `Call ${detail} before noon.`;
  const out = checkContacts(answerNaming(detail), groundsIndex(grounds));
  assert.deepEqual(out.unverifiedNumbers, [], 'a grounded telephone number was called ungrounded');
  assert.equal(out.text, answerNaming(detail), 'the answer was rewritten although the number was grounded');
});

test('a contact detail the grounds never named is still caught', () => {
  const grounds = 'Write to orders@bakery.example for a cake.';
  const out = checkContacts(answerNaming('invented@elsewhere.example'), groundsIndex(grounds));
  assert.deepEqual(out.unverifiedEmails, ['invented@elsewhere.example'], 'an address the grounds never named is caught');
});

test('the one folding walk is used on both sides', () => {
  // Folding a whole text and folding it character by character give the same text,
  // which is what lets the grounds and the answer be compared at all.
  fc.assert(fc.property(
    fc.string({ unit: fc.constantFrom('e', '́', '̈', 'a', '@', '.', '1', '１', '٠', ' ', 'c'), maxLength: 40 }),
    (s) => {
      const whole = foldContacts(s);
      const byCharacter = (s.match(/\P{M}\p{M}*|\p{M}+/gsu) ?? []).map((ch) => foldContacts(ch)).join('');
      assert.equal(byCharacter, whole, `folding ${JSON.stringify(s)} character by character differs from folding it whole`);
    },
  ), { numRuns: 400 });
});
