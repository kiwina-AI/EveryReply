// What the contact check is given as grounds is everything the model was shown.
// The answer paths are found by searching for the one delivery function, and
// each path's prompt and grounds are compared part by part, so a path added
// later joins the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { draftStarter } from '../src/answer-starter.js';
import { answerQuestion } from '../src/answer-pipeline.js';
import { bakerySite, stubModel, readFixture, SITE_URL, PAGES } from './answer-fixtures.js';

const SRC = new URL('../src/', import.meta.url);
const FILES = readdirSync(SRC).filter((n) => n.endsWith('.js'));

/** Every module that delivers a model answer, by search rather than by name. */
function deliverers() {
  const out = [];
  for (const name of FILES) {
    if (name === 'answer.js') continue; // the delivery itself, which is given the grounds
    const text = readFileSync(new URL(name, SRC), 'utf8');
    if (/\bdeliverAnswer\(/.test(text)) out.push(name);
  }
  return out;
}

// Every module that delivers a model answer, with the entry point this case
// drives for it. A module added later fails the first case until it is driven.
const DRIVEN = {
  'answer-pipeline.js': 'answerQuestion, the question a visitor asks',
  'answer-starter.js': 'draftStarter, the starter answers drafted for an operator',
};

test('every module that delivers a model answer is driven by this case', () => {
  const found = deliverers();
  assert.ok(found.length >= 2, `modules found: ${found.join(', ')}`);
  for (const name of found) assert.ok(name in DRIVEN, `${name} delivers a model answer and this case does not drive it`);
});

const LINKED = 'https://order.example.com/bakery';
const LINK_NUMBER = '020-7946-0220';

test('a contact the model was shown in the links block is delivered, not refused', async () => {
  const site = bakerySite({ site_links: [{ text: `Order online or call ${LINK_NUMBER}`, url: LINKED }] });
  const items = [{ question: 'How do I order?', answer: `Call ${LINK_NUMBER} or order online.`, url: `${SITE_URL}/` }];
  const m = stubModel({ items });
  const r = await draftStarter({ site }, { model: () => m, readPage: readFixture });
  assert.ok(m.calls[0].req.user.includes(LINK_NUMBER), 'the model was never shown the number');
  assert.equal(Object.values(PAGES).some((html) => html.includes(LINK_NUMBER)), false, 'the number is in the page text as well');
  assert.deepEqual(r.items.map((i) => i.question), ['How do I order?'], `the pair was dropped: ${JSON.stringify(r.trace)}`);
  assert.ok(r.items[0].answer.includes(LINK_NUMBER));
  assert.equal(r.trace.contact_unverified ?? 0, 0);
});

test('a contact the model was never shown is still refused on the drafting path', async () => {
  const site = bakerySite({ site_links: [{ text: 'Order online', url: LINKED }] });
  const items = [
    { question: 'Fax?', answer: 'Fax 020-7946-0000.', url: `${SITE_URL}/contact` },
    { question: 'Call?', answer: 'Call 020-7946-0123.', url: `${SITE_URL}/contact` },
  ];
  const r = await draftStarter({ site }, { model: () => stubModel({ items }), readPage: readFixture });
  assert.deepEqual(r.items.map((i) => i.question), ['Call?'], 'an invented number was delivered');
  assert.equal(r.trace.contact_unverified, 1);
});

test('an address the links block holds is citable, and one it does not is dropped', async () => {
  const site = bakerySite({ site_links: [{ text: 'Order online', url: LINKED }] });
  const items = [{ question: 'Where do I order?', answer: `Order at [our shop](${LINKED}) or at [elsewhere](https://evil.example.net/x).`, url: `${SITE_URL}/` }];
  const r = await draftStarter({ site }, { model: () => stubModel({ items }), readPage: readFixture });
  assert.equal(r.items.length, 1);
  assert.ok(r.items[0].answer.includes(LINKED), 'the link the model was shown was dropped');
  assert.equal(r.items[0].answer.includes('evil.example.net'), false);
});

test('on the question path too, a contact the model was shown in the links block is delivered', async () => {
  const site = bakerySite({ site_links: [{ text: `Order online or call ${LINK_NUMBER}`, url: LINKED }] });
  const m = stubModel({ answer: { found: true, source: `${SITE_URL}/`, answer: `Call ${LINK_NUMBER} or order online.` } });
  const r = await answerQuestion({ site, question: 'How do I order?', history: [], curated: [], documents: [], searchLimit: 400 },
    { model: () => m, readPage: readFixture });
  const asked = m.calls.find((c) => c.req.kind === 'answer');
  assert.ok(asked && asked.req.user.includes(LINK_NUMBER), 'the model was never shown the number');
  assert.equal(r.trace.contact_unverified, false, `the answer was refused: ${JSON.stringify(r.trace)}`);
  assert.ok(r.answer.includes(LINK_NUMBER), `the number was taken out: ${r.answer}`);
});

test('on the question path a contact the model was never shown is still refused', async () => {
  const site = bakerySite({ site_links: [{ text: 'Order online', url: LINKED }] });
  const m = stubModel({ answer: { found: true, source: `${SITE_URL}/contact`, answer: 'Fax 020-7946-0000.' } });
  const r = await answerQuestion({ site, question: 'What is your fax number?', history: [], curated: [], documents: [], searchLimit: 400 },
    { model: () => m, readPage: readFixture });
  assert.equal(r.trace.contact_unverified, true, 'an invented number was delivered');
  assert.equal(r.answer.includes('020-7946-0000'), false);
});
