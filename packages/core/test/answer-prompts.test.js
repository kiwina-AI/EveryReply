// The prompt rules, each found in the text actually sent:
// a rule that is lost from the instructions fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerQuestion } from '../src/answer-pipeline.js';
import { draftStarter } from '../src/answer-starter.js';
import { bakerySite, stubModel, readFixture, SITE_URL } from './answer-fixtures.js';

async function sent() {
  const m = stubModel({ answer: { found: true, source: '', answer: 'x' }, items: [] });
  await answerQuestion({ site: bakerySite(), question: 'q', history: [], curated: [], documents: [], searchLimit: 400 }, { model: () => m, readPage: readFixture });
  await draftStarter({ site: bakerySite() }, { model: () => m, readPage: readFixture });
  const pick = m.calls.find((c) => c.req.kind === 'pick').req.system;
  const answer = m.calls.find((c) => c.req.kind === 'answer').req.system;
  const starter = m.calls.find((c) => !c.req.kind).req.system;
  return { pick, answer, starter };
}

const RULES = [
  ['rule-1', 'answer', /Answer ONLY from the PAGE CONTENT provided, plus the CONVERSATION SO FAR/],
  ['rule-2', 'answer', /Reply in the language the VISITOR used, not the language of the pages/],
  ['rule-3', 'answer', /NEVER answer that a page exists instead of using it/],
  ['rule-4', 'answer', /A markdown link is the ONLY formatting that renders/],
  ['rule-5', 'answer', /Never let a partial list read as a complete one/],
  ['rule-6', 'pick', /prefer the page that LISTS them all/],
  ['rule-7', 'answer', /Do not merely OFFER to point them somewhere/],
  ['rule-8', 'answer', /Name the CLASS, never its members/],
  ['rule-9', 'answer', /ALWAYS when they ask for a document|you MUST give them\s+that link/],
  ['rule-10', 'pick', /Pick the home page first in that case/],
  ['rule-11', 'answer', /Write a phone number or an email address as plain text, never as a link/],
  ['rule-12', 'starter', /GIVE THE THING, do not confirm it exists/],
  ['rule-13', 'starter', /Do not answer in English, and do not translate/],
  ['rule-14', 'answer', /Be courteous and warm, as a good customer-service representative is/],
];

for (const [id, which, re] of RULES) {
  test(`${id}: the ${which} instructions carry the rule`, async () => {
    const s = await sent();
    assert.match(s[which], re);
  });
}

test('the site\'s name stands in for {siteName}; a nameless site is "this business"', async () => {
  const m = stubModel({ answer: { found: true, source: '', answer: 'x' } });
  await answerQuestion({ site: bakerySite({ name: '' }), question: 'q', history: [], curated: [], documents: [], searchLimit: 400 }, { model: () => m, readPage: readFixture });
  const sys = m.calls.find((c) => c.req.kind === 'answer').req.system;
  assert.ok(!sys.includes('{siteName}'));
  assert.match(sys, /assistant for this business\./);
  assert.ok(SITE_URL);
});
