// The text the delivery path hands a visitor is never longer than the delivery
// limit, whatever the model answered and whatever note is appended to a cut-off
// answer. The texts that reach the delivered answer are found by searching the
// delivery context the module itself reads, so an option added later joins the
// subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { deliverAnswer, ANSWER_TEXT_MAX } from '../src/answer.js';

const SOURCE = readFileSync(new URL('../src/answer.js', import.meta.url), 'utf8');

/** Every option of the delivery context the module reads, by search rather than by name. */
const OPTIONS = [...new Set([...SOURCE.matchAll(/\bc\.([A-Za-z]\w*)/g)].map((m) => m[1]))].sort();

// An option whose text does not reach the delivered answer by being joined to
// another text, with the reason it does not: the refusal sentence replaces the
// answer instead of lengthening it, and is one sentence of the product's own
// strings table.
const NOT_JOINED = {
  notFound: 'the sentence delivered in place of a refused answer: it replaces the answer and is never joined to it',
};

const base = () => ({
  allowed: [], failed: [], grounds: '', citable: [], offered: [], source: '', found: true, salvaged: false,
  truncated: false, reason: null, notFound: 'none', cutOff: null,
});

test('every option of the delivery context is one this case places', () => {
  assert.ok(OPTIONS.length >= 8, `options found: ${OPTIONS.join(', ')}`);
  for (const name of OPTIONS) assert.ok(name in base() || name in NOT_JOINED, `${name} is read by the module and not placed by this case`);
});

test('an answer cut at the limit is delivered with its note, and the note is the table sentence', () => {
  const note = 'This answer was shortened.';
  const r = deliverAnswer('a'.repeat(ANSWER_TEXT_MAX + 500), { ...base(), cutOff: note });
  assert.equal(r.ok, true);
  assert.equal(r.trace.truncated, true);
  assert.ok(r.answer.endsWith(note), 'the note is delivered at the end of the answer');
  assert.ok(r.answer.length <= ANSWER_TEXT_MAX, `${r.answer.length} characters delivered`);
  assert.ok(r.answer.length > ANSWER_TEXT_MAX - note.length - 10, 'the answer still fills the limit');
});

test('property: the delivered text never passes the limit, for any answer and any note', () => {
  const lengths = fc.constantFrom(0, 1, 2, 10, ANSWER_TEXT_MAX - 2, ANSWER_TEXT_MAX - 1, ANSWER_TEXT_MAX, ANSWER_TEXT_MAX + 1, ANSWER_TEXT_MAX + 1000, ANSWER_TEXT_MAX * 2);
  let truncatedSeen = 0;
  let longNoteSeen = 0;
  fc.assert(fc.property(lengths, lengths, fc.boolean(), (textLen, noteLen, flagged) => {
    const text = 'a'.repeat(textLen);
    const note = noteLen ? `n${'o'.repeat(noteLen - 1)}` : '';
    const r = deliverAnswer(text, { ...base(), truncated: flagged, cutOff: note || null });
    if (r.trace.truncated) truncatedSeen += 1;
    if (noteLen > ANSWER_TEXT_MAX) longNoteSeen += 1;
    assert.ok(r.answer.length <= ANSWER_TEXT_MAX, `answer ${r.answer.length}, text ${textLen}, note ${noteLen}, flagged ${flagged}`);
  }), { numRuns: 400 });
  assert.ok(truncatedSeen > 0, 'no case was cut off: the property would hold on an answer that is never cut');
  assert.ok(longNoteSeen > 0, 'no note longer than the limit was tried');
});

test('property: a note longer than the limit is cut, and the answer it replaces is never delivered whole as well', () => {
  fc.assert(fc.property(fc.integer({ min: ANSWER_TEXT_MAX, max: ANSWER_TEXT_MAX * 2 }), (noteLen) => {
    const r = deliverAnswer('a'.repeat(ANSWER_TEXT_MAX + 10), { ...base(), cutOff: 'n'.repeat(noteLen) });
    assert.ok(r.answer.length <= ANSWER_TEXT_MAX, `${r.answer.length} characters delivered for a note of ${noteLen}`);
  }), { numRuns: 40 });
});
