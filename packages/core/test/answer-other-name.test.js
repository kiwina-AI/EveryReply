// A thing the website offers under another name than the visitor's is the answer:
// the grounded answer is asked with that rule, over the page text that names the thing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerQuestion } from '../src/answer-pipeline.js';
import { bakerySite, stubModel, SITE_URL } from './answer-fixtures.js';

test('the answer is asked never to deny a thing the website offers under another name', async () => {
  const page = `${SITE_URL}/menu`;
  const line = 'In three minutes to an individual estimate for a celebration cake. To the cake planner.';
  const model = stubModel({ pick: { urls: [page], reasoning: '' }, answer: { found: true, source: page, answer: 'Our cake planner gives an estimate.' } });
  await answerQuestion({ site: bakerySite(), question: 'Do you have an online quote form?', history: [], curated: [], documents: [], searchLimit: 400 },
    { model: () => model, readPage: async (url) => ({ url, model: { text: line, actionLinks: [{ url: `${SITE_URL}/planner`, label: 'To the cake planner' }] } }) });
  const asked = model.calls.find((c) => c.req.kind === 'answer').req;
  assert.match(asked.system, /THE SAME THING UNDER ANOTHER NAME IS THE THING/);
  assert.match(asked.system, /Never say we do not have it/);
  assert.ok(asked.user.includes(line) && asked.user.includes(`To the cake planner -> ${SITE_URL}/planner`));
});
