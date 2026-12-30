// The prompt lets an answer cite a page an earlier turn cited; delivery keeps that citation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { answerQuestion } from '../src/answer-pipeline.js';
import { ANSWER_SYSTEM } from '../src/answer-prompt-text.js';
import { bakerySite, stubModel, readFixture, SITE_URL } from './answer-fixtures.js';

const pages = [`${SITE_URL}/contact`, `${SITE_URL}/menu`, `${SITE_URL}/`];

test('the prompt names an earlier turn\'s sources as citable', () => {
  assert.match(ANSWER_SYSTEM, /earlier turn's sources/);
});

test('an answer citing a page an earlier turn cited keeps the citation; a page no turn cited is refused', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom(...pages), fc.boolean(), async (page, earlier) => {
    const history = [{ question: 'Where are you?', answer: 'On Main Street.', sources: earlier ? [page] : [] }];
    const model = stubModel({ pick: { urls: [], reasoning: '' }, answer: { found: true, source: page, answer: 'On Main Street.' } });
    const r = await answerQuestion({ site: bakerySite(), question: 'Where did you find that?', history, curated: [], documents: [], searchLimit: 400 }, { model: () => model, readPage: readFixture });
    assert.deepEqual(r.sources, earlier ? [page] : []);
  }), { numRuns: 30 });
});
