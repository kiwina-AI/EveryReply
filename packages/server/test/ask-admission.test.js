// Visitor verification on the question route, model failures with their
// redaction, the spending ceiling, and what may reach
// a log line (never a visitor's message or a key).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t } from '../../core/src/strings.js';
import { issuePass } from '../../core/src/turnstile.js';
import { dayPeriod } from '../../core/src/spend-store.js';
import { specimens } from '../../core/test/llm-fakes.js';
import { answerApp, askAs, as, GROUNDED } from './helpers/answer-app.js';

const Q = 'How do I contact you?';
const arm = async (a) => {
  await a.store.patchSettings({ turnstile_enabled: 'true', turnstile_site_key: 'site-key-example' });
  await a.store.setSecret('turnstile_secret', 'secret-example');
};
const passFor = (a, network = '127.0.0.1', ttl = 30) => issuePass(a.ctx.keys.turnstile, a.site.id, network, ttl, Date.now());

test(' table: unverified visitors get the allowance of 3 model questions, then needs_verification; curated still served', async () => {
  const a = await answerApp();
  try {
    await arm(a);
    await a.store.addOverride(a.site.id, { question: 'Do you deliver?', answer: 'Yes.' });
    for (let i = 0; i < 3; i++) assert.equal((await askAs(a, { question: `${Q} ${i}` })).body.answer, 'Call 020-7946-0123.');
    const r = await askAs(a, { question: Q });
    assert.deepEqual(r.body, { error: t('api.error.ask.needs-verification'), code: 'needs_verification', sources: [] });
    assert.equal((await askAs(a, { question: 'Do you deliver?' })).body.answer, 'Yes.');
    const day = dayPeriod(Date.now());
    assert.equal((await a.store.getUsage('turnstile:admitted', day)).calls, 3);
    assert.equal((await a.store.getUsage('turnstile:refused', day)).calls, 1);
  } finally { await a.close(); }
});

test('admission table: a valid pass admits; a stale or foreign pass sets reverify; the breaker admits; previews skip', async () => {
  const a = await answerApp();
  try {
    await arm(a);
    const cases = [
      { name: 'valid pass', body: async () => ({ pass: await passFor(a) }), want: (b) => b.answer && !b.reverify },
      { name: 'other network', body: async () => ({ pass: await passFor(a, '203.0.113.9') }), want: (b) => b.reverify === true },
      { name: 'garbage pass', body: async () => ({ pass: 'v1.1.zzz' }), want: (b) => b.reverify === true },
    ];
    for (const c of cases) assert.ok(c.want((await askAs(a, { question: Q, ...(await c.body()) })).body), c.name);
    for (let i = 0; i < 3; i++) await askAs(a, { question: Q });
    assert.equal((await askAs(a, { question: Q })).body.code, 'needs_verification');
    assert.ok((await askAs(a, { question: Q, preview: true }, as(a, 'session'))).body.answer, 'a preview is never checked');
    for (let i = 0; i < 3; i++) a.ctx.services.breaker.record({ reachable: false });
    assert.equal((await askAs(a, { question: Q })).body.answer, 'Call 020-7946-0123.', 'breaker open: admitted');
  } finally { await a.close(); }
});

test('a provider failure carries credential-shaped text to no response, log line or record', async () => {
  const keys = Object.values(specimens());
  const leak = `upstream said: ${keys.join(' ')}`;
  const a = await answerApp({ play: () => new Response(leak, { status: 500 }) });
  try {
    const v = await askAs(a, { question: Q });
    assert.deepEqual(v.body, { error: t('api.error.ask.unavailable'), code: 'llm_unavailable' });
    const s = await askAs(a, { question: Q }, as(a, 'session'));
    assert.equal(s.body.code, 'llm_unavailable');
    assert.ok(typeof s.body.detail === 'string' && s.body.detail.length > 0);
    await a.ctx.answers.settled();
    const everything = [v.raw, s.raw, a.lines.join('\n'), JSON.stringify(await a.store.listConversations(a.site.id))].join('\n');
    for (const k of keys) assert.ok(!everything.includes(k.replace(/^Bearer /, '')), 'a key specimen leaked');
  } finally { await a.close(); }
});

