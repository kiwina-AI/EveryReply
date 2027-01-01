// Corrective retrieval: an answer over pages that do not answer is evidence that the pick
// missed, not that the website is silent. The pages not yet read are offered once more,
// and the question is answered again with the pages newly read first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { answerQuestion } from '../src/answer-pipeline.js';
import { bakerySite, readFixture, SITE_URL, PAGES } from './answer-fixtures.js';
import { READ_ALL_MAX } from '../src/answer-context.js';

const HOME = `${SITE_URL}/`, MENU = `${SITE_URL}/menu`;
const ALL = Object.keys(PAGES);
// A website larger than READ_ALL_MAX: a smaller one is read whole and never needs a second pick.
// The pages past the fixture's own answer as a page that cannot be read does.
const MORE = Array.from({ length: READ_ALL_MAX }, (_, i) => `${SITE_URL}/news-${i + 1}`);
const LISTED = [...ALL, ...MORE];
const site = () => bakerySite({ site_index: LISTED.map((url) => ({ url, slug: url.endsWith('/') ? 'home' : url.split('/').pop(), title: '' })) });
const input = () => ({ site: site(), question: 'How much is the rye loaf?', history: [], curated: [], documents: [], searchLimit: 400 });

/** A model whose picks and answers follow the scripts given, one entry per call. */
function scripted(picks, answers) {
  const calls = [];
  let p = 0, a = 0;
  const done = (value) => ({ text: JSON.stringify(value), value, truncated: false, salvaged: false, reason: null, usage: { input: 1, output: 1 }, provider: 'compat', model: 'stub', role: 'primary', degraded: false, budgetBackup: false, primaryError: null, cost: 0 });
  return {
    calls,
    complete: async (req) => {
      calls.push(req);
      if (req.kind === 'pick') return done({ urls: picks[Math.min(p++, picks.length - 1)](req), reasoning: '' });
      return done(answers[Math.min(a++, answers.length - 1)](req));
    },
  };
}
const offered = (req) => req.user.split('URLS:\n')[1].split('\n').map((l) => l.split(' - ')[0]);

test('a first answer that does not answer leads to one more pick over the pages not read, and the answer from them', async () => {
  const m = scripted(
    [() => [HOME], (req) => offered(req).filter((u) => u === MENU)],
    [() => ({ found: false, source: '', answer: 'We do not have that detail.' }), (req) => ({ found: /Rye loaf 14/.test(req.user), source: MENU, answer: 'The rye loaf is 14.' })],
  );
  const r = await answerQuestion(input(), { model: () => m, readPage: readFixture });
  const picks = m.calls.filter((c) => c.kind === 'pick');
  assert.equal(picks.length, 2);
  assert.deepEqual(offered(picks[1]).sort(), LISTED.filter((u) => u !== HOME).sort());
  const second = m.calls.filter((c) => c.kind === 'answer')[1].user;
  assert.ok(second.indexOf(`SOURCE: ${MENU}\n`) < second.indexOf(`SOURCE: ${HOME}\n`), 'the page newly read comes first');
  assert.equal(r.found, true);
  assert.deepEqual(r.sources, [MENU]);
  assert.deepEqual(r.trace.second_pick, [MENU]);
});

test('an answer that answers is never followed by a second pick', async () => {
  const m = scripted([() => [MENU]], [() => ({ found: true, source: MENU, answer: 'The rye loaf is 14.' })]);
  await answerQuestion(input(), { model: () => m, readPage: readFixture });
  assert.equal(m.calls.filter((c) => c.kind === 'pick').length, 1);
});

test('whatever the picks and the answers, at most two picks, the second never offers a page already picked, and no page is read twice', async () => {
  await fc.assert(fc.asyncProperty(
    fc.subarray(ALL), fc.subarray(ALL), fc.boolean(), fc.boolean(),
    async (first, second, found1, found2) => {
      const reads = [];
      const m = scripted([() => first, () => second], [() => ({ found: found1, source: '', answer: 'A.' }), () => ({ found: found2, source: '', answer: 'B.' })]);
      await answerQuestion(input(), { model: () => m, readPage: async (u) => { reads.push(u); return readFixture(u); } });
      const picks = m.calls.filter((c) => c.kind === 'pick');
      assert.ok(picks.length <= 2);
      assert.ok(m.calls.filter((c) => c.kind === 'answer').length <= 2);
      if (picks.length === 2) for (const u of offered(picks[1])) assert.ok(!first.includes(u));
      assert.equal(new Set(reads).size, reads.length);
      if (found1 || first.length === 0 || first.length === LISTED.length) assert.equal(picks.length, 1);
    },
  ), { numRuns: 200 });
});

test('a first pick whose pages cannot be read leads to one more pick over the pages not read, and the answer from them', async () => {
  const m = scripted(
    [() => [HOME], (req) => offered(req).filter((u) => u === MENU)],
    [(req) => ({ found: /Rye loaf 14/.test(req.user), source: MENU, answer: 'The rye loaf is 14.' })],
  );
  const readPage = async (u) => { if (u === HOME) throw Object.assign(new Error('down'), { code: 'ECONNRESET' }); return readFixture(u); };
  const r = await answerQuestion(input(), { model: () => m, readPage });
  assert.equal(m.calls.filter((c) => c.kind === 'pick').length, 2);
  assert.equal(r.found, true);
  assert.deepEqual(r.sources, [MENU]);
  const none = scripted([() => [HOME], () => []], [() => ({ found: true, source: HOME, answer: 'A.' })]);
  const n = await answerQuestion(input(), { model: () => none, readPage });
  assert.equal(n.code, 'site_unreachable');
  assert.equal(none.calls.filter((c) => c.kind === 'answer').length, 0);
});

test('a provider failing the second pick or the second answer leaves the first answer standing', async () => {
  const { LlmError } = await import('../src/llm-error.js');
  for (const failOn of ['pick', 'answer']) {
    const m = scripted(
      [() => [HOME], (req) => offered(req).filter((u) => u === MENU)],
      [() => ({ found: false, source: '', answer: 'We do not have that detail.' })],
    );
    const inner = m.complete;
    let seen = { pick: 0, answer: 0 };
    m.complete = async (req) => {
      seen[req.kind]++;
      if (req.kind === failOn && seen[req.kind] === 2) throw new LlmError('provider down', { code: 'unavailable' });
      return inner(req);
    };
    const r = await answerQuestion(input(), { model: () => m, readPage: readFixture });
    assert.equal(r.found, false, failOn);
    assert.equal(r.code, null, failOn);
    assert.ok(r.answer.length > 0, failOn);
  }
});
