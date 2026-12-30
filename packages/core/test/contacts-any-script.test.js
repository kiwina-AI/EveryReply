// A contact the model invented is caught however its digits are written: in
// any script with decimal digits, with any character a reader does not see
// between them, and in any compatibility form. Scripts and invisible characters
// are enumerated from Unicode itself, so a later Unicode version is covered too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkContacts, groundsIndex } from '../src/answer-contacts.js';

/** Every code point that begins a run of ten decimal digits. */
function digitScripts() {
  const out = [];
  for (let cp = 0x30; cp <= 0x1FBFF; cp++) {
    const ch = String.fromCodePoint(cp);
    if (!/\p{Nd}/u.test(ch)) continue;
    if (/\p{Nd}/u.test(String.fromCodePoint(cp - 1))) continue;
    let run = 0;
    while (run < 12 && /\p{Nd}/u.test(String.fromCodePoint(cp + run))) run += 1;
    if (run === 10) out.push(cp);
  }
  return out;
}

/** Every character a reader does not see: a format character, a control character that is not white space, or one Unicode marks ignorable. */
function invisibles() {
  const out = [];
  for (let cp = 0; cp <= 0xFFFF; cp++) {
    const ch = String.fromCodePoint(cp);
    const lineBreak = /[\s\u0085]/.test(ch);
    if (/\p{Cf}/u.test(ch) || /\p{Default_Ignorable_Code_Point}/u.test(ch) || (/\p{Cc}/u.test(ch) && !lineBreak)) out.push(ch);
  }
  return out;
}

const SCRIPTS = digitScripts();
const INVISIBLE = ['', ...invisibles()];
const GROUNDS = groundsIndex('Phone: 020-7946-0123. Write to orders@bakery.example for anything else.');

/** A number written with one script's digits, with a character between each. */
const write = (zero, digits, gap) => [...digits].map((d) => String.fromCodePoint(zero + Number(d))).join(gap);

test('the digit scripts and the invisible characters are enumerated, not listed', () => {
  assert.ok(SCRIPTS.length > 50, `${SCRIPTS.length} digit scripts found`);
  assert.ok(INVISIBLE.length > 50, `${INVISIBLE.length} invisible characters found`);
  assert.equal(SCRIPTS[0], 0x30, 'the first script is not the ASCII digits');
});

test('property: an invented number is caught in every digit script and behind every invisible character', () => {
  fc.assert(fc.property(
    fc.constantFrom(...SCRIPTS), fc.constantFrom(...INVISIBLE), fc.stringMatching(/^[1-9]\d{6}$/),
    (zero, gap, digits) => {
      fc.pre(digits !== '9460123');
      const invented = `Call ${write(zero, '03', gap)}-${write(zero, digits.slice(0, 3), gap)}-${write(zero, digits.slice(3), gap)} today.`;
      const out = checkContacts(invented, GROUNDS);
      assert.ok(out.unverifiedNumbers.length > 0, JSON.stringify(invented));
    }), { numRuns: 1500 });
});

test('property: the grounded number is kept in every digit script and behind every invisible character', () => {
  fc.assert(fc.property(fc.constantFrom(...SCRIPTS), fc.constantFrom(...INVISIBLE), (zero, gap) => {
    const grounded = `Call ${write(zero, '020', gap)}-${write(zero, '7946', gap)}-${write(zero, '0123', gap)} today.`;
    assert.deepEqual(checkContacts(grounded, GROUNDS).unverifiedNumbers, [], JSON.stringify(grounded));
  }), { numRuns: 1000 });
});

test('every digit script and every invisible character is driven at least once', () => {
  // The property above samples; this one covers the whole cross-product, which
  // is 70 scripts by 81 characters here.
  const missedInvented = [];
  const missedGrounded = [];
  for (const zero of SCRIPTS) {
    for (const gap of INVISIBLE) {
      const invented = `Call ${write(zero, '03', gap)}-${write(zero, '999', gap)}-${write(zero, '8888', gap)} today.`;
      if (checkContacts(invented, GROUNDS).unverifiedNumbers.length === 0) {
        missedInvented.push(`${zero.toString(16)} with ${JSON.stringify(gap)}`);
      }
      const grounded = `Call ${write(zero, '020', gap)}-${write(zero, '7946', gap)}-${write(zero, '0123', gap)} today.`;
      if (checkContacts(grounded, GROUNDS).unverifiedNumbers.length > 0) {
        missedGrounded.push(`${zero.toString(16)} with ${JSON.stringify(gap)}`);
      }
    }
  }
  assert.deepEqual(missedInvented.slice(0, 8), [], 'an invented number was not caught');
  assert.deepEqual(missedGrounded.slice(0, 8), [], 'a grounded number was refused');
});

test('an invisible character between the digits never hides an invented number, and never refuses a grounded address', () => {
  // The two halves of one rule: the fold must remove every character a reader
  // does not see, not only the format characters.
  const leaks = [];
  const refusals = [];
  for (const gap of INVISIBLE.filter(Boolean)) {
    const invented = `Call ${write(0x30, '03', gap)}-${write(0x30, '100', gap)}-${write(0x30, '0000', gap)} today.`;
    if (checkContacts(invented, GROUNDS).unverifiedNumbers.length === 0) leaks.push(`U+${gap.codePointAt(0).toString(16)}`);
    const address = `Write to ord${gap}ers@bakery.example`;
    if (checkContacts(address, GROUNDS).unverifiedEmails.length > 0) refusals.push(`U+${gap.codePointAt(0).toString(16)}`);
  }
  assert.deepEqual(leaks.slice(0, 10), [], 'an invented number is delivered behind an invisible character');
  assert.deepEqual(refusals.slice(0, 10), [], 'a grounded address written with an invisible character takes the answer away');
});

test('property: an invented email address is caught in every compatibility form of its letters', () => {
  const FULLWIDTH = 0xff21 - 0x41;
  const wide = (s) => [...s].map((ch) => (/[A-Za-z]/.test(ch)
    ? String.fromCodePoint(ch.codePointAt(0) + (/[a-z]/.test(ch) ? 0xff41 - 0x61 : FULLWIDTH)) : ch)).join('');
  fc.assert(fc.property(fc.stringMatching(/^[a-z]{3,8}$/), fc.constantFrom(...INVISIBLE), (local, gap) => {
    fc.pre(local !== 'orders');
    const invented = `Write to ${wide(local)}${gap}@${wide('bakery')}.${wide('example')} instead.`;
    const out = checkContacts(invented, GROUNDS);
    assert.ok(out.unverifiedEmails.length + out.unverifiedNumbers.length > 0, JSON.stringify(invented));
  }), { numRuns: 600 });
});

test('a grounded number written in another form is delivered in the form of the page', () => {
  const index = groundsIndex('Call us on 020-7946-0456.');
  const zw = String.fromCharCode(0x200b);
  for (const written of ['０２０-７９４６-０４５６', `020-7946${zw}-0456`, '020 7946 0456']) {
    const r = checkContacts(`Ring ${written} today.`, index);
    assert.deepEqual(r.unverifiedNumbers, [], written);
    assert.equal(r.text, 'Ring 020-7946-0456 today.', written);
  }
});

test('an invented number written with a tab between its digits is still caught', () => {
  const out = checkContacts(`Call ${[...'0310000000'].join('\t')} today.`, GROUNDS);
  assert.ok(out.unverifiedNumbers.length > 0);
});
