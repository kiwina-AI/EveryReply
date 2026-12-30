import { test } from 'node:test';
import { BUILT_IN_ASSUMED } from '../src/prices.js';
import assert from 'node:assert/strict';
import { ADAPTERS } from '../src/llm-providers.js';
import { createLlm } from '../src/llm.js';
import { planLlm } from '../src/llm-config.js';
import { stubFetch, reply, cfg, makeMeter, makeStore } from './llm-fakes.js';
import { createMeter } from '../src/meter.js';

const IN = 1000, OUT = 500;
const LIST = {
  'gpt-test': { input_cost_per_token: 0.000002, output_cost_per_token: 0.000008 },
  'anthropic/m': { input_cost_per_token: 0.000003, output_cost_per_token: 0.000015 },
  'openai/m': { input_cost_per_token: 0.000002, output_cost_per_token: 0.000008 },
  'cloudflare/m': { input_cost_per_token: 0.0000001, output_cost_per_token: 0.0000002 },
  'compat/m': { input_cost_per_token: 0.0000005, output_cost_per_token: 0.000001 },
  'deepseek/m': { input_cost_per_token: 0.0000005, output_cost_per_token: 0.000001 },
  'backup-m': { input_cost_per_token: 0.000001, output_cost_per_token: 0.000001 },
  'free-m': { input_cost_per_token: 0, output_cost_per_token: 0 },
  'dear-in': { input_cost_per_token: 0.00003, output_cost_per_token: 0.000001 },
  'dear-out': { input_cost_per_token: 0.000001, output_cost_per_token: 0.00006 },
  sample_spec: { input_cost_per_token: 'n/a' },
};

/** Successful reply with usage, in each provider's wire shape. */
const OK = {
  anthropic: () => reply(200, { content: [{ type: 'text', text: 'hi' }], stop_reason: 'end_turn', usage: { input_tokens: IN, output_tokens: OUT } }),
  openai: () => reply(200, { output_text: 'hi', usage: { input_tokens: IN, output_tokens: OUT } }),
  compat: () => reply(200, { choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: IN, completion_tokens: OUT } }),
  deepseek: () => reply(200, { choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: IN, completion_tokens: OUT } }),
  cloudflare: () => reply(200, { success: true, result: { response: 'hi', usage: { prompt_tokens: IN, completion_tokens: OUT } } }),
};

function setup({ config, list = LIST, store = makeStore(), handler, listFails = false }) {
  const m = makeMeter({ config, store, list, listFails });
  const f = stubFetch(handler);
  const llm = createLlm({ plan: planLlm(config), fetch: f, meter: m.meter });
  return { ...m, llm, f };
}

const close = (a, b) => Math.abs(a - b) < 1e-12;

for (const provider of Object.keys(ADAPTERS)) {
  test(` ${provider}: a stubbed call records exactly tokens times price`, async () => {
    const config = cfg({ LLM_PROVIDER: provider, LLM_MODEL: 'm', CF_ACCOUNT_ID: 'acct', LLM_BASE_URL: provider === 'compat' ? 'https://llm.example.com/v1' : null });
    const { llm, store } = setup({ config, handler: OK[provider] });
    const done = await llm.complete({ system: 'S', user: 'U' }, { scope: { tenantId: 'site-1' } });
    const p = LIST[`${provider}/m`];
    const row = store.row('global');
    assert.ok(close(row.cost, IN * p.input_cost_per_token + OUT * p.output_cost_per_token), `${row.cost}`);
    assert.equal(done.cost, row.cost, 'the call reports what it was charged');
    assert.equal(row.in, IN);
    assert.equal(row.out, OUT);
    assert.equal(row.calls, 1);
  });

  test(` ${provider}: an unpriced model is charged at the assumed price, never zero`, async () => {
    const config = cfg({ LLM_PROVIDER: provider, LLM_MODEL: 'not-listed', CF_ACCOUNT_ID: 'acct', LLM_BASE_URL: provider === 'compat' ? 'https://llm.example.com/v1' : null });
    const { llm, store } = setup({ config, handler: OK[provider] });
    await llm.complete({ system: 'S', user: 'U' }, { scope: {} });
    assert.ok(close(store.row('global').cost, (IN * 30 + OUT * 60) / 1e6));
  });
}

