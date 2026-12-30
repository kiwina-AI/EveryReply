import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parsePriceList, lookupPrice, lookupKeys, dearestPrice, validateOperatorPrice, createPrices, PRICE_LIST_CAP } from '../src/prices.js';
import { t } from '../src/strings.js';
import { stubFetch, reply, cfg, makeStore } from './llm-fakes.js';

test('the default price list address is kept', async () => {
  const { readConfig } = await import('../src/config.js');
  assert.equal(readConfig({}).config.PRICE_SOURCE_URL, 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json');
});

test('rows need both per-token rates finite and >= 0; per-million rounded to 6 places', () => {
  const m = parsePriceList({
    a: { input_cost_per_token: 0.0000012345678, output_cost_per_token: 0.000002 },
    b: { input_cost_per_token: -1, output_cost_per_token: 0.1 },
    c: { input_cost_per_token: 0.1 },
    d: { input_cost_per_token: 'x', output_cost_per_token: 0.1 },
    e: null,
    z: { input_cost_per_token: 0, output_cost_per_token: 0 },
  });
  assert.deepEqual([...m.keys()], ['a', 'z']);
  assert.deepEqual(m.get('a'), { in: 1.234568, out: 2, currency: 'USD' });
  assert.deepEqual(m.get('z'), { in: 0, out: 0, currency: 'USD' });
});

test('a list that is not an object is not in the expected shape', () => {
  for (const v of [null, [], 'x', 3]) assert.throws(() => parsePriceList(v), { message: t('api.pricing.lookup.list-shape') });
});

test('lookup keys in order: as given, lower-cased, provider/model, provider/lower, after the first slash', () => {
  assert.deepEqual(lookupKeys('openai', 'Org/GPT-X'), ['Org/GPT-X', 'org/gpt-x', 'openai/Org/GPT-X', 'openai/org/gpt-x', 'GPT-X']);
  const list = parsePriceList({ 'gpt-x': { input_cost_per_token: 1e-6, output_cost_per_token: 2e-6 }, 'openai/GPT-X': { input_cost_per_token: 5e-6, output_cost_per_token: 5e-6 } });
  assert.equal(lookupPrice(list, 'openai', 'GPT-X').in, 1);
  assert.equal(lookupPrice(list, 'cloudflare', '@cf/gpt-x').in, 1);
  assert.equal(lookupPrice(list, 'openai', 'other'), null);
  assert.equal(lookupPrice(null, 'openai', 'gpt-x'), null);
});

test('prototype names are ordinary keys', () => {
  const list = parsePriceList(JSON.parse('{"__proto__":{"input_cost_per_token":1e-6,"output_cost_per_token":1e-6}}'));
  assert.equal(lookupPrice(list, 'x', 'constructor'), null);
  assert.equal(lookupPrice(list, 'x', '__proto__').in, 1);
});

test('property: parsing never throws on any object and keeps only valid rows', () => {
  const rate = fc.oneof(fc.double(), fc.string(), fc.constant(null), fc.nat());
  fc.assert(fc.property(fc.dictionary(fc.string(), fc.record({ input_cost_per_token: rate, output_cost_per_token: rate }, { requiredKeys: [] })), (obj) => {
    const m = parsePriceList(obj);
    for (const p of m.values()) if (!(p.in >= 0 && p.out >= 0 && Number.isFinite(p.in) && Number.isFinite(p.out))) return false;
    return m.size <= Object.keys(obj).length;
  }));
});

test('property: the dearest price bounds every row from above', () => {
  const row = fc.record({ input_cost_per_token: fc.double({ min: 0, max: 1, noNaN: true }), output_cost_per_token: fc.double({ min: 0, max: 1, noNaN: true }) });
  fc.assert(fc.property(fc.dictionary(fc.string({ minLength: 1 }), row, { minKeys: 1 }), (obj) => {
    const m = parsePriceList(obj);
    const d = dearestPrice(m);
    return [...m.values()].every((p) => p.in <= d.in && p.out <= d.out);
  }));
});

test('operator rates are both or neither, 0 <= price < 10,000, zero allowed', () => {
  assert.deepEqual(validateOperatorPrice('', ' ', 'USD'), { ok: true, price: null });
  assert.deepEqual(validateOperatorPrice(0, 0, 'eur'), { ok: true, price: { in: 0, out: 0, currency: 'EUR' } });
  for (const [i, o] of [['1', ''], [-1, 1], [10000, 1], ['1e3', 1], ['abc', 1]]) {
    assert.deepEqual(validateOperatorPrice(i, o, 'USD'), { ok: false, error: t('api.error.pricing.invalid') }, `${i}/${o}`);
  }
  assert.equal(validateOperatorPrice(1, 1, 'ILS').ok, false);
});

test('property: an operator rate is accepted exactly when both are in range', () => {
  fc.assert(fc.property(fc.double({ noNaN: true }), fc.double({ noNaN: true }), (i, o) => {
    const ok = validateOperatorPrice(i, o, 'USD').ok;
    return ok === (i >= 0 && i < 10000 && o >= 0 && o < 10000);
  }));
});

const LIST = { m: { input_cost_per_token: 1e-6, output_cost_per_token: 1e-6 } };

test('the list is fetched at most once per PRICE_TTL_MS and concurrent readers share one download', async () => {
  let clock = 0;
  const f = stubFetch(() => reply(200, LIST));
  const p = createPrices({ fetch: f, config: cfg({ PRICE_TTL_MS: 1000 }), store: makeStore(), now: () => clock });
  await Promise.all([p.published('x', 'm', { wait: true }), p.published('x', 'm', { wait: true })]);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, 'https://prices.example.com/list.json');
  clock = 999;
  await p.list({ wait: true });
  assert.equal(f.calls.length, 1);
  clock = 1000;
  await p.list({ wait: true });
  assert.equal(f.calls.length, 2);
});

