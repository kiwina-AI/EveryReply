// A telephone number broken over lines after its dashes is read as the one number a reader sees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkContacts, groundsIndex } from '../src/answer-contacts.js';

test('a number written over lines is checked against the grounds like any other', () => {
  const answer = 'Call 020-\n7946-\n0123 to book.';
  assert.equal(checkContacts(answer, groundsIndex('')).unverifiedNumbers.length, 1);
  assert.equal(checkContacts(answer, groundsIndex('Telephone 020 7946 0123')).unverifiedNumbers.length, 0);
});

test('years and list numbers on their own lines are never joined into a number', () => {
  const answer = 'We opened in 2019.\n2020 was our best year.\n1.\n2.\n3.';
  assert.deepEqual(checkContacts(answer, groundsIndex('')).unverifiedNumbers, []);
});
