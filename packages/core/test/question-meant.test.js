// Askings that differ only in spacing or in the punctuation closing them are
// one question to the answer pipeline: the model, the curated match and the
// document search are given the same text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { answerQuestion } from '../src/answer-pipeline.js';
import { questionMeant } from '../src/question-max.js';
import { bakerySite, stubModel, readFixture } from './answer-fixtures.js';

async function prompts(question) {
  const m = stubModel({ answer: { found: true, source: '', answer: 'x' }, items: [] });
  await answerQuestion({ site: bakerySite(), question, history: [], curated: [], documents: [], searchLimit: 400 }, { model: () => m, readPage: readFixture });
  return m.calls.map((c) => c.req.user);
}

test('"English", "English?", "English ?" and "English ??" send the same prompts', async () => {
  const base = await prompts('English');
  assert.ok(base.length > 0, 'no prompt was sent');
  for (const q of ['English?', 'English ?', 'English ??', ' English  ? ', 'English!', 'English？']) assert.deepEqual(await prompts(q), base, q);
});

test('the question meant never empties a question and is stable', () => {
  fc.assert(fc.property(fc.string({ minLength: 1 }), (s) => {
    const q = s.trim();
    fc.pre(q.length > 0);
    const m = questionMeant(q);
    assert.ok(m.length > 0);
    assert.equal(questionMeant(m), m);
    assert.equal(questionMeant(`${q} ?`), questionMeant(`${q}?`));
  }));
  assert.equal(questionMeant('?'), '?');
  assert.equal(questionMeant('Opening hours on Sunday?'), 'Opening hours on Sunday');
});
