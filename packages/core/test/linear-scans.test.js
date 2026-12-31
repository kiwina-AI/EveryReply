// Every scan the product makes over text grows with the text, not with its
// square: a long run of non-space, the shape that makes a scan read the same
// characters again at every position, is measured at four sizes, and the time
// a character costs may not climb.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutKeys, redactedCut } from '../../../packages/core/src/text.js';
import { checkContacts, groundsIndex } from '../../../packages/core/src/answer-contacts.js';
import { ANSWER_TEXT_MAX } from '../../../packages/core/src/answer.js';
import { timed, meetsBound } from './helpers/timing.js';

const SIZES = [4_000, 8_000, 16_000, 32_000];

/** The seconds a scan takes, the fastest of three runs. */
function fastest(run) {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const at = process.hrtime.bigint();
    run();
    const took = Number(process.hrtime.bigint() - at) / 1e9;
    if (took < best) best = took;
  }
  return best;
}

/**
 * Whether the time a character costs stays within a factor of the smallest
 * size's. A scan that grows with the square of the text costs 8 times as much
 * a character at 32,000 as at 4,000, so a factor of 4 names a square without
 * naming the noise of a machine under load.
 */
function growsWithTheText(what, make, run) {
  const perCharacter = SIZES.map((n) => fastest(() => run(make(n))) / n);
  const first = Math.max(perCharacter[0], 1e-9);
  const worst = Math.max(...perCharacter.slice(1)) / first;
  assert.ok(worst < 4, `${what}: the time a character costs climbed ${worst.toFixed(1)} times between ${SIZES[0]} and ${SIZES[SIZES.length - 1]} characters`);
}

/** The shapes that make a scan read the same characters again at every position. */
const SHAPES = [
  ['a run of non-space with no space in it', (n) => 'x'.repeat(n)],
  ['a run of non-space ending in two stars', (n) => `${'x'.repeat(n - 2)}**`],
  ['a run of non-space holding two stars in the middle', (n) => `${'x'.repeat(n / 2)}**${'y'.repeat(n / 2)}`],
  ['runs of non-space separated by single spaces', (n) => 'xxxxxxxxxx '.repeat(Math.ceil(n / 11)).slice(0, n)],
];

test('the scrub of a text grows with the text, whatever the text is made of', () => {
  for (const [what, make] of SHAPES) {
    growsWithTheText(`the scrub of ${what}`, make, (text) => withoutKeys(text));
    growsWithTheText(`the cut and scrub of ${what}`, make, (text) => redactedCut(text, 1_000));
  }
});

test('the contact check of an answer grows with the answer', () => {
  for (const [what, make] of [
    ['addresses one after another', (n) => 'https://www.bakery.example/a '.repeat(Math.ceil(n / 29)).slice(0, n)],
    ['addresses and telephone numbers together', (n) => 'https://www.bakery.example/a 020 7946 0958 '.repeat(Math.ceil(n / 43)).slice(0, n)],
    ['telephone numbers one after another', (n) => '020 7946 0958 '.repeat(Math.ceil(n / 14)).slice(0, n)],
  ]) {
    growsWithTheText(`the contact check over ${what}`, make, (text) => checkContacts(text, groundsIndex('Call 020 7946 0958.')));
  }
});

test('an answer of the longest length the product delivers is scrubbed and checked in good time', () => {
  const text = `Call 020 7946 0958. ${'x'.repeat(ANSWER_TEXT_MAX - 20)}`;
  assert.equal(text.length, ANSWER_TEXT_MAX, 'the answer is not at the bound');
  assert.equal(meetsBound(() => {
    const took = timed(() => checkContacts(withoutKeys(text), groundsIndex('Call 020 7946 0958.'))) / 1000;
    return took < 1 ? '' : `an answer of ${text.length} characters took ${took.toFixed(2)} seconds`;
  }), '');
});
