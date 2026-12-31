// A website of no more than READ_ALL_MAX pages is read whole once the pick has ranked it: a
// title that misleads the pick can no longer keep the one page that answers out of the answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { answerQuestion } from '../src/answer-pipeline.js';
import { READ_ALL_MAX, PICK_MAX } from '../src/answer-context.js';
import { bakerySite, SITE_URL } from './answer-fixtures.js';
import { pageModel } from '../src/page-model.js';

const page = (i) => `${SITE_URL}/p/${i}`;
const BODY = 'Every loaf is shaped by hand and baked in the stone oven on Main Street each morning before the shop opens.';
const html = (i, answers) => `<html lang="en"><body><h1>Page ${i}</h1><p>${BODY} ${answers ? 'The rye loaf is 14.' : `Notes about the oven, part ${i}.`} ${BODY}</p></body></html>`;
const done = (value) => ({ text: JSON.stringify(value), value, truncated: false, salvaged: false, reason: null, usage: { input: 1, output: 1 }, provider: 'compat', model: 'stub', role: 'primary', degraded: false, budgetBackup: false, primaryError: null, cost: 0 });

/** A website of n pages where only page `at` answers, and a pick that names the first PICK_MAX others. */
async function run(n, at) {
  const urls = Array.from({ length: n }, (_, i) => page(i + 1));
  const site = bakerySite({ site_index: urls.map((url) => ({ url, slug: url.split('/').pop(), title: 'Misleading title' })) });
  const reads = [];
  const calls = [];
  const model = {
    complete: async (req) => {
      calls.push(req);
      if (req.kind === 'pick') return done({ urls: urls.filter((u) => u !== page(at)).slice(0, PICK_MAX), reasoning: '' });
      const found = req.user.includes('The rye loaf is 14.');
      return done({ found, source: found ? page(at) : '', answer: found ? 'The rye loaf is 14.' : 'We do not have that detail.' });
    },
  };
  const readPage = async (u) => { reads.push(u); return { url: u, model: pageModel(html(Number(u.split('/').pop()), u === page(at)), u), rendered: false }; };
  const r = await answerQuestion({ site, question: 'How much is the rye loaf?', history: [], curated: [], documents: [], searchLimit: 400 }, { model: () => model, readPage });
  return { r, reads, calls, urls };
}

test('a small website is read whole even when the pick names every page but the one that answers', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: PICK_MAX + 1, max: READ_ALL_MAX }).chain((n) => fc.tuple(fc.constant(n), fc.integer({ min: 1, max: n }))), async ([n, at]) => {
    const { r, reads, calls, urls } = await run(n, at);
    assert.equal(r.found, true, `${n} pages, the answer on page ${at}`);
    assert.deepEqual([...reads].sort(), [...urls].sort(), 'every page is read once');
    assert.equal(calls.filter((c) => c.kind === 'pick').length, 1, 'no second pick is needed');
    const user = calls.find((c) => c.kind === 'answer').user;
    const named = urls.filter((u) => u !== page(at)).slice(0, PICK_MAX);
    for (const u of named) assert.ok(user.indexOf(`SOURCE: ${u}\n`) < user.indexOf(`SOURCE: ${page(at)}\n`), 'the pages named come first');
  }), { numRuns: 40 });
});

test('a website larger than READ_ALL_MAX is read only as far as the picks name', async () => {
  const { reads } = await run(READ_ALL_MAX + 1, READ_ALL_MAX + 1);
  assert.ok(reads.length <= 2 * PICK_MAX, `${reads.length} pages read`);
  assert.ok(reads.length < READ_ALL_MAX + 1);
});

test('property: a small website is read whole when the pick names no page at all', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: READ_ALL_MAX }).chain((n) => fc.tuple(fc.constant(n), fc.integer({ min: 1, max: n }))),
    fc.constantFrom({ urls: [] }, { urls: ['https://elsewhere.example/'] }, { urls: 'garbled' }, {}), async ([n, at], pickValue) => {
      const urls = Array.from({ length: n }, (_, i) => page(i + 1));
      const site = bakerySite({ site_index: urls.map((url) => ({ url, slug: url.split('/').pop(), title: 'Misleading title' })) });
      const reads = [];
      const model = {
        complete: async (req) => {
          if (req.kind === 'pick') return done({ ...pickValue, reasoning: '' });
          const found = req.user.includes('The rye loaf is 14.');
          return done({ found, source: found ? page(at) : '', answer: found ? 'The rye loaf is 14.' : 'We do not have that detail.' });
        },
      };
      const readPage = async (u) => { reads.push(u); return { url: u, model: pageModel(html(Number(u.split('/').pop()), u === page(at)), u), rendered: false }; };
      const r = await answerQuestion({ site, question: 'How much is the rye loaf?', history: [], curated: [], documents: [], searchLimit: 400 }, { model: () => model, readPage });
      assert.equal(r.found, true, `${n} pages, the answer on page ${at}, pick ${JSON.stringify(pickValue)}`);
      assert.deepEqual([...reads].sort(), [...urls].sort());
    }), { numRuns: 40 });
});
