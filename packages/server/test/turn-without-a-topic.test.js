// A visitor's turn the page pick names no page for - a thank-you, a greeting, a request to
// reply in English, a question about the assistant itself - is still answered by the model
// from the conversation. The fixed not-found sentence is only for a site with nothing to
// search: it must never stand in for a reply the model was never asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { answerApp, askAs, as } from '../../../packages/server/test/helpers/answer-app.js';
import { t } from '../../../packages/core/src/strings.js';
import { signTurn } from '../../../packages/core/src/answer-history.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Turns a visitor sends that name no topic of the website. */
const TURNS = [
  'Can you reply in English ?',
  'Thank you!',
  'Hello',
  'Are you a human?',
  'Goodbye',
];

/** The pick names no page; the answer model, when it is reached, replies from the conversation. */
const REPLY = 'Yes, we can reply in English. How can we help?';
const emptyPick = (kind) => (kind === 'pick' ? { urls: [], reasoning: 'no page covers this' }
  : { found: false, source: '', answer: REPLY });

test('a turn the pick names no page for reaches the answer model', async () => {
  const app = await answerApp({ play: emptyPick });
  try {
    const r = await askAs(app, { question: 'Can you reply in English ?' }, as(app, 'session'));
    assert.equal(r.status, 200, 'a question can be answered');
    const kinds = app.fetchImpl.modelCalls().map((c) => (String(c.body.messages[0].content).startsWith('Given a visitor') ? 'pick' : 'answer'));
    assert.ok(kinds.includes('answer'),
      `the answer model is asked even when the pick names no page; calls: ${kinds.join(', ')}`);
    assert.equal(r.body.answer, REPLY, 'the visitor receives the model\'s reply, not a fixed sentence');
  } finally { await app.close(); }
});

test('every turn that names no topic is answered by the model, not by the fixed sentence', async () => {
  for (const question of TURNS) {
    const app = await answerApp({ play: emptyPick });
    try {
      const r = await askAs(app, { question }, as(app, 'session'));
      assert.notEqual(r.body.answer, t('answer.en.not-found'),
        `a visitor who writes ${JSON.stringify(question)} is not told that no page covers it`);
      assert.equal(r.body.answer, REPLY, `the reply to ${JSON.stringify(question)} is the model's own`);
    } finally { await app.close(); }
  }
});

test('the conversation so far reaches the model when the pick names no page', async () => {
  // A follow-up resolves against the earlier turn, which the model can only read if the
  // conversation is sent: a turn answered without it is answered on the question alone.
  let sent = '';
  const app = await answerApp({
    play: (kind, body) => {
      if (kind === 'pick') return { urls: [], reasoning: '' };
      sent = String(body.messages[1].content);
      return { found: false, source: '', answer: REPLY };
    },
  });
  try {
    const earlier = { question: 'When do you open?', answer: 'We open at nine.', sources: [] };
    const history = [{ ...earlier, sig: await signTurn(app.ctx.keys.turn, app.site.id, earlier.question, earlier.answer, earlier.sources) }];
    const r = await askAs(app, { question: 'Can you reply in English ?', history }, as(app, 'session'));
    assert.equal(r.status, 200, 'a question with history can be answered');
    assert.match(sent, /We open at nine\./, 'the earlier turn is in the request the model receives');
  } finally { await app.close(); }
});

test('a site with a catalogue never answers a question without asking the model', async () => {
  const app = await answerApp({ play: emptyPick });
  try {
    const r = await askAs(app, { question: 'Thank you!' }, as(app, 'session'));
    assert.equal(r.status, 200, 'a question can be answered');
    assert.ok(app.fetchImpl.modelCalls().length >= 2,
      `a catalogued site consults the model for the answer as well as the pick; calls: ${app.fetchImpl.modelCalls().length}`);
  } finally { await app.close(); }
});

test('one place answers without the model, and it is the site with nothing to search', async () => {
  const source = await readFile(`${ROOT}packages/core/src/answer-pipeline.js`, 'utf8');
  const fixed = [...source.matchAll(/fixed\('not-found'[^)]*\)/g)].map((m) => m[0]);
  assert.equal(fixed.length, 1,
    `the fixed not-found sentence is delivered from one place only; found: ${fixed.join(' | ')}`);
  const at = source.indexOf(fixed[0]);
  const line = source.slice(source.lastIndexOf('\n', at) + 1, source.indexOf('\n', at));
  assert.match(line, /site_not_indexed/,
    'that one place is the site whose catalogue and documents hold nothing to search');
});
