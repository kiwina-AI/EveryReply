// POST /api/tenants/:id/suggest: drafts saved live, the operator's own answers
// winning, and every failure in its own body.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t } from '../../core/src/strings.js';
import { dayPeriod } from '../../core/src/spend-store.js';
import { specimens } from '../../core/test/llm-fakes.js';
import { answerApp, as } from './helpers/answer-app.js';
import { SITE_URL } from '../../core/test/answer-fixtures.js';

const draft = (a, who = 'session', id = a.site.id) => a.inject({ method: 'POST', url: `/api/tenants/${id}/suggest`, headers: as(a, who) });

test('drafts are saved as suggested; an existing question is skipped; read keys and strangers are refused', async () => {
  const a = await answerApp({
    play: () => ({ items: [
      { question: 'How do I call?', answer: 'Call 020-7946-0123.', url: `${SITE_URL}/contact` },
      { question: 'Do you deliver?', answer: 'Yes we do, call 020-7946-0123.', url: '' },
    ] }),
  });
  try {
    await a.store.addOverride(a.site.id, { question: 'do you deliver?', answer: 'Mine.' });
    assert.equal((await draft(a, 'read')).statusCode, 403);
    assert.equal((await draft(a, 'none')).statusCode, 401);
    const r = (await draft(a)).json();
    assert.equal(r.added, 1);
    assert.equal(r.overrides[0].origin, 'suggested');
    assert.equal(r.overrides[0].url, `${SITE_URL}/contact`);
    assert.equal(r.code, null);
    assert.equal(r.trace.fetched, 3);
    const all = await a.store.listOverrides(a.site.id);
    assert.equal(all.find((o) => o.question === 'do you deliver?').answer, 'Mine.');
  } finally { await a.close(); }
});

test('no page to read answers site_not_indexed with nothing saved and no model call', async () => {
  const a = await answerApp({ site: { site_index: [] } });
  try {
    const r = (await draft(a)).json();
    assert.equal(r.code, 'site_not_indexed');
    assert.equal(r.added, 0);
    assert.equal(a.fetchImpl.modelCalls().length, 0);
    assert.equal((await draft(a, 'session', '00000000-0000-4000-8000-000000000000')).statusCode, 404);
  } finally { await a.close(); }
});

test('ceiling 200, no provider 503, failure 502 with redacted text', async () => {
  const keys = Object.values(specimens());
  const a = await answerApp({ env: { SPEND_LIMIT: '1', PRICE_PER_M_INPUT: '1', PRICE_PER_M_OUTPUT: '1' }, play: () => new Response(`no ${keys.join(' ')}`, { status: 400 }) });
  try {
    const fail = await draft(a);
    assert.equal(fail.statusCode, 502);
    for (const k of keys) assert.ok(!fail.body.includes(k.replace(/^Bearer /, '')));
    await a.store.addUsage('global', dayPeriod(Date.now()), { cost: 5 });
    assert.deepEqual((await draft(a)).json(), { error: t('api.error.suggest.quota-exceeded'), code: 'quota_exceeded', added: 0 });
  } finally { await a.close(); }
  const b = await answerApp({ env: { LLM_MODEL: '' } });
  try {
    const r = await draft(b);
    assert.equal(r.statusCode, 503);
    assert.ok(r.json().error);
  } finally { await b.close(); }
});

test('a site deleted while drafting saves nothing and answers 404', async () => {
  let a;
  a = await answerApp({ play: async () => { await a.store.deleteTenant(a.site.id); return { items: [{ question: 'Q?', answer: 'A.', url: '' }] }; } });
  try {
    assert.equal((await draft(a)).statusCode, 404);
  } finally { await a.close(); }
});

test('a knowledge base document is drafted from, beside the pages and without them', async () => {
  let user = '';
  const play = (kind, body) => { if (kind === 'draft') user = body.messages.at(-1).content; return { items: [{ question: 'Do you cater weddings?', answer: 'Yes, we cater weddings.', url: '' }] }; };
  for (const site of [{}, { site_index: [] }]) {
    const a = await answerApp({ site, play });
    try {
      await a.store.addDocument(a.site.id, { name: 'catering.txt', bytes: 23, chunks: [{ header: 'Catering', text: 'Yes, we cater weddings.' }] });
      const r = (await draft(a)).json();
      assert.equal(r.code, null);
      assert.match(user, /SOURCE: document "catering\.txt"/);
      assert.equal(r.added, 1);
      assert.equal(r.overrides[0].url, null);
    } finally { await a.close(); }
  }
});