test('the assumed price takes input and output maxima independently and is remembered with its pair', async () => {
  const { llm, store } = setup({ config: cfg({ LLM_MODEL: 'unknown' }), handler: OK.openai });
  await llm.complete({ system: 'S', user: 'U' }, { scope: {} });
  assert.deepEqual(JSON.parse(store.settings.get('assumed_price')), { provider: 'openai', model: 'unknown', in: 30, out: 60, currency: 'USD' });
});

test('a remembered assumed price is reused only for the same provider and model', async () => {
  const store = makeStore({ settings: { assumed_price: JSON.stringify({ provider: 'openai', model: 'unknown', in: 10, out: 20, currency: 'USD' }) } });
  const a = setup({ config: cfg({ LLM_MODEL: 'unknown' }), store, listFails: true, handler: OK.openai });
  await a.llm.complete({ system: 'S', user: 'U' }, { scope: {} });
  assert.ok(close(store.row('global').cost, (IN * 10 + OUT * 20) / 1e6));
  const other = makeStore({ settings: { assumed_price: JSON.stringify({ provider: 'openai', model: 'unknown', in: 10, out: 20, currency: 'USD' }) } });
  const b = setup({ config: cfg({ LLM_MODEL: 'different' }), store: other, listFails: true, handler: OK.openai });
  const d = await b.meter.check({}, planLlm(cfg({ LLM_MODEL: 'different' })));
  assert.equal(d.assumed, true);
  assert.deepEqual(d.price, BUILT_IN_ASSUMED, 'another model falls back to the built-in price');
});

test('with no price list ever read and nothing remembered, an unpriced model is counted at the built-in price', async () => {
  const { llm, store } = setup({ config: cfg({ LLM_MODEL: 'unknown' }), listFails: true, handler: OK.openai });
  await llm.complete({ system: 'S', user: 'U' }, { scope: {} });
  assert.ok(close(store.row('global').cost, (IN * BUILT_IN_ASSUMED.in + OUT * BUILT_IN_ASSUMED.out) / 1e6));
});

test('no price under an operator-chosen ceiling refuses before any call (reason no_price)', async () => {
  const { llm, f } = setup({ config: cfg({ LLM_MODEL: 'unknown', SPEND_LIMIT: 5 }), handler: OK.openai });
  await assert.rejects(llm.complete({ system: 'S', user: 'U' }, { scope: {} }), (e) => e.code === 'quota_exceeded' && e.reason === 'no_price');
  assert.equal(f.calls.length, 0);
});

test('a model priced at zero is priced, not unpriced', async () => {
  const { llm, store } = setup({ config: cfg({ LLM_MODEL: 'free-m', SPEND_LIMIT: 5 }), handler: OK.openai });
  await llm.complete({ system: 'S', user: 'U' }, { scope: {} });
  assert.equal(store.row('global').cost, 0);
  assert.equal(store.row('global').calls, 1);
});

test('the operator rate applies to the primary only; the backup is priced by its own model', async () => {
  const config = cfg({ PRICE_PER_M_INPUT: 100, PRICE_PER_M_OUTPUT: 200, LLM_FALLBACK_PROVIDER: 'compat', LLM_FALLBACK_MODEL: 'backup-m', LLM_FALLBACK_BASE_URL: 'https://backup.example.com/v1' });
  const { llm, store } = setup({ config, handler: (u) => (u.includes('backup') ? OK.compat() : reply(503, 'down')) });
  const r = await llm.complete({ system: 'S', user: 'U' }, { scope: {} });
  assert.equal(r.provider, 'compat');
  assert.ok(close(store.row('global').cost, (IN * 1 + OUT * 1) / 1e6));
  const s2 = makeStore();
  const p = setup({ config, store: s2, handler: OK.openai });
  await p.llm.complete({ system: 'S', user: 'U' }, { scope: {} });
  assert.ok(close(s2.row('global').cost, (IN * 100 + OUT * 200) / 1e6));
});

test('a backup whose model is unpriced is charged at the primary price', async () => {
  const config = cfg({ LLM_FALLBACK_PROVIDER: 'compat', LLM_FALLBACK_MODEL: 'unlisted', LLM_FALLBACK_BASE_URL: 'https://backup.example.com/v1' });
  const { llm, store } = setup({ config, handler: (u) => (u.includes('backup') ? OK.compat() : reply(500, 'down')) });
  await llm.complete({ system: 'S', user: 'U' }, { scope: {} });
  assert.ok(close(store.row('global').cost, (IN * 2 + OUT * 8) / 1e6));
});