test('when the backup answers, the primary\'s error in the stored trace is redacted', async () => {
  const keys = Object.values(specimens());
  let n = 0;
  const a = await answerApp({
    env: { LLM_FALLBACK_PROVIDER: 'compat', LLM_FALLBACK_MODEL: 'backup-model', LLM_FALLBACK_BASE_URL: 'https://llm.example.com/v1/b' },
    play: (kind, body) => (body.model === 'stub-model' ? new Response(`bad ${keys.join(' ')} ${n++}`, { status: 503 }) : GROUNDED(kind)),
  });
  try {
    const s = await askAs(a, { question: Q }, as(a, 'session'));
    assert.equal(s.body.trace.degraded, true);
    assert.ok(s.body.trace.primary_error);
    await a.ctx.answers.settled();
    const stored = JSON.stringify(await a.store.listConversations(a.site.id)) + s.raw + a.lines.join('\n');
    for (const k of keys) assert.ok(!stored.includes(k.replace(/^Bearer /, '')), 'a key specimen leaked');
  } finally { await a.close(); }
});

test('a provider that is not configured answers llm_config; detail for staff only', async () => {
  const a = await answerApp({ env: { LLM_MODEL: '' } });
  try {
    const v = await askAs(a, { question: Q });
    assert.deepEqual(v.body, { error: t('api.error.ask.quota-exceeded'), code: 'llm_config' });
    const s = await askAs(a, { question: Q }, as(a, 'full'));
    assert.equal(s.body.code, 'llm_config');
    assert.ok(s.body.detail);
  } finally { await a.close(); }
});

test('the spending ceiling answers quota_exceeded with no model call', async () => {
  const a = await answerApp({ env: { SPEND_LIMIT: '1', PRICE_PER_M_INPUT: '1', PRICE_PER_M_OUTPUT: '1' } });
  try {
    await a.store.addUsage('global', dayPeriod(Date.now()), { cost: 5 });
    const r = await askAs(a, { question: Q });
    assert.deepEqual(r.body, { error: t('api.error.ask.quota-exceeded'), code: 'quota_exceeded' });
    assert.equal(a.fetchImpl.modelCalls().length, 0);
  } finally { await a.close(); }
});

test('no log line carries the visitor\'s question or its history', async () => {
  const a = await answerApp();
  try {
    const secretQuestion = 'my account number is 9988776655 please help';
    await askAs(a, { question: secretQuestion, session_id: 'sess-zz-1' });
    await a.ctx.answers.settled();
    const log = a.lines.join('\n');
    assert.ok(a.lines.length > 0, 'the log was captured');
    assert.ok(!log.includes('9988776655'));
    assert.ok(!log.includes('sess-zz-1'));
  } finally { await a.close(); }
});

test('a question refused before any provider is reached leaves the visitor cap untouched', async () => {
  const visitorKey = (a) => `visitor:${a.site.id}:127.0.0.1`;
  const cases = [
    { name: 'no provider configured', env: { LLM_MODEL: '' }, code: 'llm_config' },
    { name: 'spending ceiling spent', env: { SPEND_LIMIT: '1', PRICE_PER_M_INPUT: '1', PRICE_PER_M_OUTPUT: '1' }, code: 'quota_exceeded', spent: true },
  ];
  for (const c of cases) {
    const a = await answerApp({ env: c.env });
    try {
      await a.store.patchSettings({ visitor_questions_per_day: '2' });
      if (c.spent) await a.store.addUsage('global', dayPeriod(Date.now()), { cost: 5 });
      for (let i = 0; i < 4; i++) assert.equal((await askAs(a, { question: `${Q} ${i}` })).body.code, c.code, c.name);
      assert.equal((await a.store.getUsage(visitorKey(a), dayPeriod(Date.now())))?.calls ?? 0, 0, c.name);
    } finally { await a.close(); }
  }
});

test('a question that reached a provider counts against the visitor cap, answered or failed', async () => {
  for (const play of [undefined, () => new Response('down', { status: 500 })]) {
    const a = await answerApp(play ? { play } : {});
    try {
      await a.store.patchSettings({ visitor_questions_per_day: '5' });
      await askAs(a, { question: Q });
      assert.equal((await a.store.getUsage(`visitor:${a.site.id}:127.0.0.1`, dayPeriod(Date.now()))).calls, 1);
    } finally { await a.close(); }
  }
});