test('with no limit in force pricing never waits for the download (cache only)', async () => {
  let release;
  const f = stubFetch(() => new Promise((r) => { release = () => r(reply(200, LIST)); }));
  const p = createPrices({ fetch: f, config: cfg(), store: makeStore() });
  assert.equal(await p.published('x', 'm', { wait: false }), null);
  release();
  await p.refresh();
  assert.equal((await p.published('x', 'm', { wait: false })).in, 1);
});

test('errors use the existing sentences and keep the last good list', async () => {
  let mode = 'ok', clock = 0;
  const f = stubFetch(() => (mode === 'ok' ? reply(200, LIST) : mode === 'status' ? reply(502, 'x') : mode === 'json' ? reply(200, '{oops') : reply(200, [1])));
  const p = createPrices({ fetch: f, config: cfg({ PRICE_TTL_MS: 1 }), store: makeStore(), now: () => clock });
  await p.list({ wait: true });
  for (const [m, msg] of [['status', t('api.pricing.lookup.list-status', { status: 502 })], ['json', t('api.pricing.lookup.list-not-json')], ['shape', t('api.pricing.lookup.list-shape')]]) {
    mode = m; clock += 120_000;
    await p.list({ wait: true });
    assert.equal(p.error, msg);
    assert.equal((await p.published('x', 'm', { wait: false })).in, 1);
  }
});

test('the list is read under its cap', async () => {
  const f = stubFetch(() => new Response(new ReadableStream({
    start(c) { c.enqueue(new Uint8Array(PRICE_LIST_CAP)); c.enqueue(new Uint8Array(10)); c.close(); },
  }), { status: 200 }));
  const p = createPrices({ fetch: f, config: cfg(), store: makeStore() });
  await p.list({ wait: true });
  assert.equal(p.error, t('api.pricing.lookup.list-not-json'));
});

test('the operator rate: stored settings, else the environment', async () => {
  const p1 = createPrices({ fetch: stubFetch(() => reply(200, {})), config: cfg({ PRICE_PER_M_INPUT: 3, PRICE_PER_M_OUTPUT: 4, PRICE_CURRENCY: 'GBP' }), store: makeStore() });
  assert.deepEqual(await p1.operator(), { in: 3, out: 4, currency: 'GBP' });
  const p2 = createPrices({ fetch: stubFetch(() => reply(200, {})), config: cfg({ PRICE_PER_M_INPUT: 3, PRICE_PER_M_OUTPUT: 4 }), store: makeStore({ settings: { price_in: '0', price_out: '1', price_currency: 'EUR' } }) });
  assert.deepEqual(await p2.operator(), { in: 0, out: 1, currency: 'EUR' });
  const p3 = createPrices({ fetch: stubFetch(() => reply(200, {})), config: cfg({ PRICE_PER_M_INPUT: 3 }), store: makeStore() });
  assert.equal(await p3.operator(), null);
  // An unreadable stored rate is absent: the environment's rate is the one metered, as the console shows.
  const p4 = createPrices({ fetch: stubFetch(() => reply(200, {})), config: cfg({ PRICE_PER_M_INPUT: 3, PRICE_PER_M_OUTPUT: 4 }), store: makeStore({ settings: { price_in: 'abc', price_out: '1' } }) });
  assert.deepEqual(await p4.operator(), { in: 3, out: 4, currency: 'USD' });
});