test('a spent budget hands the call to the backup at cost 0 with its tokens, marked budget_backup', async () => {
  const config = cfg({ SPEND_LIMIT: 1, LLM_FALLBACK_PROVIDER: 'compat', LLM_FALLBACK_MODEL: 'backup-m', LLM_FALLBACK_BASE_URL: 'https://backup.example.com/v1' });
  const { llm, store, f, now } = setup({ config, handler: (u) => (u.includes('backup') ? OK.compat() : OK.openai()) });
  await store.usageAdd('global', new Date(now()).toISOString().slice(0, 10), { cost: 1 });
  const r = await llm.complete({ system: 'S', user: 'U' }, { scope: {} });
  assert.equal(r.budgetBackup, true);
  assert.equal(r.degraded, false);
  assert.equal(f.calls.length, 1);
  const row = store.row('global');
  assert.equal(row.cost, 1);
  assert.equal(row.in, IN);
  store.settings.set('spend_backup_when_spent', 'false');
  await assert.rejects(llm.complete({ system: 'S', user: 'U' }, { scope: {} }), (e) => e.code === 'quota_exceeded' && e.reason === 'limit');
});

test('a spent budget without a backup is refused (reason limit); one call may carry usage past the limit', async () => {
  const { llm, store } = setup({ config: cfg({ SPEND_LIMIT: 0.001 }), handler: OK.openai });
  await llm.complete({ system: 'S', user: 'U' }, { scope: {} });
  assert.ok(store.row('global').cost > 0.001);
  await assert.rejects(llm.complete({ system: 'S', user: 'U' }, { scope: {} }), (e) => e.reason === 'limit');
});

test('a limit in a different currency from the price is refused (reason currency)', async () => {
  const { llm } = setup({ config: cfg({ SPEND_LIMIT: 5, SPEND_LIMIT_CURRENCY: 'GBP' }), handler: OK.openai });
  await assert.rejects(llm.complete({ system: 'S', user: 'U' }, { scope: {} }), (e) => e.reason === 'currency');
});

test('the soft default counts in the operator price currency', async () => {
  const store = makeStore({ settings: { price_in: 1, price_out: 2, price_currency: 'GBP' } });
  const { meter } = makeMeter({ store, list: LIST });
  const [g] = await meter.limitsFor({});
  assert.deepEqual([g.amount, g.currency, g.soft, g.source], [2, 'GBP', true, 'default']);
});

test('every applicable key is charged: global, the site quota and the demonstration ceiling', async () => {
  const store = makeStore({ quotas: { 'tenant:site-9': { amount: 10, window: 'month', currency: 'USD' } } });
  const config = cfg({ DEMO_SPEND_LIMIT: 3 });
  const { llm } = setup({ config, store, handler: OK.openai });
  await llm.complete({ system: 'S', user: 'U' }, { scope: { tenantId: 'site-9', demo: true } });
  for (const k of ['global', 'tenant:site-9', 'try:spend']) assert.equal(store.row(k).calls, 1, k);
  assert.ok([...store.usage.keys()].some((k) => k.startsWith('tenant:site-9\u0000') && /\u00002026-12$/.test(k)));
});

test('the demonstration ceiling is zero, never absent, when the feature is off', async () => {
  const { llm } = setup({ config: cfg({ DEMO_SPEND_LIMIT: null }), handler: OK.openai });
  await assert.rejects(llm.complete({ system: 'S', user: 'U' }, { scope: { demo: true } }), (e) => e.reason === 'limit');
});

test('the demonstration ceiling follows the stored Try limit, and is zero on a host without the Try feature', async () => {
  const store = makeStore({ settings: { try_spend_limit: '7.5' } });
  const on = makeMeter({ config: cfg({ DEMO_SPEND_LIMIT: 3, DEMO_SPEND_CURRENCY: 'eur' }), store });
  const c = (await on.meter.limitsFor({ demo: true })).find((l) => l.key === 'try:spend');
  assert.deepEqual([c.amount, c.window, c.currency, c.soft], [7.5, 'day', 'EUR', false]);
  const prices = on.prices;
  const absent = createMeter({ store, prices, config: cfg({ DEMO_SPEND_LIMIT: 3 }), now: on.now });
  const z = (await absent.limitsFor({ demo: true })).find((l) => l.key === 'try:spend');
  assert.deepEqual([z.amount, z.window, z.currency], [0, 'day', 'USD']);
});

