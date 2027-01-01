// An answer cut to the delivered limit is held to the voice rule again: an order to act that
// leaned on a link the cut took away does not survive without one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { deliverAnswer, ANSWER_TEXT_MAX } from '../src/answer.js';
import { checkVoice } from '../src/answer-voice.js';

const BOOK = 'https://book.bakery.example/t';
const offered = [{ label: 'Book a table', url: BOOK }];
const base = { allowed: [BOOK], offered, grounds: [], notFound: 'not found', cutOff: '', citable: [], found: true };

test('an order whose only link was cut away is not delivered alone', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 30 }), (short) => {
    const head = 'You can order online now. ';
    const tail = 'You can book a table.';
    // Under the limit as written; over it once the last order becomes its link.
    const room = ANSWER_TEXT_MAX - short - head.length - tail.length;
    const sentence = 'Our loaves are baked fresh every morning. ';
    let filler = sentence.repeat(Math.floor(room / sentence.length));
    filler += 'a'.repeat(Math.max(0, room - filler.length - 2)) + '. ';
    const text = head + filler.slice(0, room) + tail;
    assert.ok(text.length <= ANSWER_TEXT_MAX);
    const r = deliverAnswer(text, base);
    assert.ok(r.answer.length <= ANSWER_TEXT_MAX);
    assert.equal(checkVoice(r.answer, offered).text, r.answer, 'the delivered answer is settled under the voice rule');
    assert.ok(!r.answer.includes('order online now') || r.answer.includes(`](${BOOK})`), r.answer.slice(-80));
  }), { numRuns: 20 });
});

test('the trace counts a sentence the check after a cut takes out', () => {
  const head = 'You can order online now. ';
  const tail = 'You can book a table.';
  const room = ANSWER_TEXT_MAX - 5 - head.length - tail.length;
  const sentence = 'Our loaves are baked fresh every morning. ';
  let filler = sentence.repeat(Math.floor(room / sentence.length));
  filler += 'a'.repeat(Math.max(0, room - filler.length - 2)) + '. ';
  const r = deliverAnswer(head + filler.slice(0, room) + tail, base);
  assert.ok(!r.answer.includes('order online now'), 'the order that lost its link was delivered');
  assert.equal(r.trace.voice_dropped, 1);
  assert.equal(r.trace.voice_linked, 1);
});
