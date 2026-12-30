// The register of the product's copy: no contraction, the product never calls
// itself "we", and a hint is at most two sentences, over every operator-facing
// string of the table. Placeholders and visitor-facing answers are excluded:
// there the first person plural is the website speaking, not the product.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const TABLE = JSON.parse(readFileSync(new URL('../../core/strings.json', import.meta.url), 'utf8'));
const OPERATOR = /^(console|setup|signin|cli|system)\./;
const EXAMPLE = /placeholder|example/;
const AP = "['’]";

/** Every string an operator reads, excluding the examples of a website's own voice. */
const OPERATOR_STRINGS = Object.entries(TABLE)
  .filter(([k, v]) => typeof v === 'string' && OPERATOR.test(k) && !EXAMPLE.test(k));

// Strings that break the register, each listed until it is reworded.
const AWAITING_REWORDING = new Set([
  'console.overview.add-site.tag',
  'console.overview.next-steps.step-1.hint',
  'console.chat-security.status.outage.resume',
]);

test('the table holds operator-facing words to read', () => {
  assert.ok(OPERATOR_STRINGS.length > 500, `${OPERATOR_STRINGS.length} operator-facing strings`);
});

test('no word an operator reads carries a contraction', () => {
  // A possessive is not a contraction: "the visitor's browser" stands.
  const contraction = new RegExp(`\\b\\w+${AP}(?:t|re|ll|ve|m)\\b|\\b(?:it|that|there|what|who|here|he|she|let)${AP}s\\b`, 'i');
  assert.ok(contraction.test("that’s done"), 'the rule cannot see its own specimen');
  assert.equal(contraction.test('the visitor’s browser'), false, 'the rule reads a possessive as a contraction');
  const held = OPERATOR_STRINGS.filter(([k, v]) => contraction.test(v) && !AWAITING_REWORDING.has(k))
    .map(([k, v]) => `${k} = ${v.slice(0, 80)}`);
  assert.deepEqual(held, []);
});

test('the product never calls itself we', () => {
  const we = new RegExp(`\\b(?:we|us|our|ours)\\b|\\bwe${AP}(?:ll|re|ve)\\b`, 'i');
  assert.ok(we.test('we read the pages'), 'the rule cannot see its own specimen');
  assert.equal(we.test('because the username was used'), false, 'the rule reads an ordinary word as the first person plural');
  const held = OPERATOR_STRINGS.filter(([k, v]) => we.test(v) && !AWAITING_REWORDING.has(k))
    .map(([k, v]) => `${k} = ${v.slice(0, 80)}`);
  assert.deepEqual(held, []);
});

test('a hint an operator reads is at most two sentences', () => {
  const hints = OPERATOR_STRINGS.filter(([k]) => /\.(hint|help)(\.|$)/.test(k));
  assert.ok(hints.length > 20, `${hints.length} hints`);
  const long = hints.filter(([, v]) => (v.match(/[.!?](?:\s|$)/g) ?? []).length > 2)
    .map(([k, v]) => `${k} = ${v.slice(0, 90)}`);
  assert.deepEqual(long, []);
});

test('every string in the table is read by this case or excluded with a reason', () => {
  const all = Object.entries(TABLE).filter(([, v]) => typeof v === 'string');
  const operator = all.filter(([k]) => OPERATOR.test(k));
  const examples = operator.filter(([k]) => EXAMPLE.test(k));
  assert.equal(OPERATOR_STRINGS.length + examples.length, operator.length);
  assert.ok(examples.length > 0, 'no example of a website voice is excluded');
  // The rest are the visitor's own words, the website speaking through the
  // assistant, and the API's answers; the register above is not theirs.
  const visitor = all.length - operator.length;
  assert.ok(visitor > 100, `${visitor} strings outside the operator's own words`);
});