test('nothing is recorded when no limit applies; a model on the operator network is not assumed a price', async () => {
  const { llm, store } = setup({ config: cfg({ SPEND_LIMIT: 0 }), handler: OK.openai });
  await llm.complete({ system: 'S', user: 'U' }, { scope: {} });
  assert.equal(store.usage.size, 0);
  const local = setup({ config: cfg({ LLM_PROVIDER: 'compat', LLM_MODEL: 'llama', LLM_BASE_URL: 'http://127.0.0.1:11434/v1' }), handler: OK.compat });
  const d = await local.meter.check({}, planLlm(cfg({ LLM_PROVIDER: 'compat', LLM_MODEL: 'llama', LLM_BASE_URL: 'http://127.0.0.1:11434/v1' })));
  assert.equal(d.unmetered, true);
  assert.equal(d.assumed, false);
});

test('a store fault while recording the charge keeps the answer and calls no backup', async () => {
  const config = cfg({
    LLM_PROVIDER: 'compat', LLM_MODEL: 'm', LLM_BASE_URL: 'https://llm.example.com/v1',
    LLM_FALLBACK_PROVIDER: 'compat', LLM_FALLBACK_MODEL: 'backup-m', LLM_FALLBACK_BASE_URL: 'https://backup.example.com/v1',
  });
  const store = makeStore();
  const { meter } = makeMeter({ config, store, list: LIST });
  const failing = { ...meter, charge: async () => { throw new Error('database connection lost'); } };
  const f = stubFetch(OK.compat);
  const logged = [];
  const llm = createLlm({ plan: planLlm(config), fetch: f, meter: failing, log: { warn: (x) => logged.push(x), error: (x) => logged.push(x) } });
  const r = await llm.complete({ system: 'S', user: 'U' }, { scope: { tenantId: 'site-1' } });
  assert.equal(r.text, 'hi');
  assert.equal(r.role, 'primary');
  assert.equal(r.degraded, false);
  assert.equal(f.calls.length, 1, 'the backup is never called');
  assert.equal(llm.status.snapshot().failovers, 0);
  assert.ok(logged.some((l) => l.event === 'meter.charge-failed'));
});

test('an unpriced model on the operator own network answers under every ceiling kind, counted at no cost', async () => {
  for (const extra of [{}, { SPEND_LIMIT: 5 }]) {
    const config = cfg({ LLM_PROVIDER: 'compat', LLM_MODEL: 'local-m', LLM_BASE_URL: 'http://127.0.0.1:11434/v1', ...extra });
    const { llm, store, f } = setup({ config, handler: OK.compat });
    await llm.complete({ system: 'S', user: 'U' }, { scope: {} });
    assert.equal(f.calls.length, 1, JSON.stringify(extra));
    assert.equal(store.row('global')?.cost ?? 0, 0, JSON.stringify(extra));
  }
  const stored = makeStore();
  await stored.quotaSet('global', { amount: 1, window: 'day', currency: 'USD' });
  const config = cfg({ LLM_PROVIDER: 'compat', LLM_MODEL: 'local-m', LLM_BASE_URL: 'http://192.168.1.20:8000/v1' });
  const { llm, f } = setup({ config, store: stored, handler: OK.compat });
  await llm.complete({ system: 'S', user: 'U' }, { scope: {} });
  assert.equal(f.calls.length, 1, 'a ceiling stored on the Limits page');
});

test('under a chosen ceiling, an unpriced model is refused only when the read price list lacks it; with no list ever read it is counted at the built-in price', async () => {
  const { llm, store, f } = setup({ config: cfg({ LLM_MODEL: 'unknown', SPEND_LIMIT: 5 }), listFails: true, handler: OK.openai });
  await llm.complete({ system: 'S', user: 'U' }, { scope: {} });
  assert.equal(f.calls.length, 1);
  assert.ok(close(store.row('global').cost, (IN * BUILT_IN_ASSUMED.in + OUT * BUILT_IN_ASSUMED.out) / 1e6));
});

