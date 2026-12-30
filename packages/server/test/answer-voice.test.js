// The answer the visitor reads speaks as the business: it never names a page, a site or a
// source as the thing that holds the fact, and when it tells the visitor to do something
// that happens at an address the product was given, that address is in the same answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { answerApp, askAs, as } from '../../../packages/server/test/helpers/answer-app.js';
import { PAGES, SITE_URL } from '../../../packages/core/test/answer-fixtures.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CONTACT = `${SITE_URL}/contact`;
const ACTION = 'https://order.example.com/bakery';

/** A reference to the page, the site or the source as the holder of the fact. */
const THIRD_PERSON = [
  /\bthe page (mentions|says|states|lists|shows|notes)\b/i,
  /\bthe (web)?site (mentions|says|states|lists|shows|notes)\b/i,
  /\baccording to (the|our) (page|site|website)\b/i,
  /\bthe page (does not|doesn't) (mention|say|state|list)\b/i,
  /\bon (the|our) (page|website) it (says|states)\b/i,
  /\bper (the|our) (page|website)\b/i,
];

/** An order to the visitor that happens somewhere, in the product's own action words. */
const ACTIONS = [/\brequest a consultation\b/i, /\bbook a table\b/i, /\border online\b/i, /\bapply\b/i, /\bregister\b/i, /\bsign up\b/i];

const namesAPage = (answer) => THIRD_PERSON.some((r) => r.test(answer));
const ordersWithoutLink = (answer) => ACTIONS.some((r) => r.test(answer)) && !/\[[^\]]+\]\(https?:\/\/[^)]+\)/.test(answer);

async function ask(reply, question = 'How much are the sourdough loaves?') {
  const app = await answerApp({
    play: (kind) => (kind === 'pick' ? { urls: [CONTACT], reasoning: '' } : { found: true, source: CONTACT, answer: reply }),
  });
  try {
    const r = await askAs(app, { question }, as(app, 'session'));
    assert.equal(r.status, 200, 'a question can be answered');
    return r.body;
  } finally { await app.close(); }
}

test('an answer that names a page as the holder of the fact never reaches the visitor', async () => {
  const body = await ask('The page mentions a promotion of one free sourdough loaf with every dozen croissants. For a quote, call 020-7946-0123.');
  assert.ok(!namesAPage(body.answer), `the visitor was told where it was read: ${JSON.stringify(body.answer)}`);
});

test('an answer that tells the visitor to do something carries the address of the thing', async () => {
  const body = await ask('You can order the loaves yourself. Order online, or call 020-7946-0123.');
  assert.ok(!ordersWithoutLink(body.answer), `the visitor was sent looking: ${JSON.stringify(body.answer)}`);
});

test('an answer breaking both rules at once never reaches the visitor', async () => {
  const body = await ask('The site states the prices change by season; actual prices depend on the order. To buy, order online or call 020-7946-0123.');
  assert.ok(!namesAPage(body.answer) && !ordersWithoutLink(body.answer), JSON.stringify(body.answer));
});

test('a clean answer is delivered unchanged', async () => {
  const clean = `We sell the sourdough loaf for 18 shekels. [Order online](${ACTION}) or call 020-7946-0123.`;
  const body = await ask(clean);
  assert.equal(body.answer, clean, 'a clean answer passes the checks untouched');
});

test('over every phrasing of a page reference, the visitor never reads one', async () => {
  const holder = fc.constantFrom('the page', 'the site', 'the website', 'our page', 'our website');
  const verb = fc.constantFrom('mentions', 'says', 'states', 'lists', 'shows');
  await fc.assert(fc.asyncProperty(holder, verb, async (h, v) => {
    const body = await ask(`${h.charAt(0).toUpperCase()}${h.slice(1)} ${v} that the loaves are baked each morning.`);
    return !namesAPage(body.answer);
  }), { numRuns: 8 });
});

test('the rule is one check over every answer, not a sentence in a prompt', async () => {
  const src = await readFile(join(ROOT, 'packages/core/src/answer.js'), 'utf8');
  const names = await Promise.all(['answer-voice.js', 'answer-contacts.js'].map(async (f) => {
    try { return [f, await readFile(join(ROOT, 'packages/core/src', f), 'utf8')]; } catch { return [f, '']; }
  }));
  const voice = names.find(([f]) => f === 'answer-voice.js');
  assert.ok(voice[1].length > 0, 'the voice check must be a module every answer path passes through');
  assert.ok(src.includes('answer-voice.js'), 'deliverAnswer must run the voice check with the other checks');
});

test('the pages of the fixture website hold a contact page to answer from', () => {
  assert.ok(PAGES[CONTACT], 'the fixture site serves the contact page');
});