test('an unpriced backup off the operator network is counted at the assumed price when the primary was unmetered', async () => {
  const { meter } = makeMeter({ config: cfg({}), store: makeStore(), list: LIST });
  const decision = { limits: [{ key: 'global', window: 'day', soft: true, currency: 'USD', amount: 5 }], price: null, assumed: false, unmetered: true };
  const own = await meter.charge('compat', 'local', { input: 1e6, output: 0 }, { scope: {}, role: 'primary', decision, baseUrl: 'http://127.0.0.1:11434/v1' });
  const away = await meter.charge('openai', 'not-listed', { input: 1e6, output: 0 }, { scope: {}, role: 'backup', decision, baseUrl: 'https://api.openai.com/v1' });
  assert.equal(own.cost, 0);
  assert.ok(away.cost > 0, String(away.cost));
});

test('a backup priced in another currency than a chosen ceiling is counted at the checked price, never added across currencies', async () => {
  const { meter } = makeMeter({ config: cfg({}), store: makeStore(), list: LIST });
  const gbp = { in: 2, out: 2, currency: 'GBP' };
  const decision = { limits: [{ key: 'global', window: 'day', soft: false, currency: 'GBP', amount: 5 }], price: gbp, assumed: false, unmetered: false };
  const r = await meter.charge('openai', 'm', { input: 1e6, output: 0 }, { scope: {}, role: 'backup', decision, baseUrl: 'https://api.openai.com/v1' });
  assert.equal(r.cost, 2, 'the GBP price the check accepted');
});

test('the assumed price is written to the settings only when it changes', async () => {
  const { meter, store } = makeMeter({ config: cfg({}), store: makeStore(), list: LIST });
  let writes = 0;
  const set = store.settingSet.bind(store);
  store.settingSet = async (k, v) => { if (k === 'assumed_price') writes += 1; return set(k, v); };
  const decision = { limits: [{ key: 'global', window: 'day', soft: true, currency: 'USD', amount: 5 }], price: null, assumed: true, unmetered: false };
  for (let i = 0; i < 5; i++) await meter.charge('openai', 'not-listed', { input: 10, output: 0 }, { scope: {}, role: 'primary', decision, baseUrl: 'https://api.openai.com/v1' });
  assert.equal(writes, 1);
});

test('property: no charge is added to a ceiling in another currency, the soft default included', async () => {
  const fc = (await import('fast-check')).default;
  await fc.assert(fc.asyncProperty(fc.boolean(), fc.constantFrom('GBP', 'EUR', 'USD'), fc.integer({ min: 1, max: 1e6 }), async (soft, currency, input) => {
    const { meter } = makeMeter({ config: cfg({}), store: makeStore(), list: LIST });
    const checked = { in: 7, out: 7, currency };
    const decision = { limits: [{ key: 'global', window: 'day', soft, currency, amount: 5 }], price: checked, assumed: false, unmetered: false };
    const r = await meter.charge('openai', 'm', { input, output: 0 }, { scope: {}, role: 'backup', decision, baseUrl: 'https://api.openai.com/v1' });
    const listed = currency === 'USD' ? LIST['openai/m'].input_cost_per_token * input : 7 * input / 1e6;
    assert.ok(close(/** @type {number} */ (r.cost), listed), `${soft ? 'soft' : 'chosen'} ${currency} ceiling charged ${r.cost}`);
  }), { numRuns: 60 });
});

test('a price from any source in another currency than a ceiling is never added to it', async () => {
  for (const currency of ['EUR', 'GBP']) {
    const { meter } = makeMeter({ config: cfg({}), store: makeStore(), list: LIST });
    const decision = { limits: [{ key: 'global', window: 'day', soft: false, currency, amount: 5 }], price: { in: 9, out: 9, currency: 'USD' }, assumed: false, unmetered: true };
    const viaDecision = await meter.charge('compat', 'local', { input: 1e6, output: 0 }, { scope: {}, role: 'primary', decision, baseUrl: 'http://127.0.0.1:11434/v1' });
    assert.equal(viaDecision.cost, 0, `a USD decision price is not added to a ${currency} ceiling`);
    const viaAssumed = await meter.charge('openai', 'not-listed', { input: 1e6, output: 0 }, { scope: {}, role: 'backup', decision: { ...decision, price: null }, baseUrl: 'https://api.openai.com/v1' });
    assert.equal(viaAssumed.cost, 0, `an assumed USD price is not added to a ${currency} ceiling`);
  }
});
