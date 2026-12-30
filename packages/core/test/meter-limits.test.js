import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { resolveGlobal, reconcileSpendLimit, writeConsoleCeiling, backupWhenSpent, SEEN_SETTING } from '../src/spend-limit.js';
import { periodOf, dayPeriod, monthPeriod } from '../src/spend-store.js';
import { costOf, onOwnNetwork } from '../src/meter.js';
import { readConfig, parseSetting, settingOf } from '../src/config.js';
import { makeStore, cfg } from './llm-fakes.js';

const env = (over) => readConfig({ LLM_MODEL: 'm', ...over }).config;

test('unset, blank, typo and negative SPEND_LIMIT give the soft default; only 0 removes it', () => {
  for (const v of [undefined, '', '  ', 'abc', '-5', '5usd']) {
    const g = resolveGlobal(null, env({ SPEND_LIMIT: v }), null);
    assert.deepEqual([g.amount, g.window, g.currency, g.soft, g.source], [2, 'day', 'USD', true, 'default'], String(v));
  }
  assert.equal(resolveGlobal(null, env({ SPEND_LIMIT: '0' }), null), null);
});

test('a positive SPEND_LIMIT takes its window and currency', () => {
  const g = resolveGlobal(null, env({ SPEND_LIMIT: '12.50', SPEND_LIMIT_WINDOW: 'month', SPEND_LIMIT_CURRENCY: 'eur' }), null);
  assert.deepEqual([g.amount, g.window, g.currency, g.soft, g.source], [12.5, 'month', 'EUR', false, 'environment']);
});

test('a stored global quota wins over the environment', () => {
  const g = resolveGlobal({ amount: 7, window: 'day', currency: 'GBP' }, env({ SPEND_LIMIT: '0' }), null);
  assert.deepEqual([g.amount, g.currency, g.source], [7, 'GBP', 'console']);
});

test('the first start records the file ceiling and changes nothing', async () => {
  const store = makeStore({ quotas: { global: { amount: 9, window: 'day', currency: 'USD' } } });
  assert.equal(await reconcileSpendLimit(cfg({ SPEND_LIMIT: 5 }), store), 'unchanged');
  assert.equal(store.quotas.get('global').amount, 9);
  assert.equal(store.settings.get(SEEN_SETTING), '5/day/USD');
});

test('a file edited after the last console write wins at start', async () => {
  const store = makeStore({ quotas: { global: { amount: 9, window: 'day', currency: 'USD' } }, settings: { [SEEN_SETTING]: '5/day/USD' } });
  assert.equal(await reconcileSpendLimit(cfg({ SPEND_LIMIT: 3, SPEND_LIMIT_WINDOW: 'month' }), store), 'environment');
  assert.deepEqual([store.quotas.get('global').amount, store.quotas.get('global').window], [3, 'month']);
  assert.equal(await reconcileSpendLimit(cfg({ SPEND_LIMIT: 3, SPEND_LIMIT_WINDOW: 'month' }), store), 'unchanged');
});

test('a file ceiling removed after the last console write puts the default back', async () => {
  const store = makeStore({ quotas: { global: { amount: 9, window: 'day', currency: 'USD' } }, settings: { [SEEN_SETTING]: '9/day/USD' } });
  await reconcileSpendLimit(cfg({ SPEND_LIMIT: null }), store);
  assert.equal(store.quotas.has('global'), false);
});

test('a console write returns the file values and is not undone at the next start', async () => {
  const store = makeStore({ settings: { [SEEN_SETTING]: '5/day/USD' } });
  const file = await writeConsoleCeiling(store, { amount: 8, window: 'month', currency: 'GBP' });
  assert.deepEqual(file, { SPEND_LIMIT: '8', SPEND_LIMIT_WINDOW: 'month', SPEND_LIMIT_CURRENCY: 'GBP' });
  const after = env({ SPEND_LIMIT: file.SPEND_LIMIT, SPEND_LIMIT_WINDOW: file.SPEND_LIMIT_WINDOW, SPEND_LIMIT_CURRENCY: file.SPEND_LIMIT_CURRENCY });
  assert.equal(await reconcileSpendLimit(after, store), 'unchanged');
  assert.equal(store.quotas.get('global').amount, 8);
  const cleared = await writeConsoleCeiling(store, null);
  assert.equal(await reconcileSpendLimit(env({ SPEND_LIMIT: cleared.SPEND_LIMIT }), store), 'unchanged');
});

test('property: a console ceiling survives the round trip through the settings file', async () => {
  await fc.assert(fc.asyncProperty(
    fc.double({ min: 0.01, max: 1e9, noNaN: true }), fc.constantFrom('day', 'month'), fc.constantFrom('USD', 'GBP', 'EUR'),
    async (amount, window, currency) => {
      const store = makeStore({ settings: { [SEEN_SETTING]: 'default' } });
      const file = await writeConsoleCeiling(store, { amount, window, currency });
      return (await reconcileSpendLimit(env(file), store)) === 'unchanged' && store.quotas.get('global').amount === amount;
    }), { numRuns: 100 });
});

test('spend_backup_when_spent unset means on; true or "true" is on', () => {
  assert.equal(backupWhenSpent(undefined), true);
  assert.equal(backupWhenSpent('true'), true);
  assert.equal(backupWhenSpent(false), false);
  assert.equal(backupWhenSpent('false'), false);
});

test('periods are UTC days and months', () => {
  const t = Date.UTC(2026, 0, 31, 23, 59);
  assert.equal(dayPeriod(t), '2026-01-31');
  assert.equal(monthPeriod(t), '2026-01');
  assert.equal(periodOf('month', t), '2026-01');
  assert.equal(periodOf('anything', t), '2026-01-31');
});

test('property: cost is linear in tokens and never negative', () => {
  fc.assert(fc.property(fc.nat(1e7), fc.nat(1e7), fc.double({ min: 0, max: 9999, noNaN: true }), fc.double({ min: 0, max: 9999, noNaN: true }), (i, o, pi, po) => {
    const c = costOf({ input: i, output: o }, { in: pi, out: po, currency: 'USD' });
    return c >= 0 && Math.abs(c - (i * pi + o * po) / 1e6) <= 1e-9 * Math.max(1, c);
  }));
});

test('property: concurrent increments of one counter are never lost', async () => {
  await fc.assert(fc.asyncProperty(fc.array(fc.double({ min: 0, max: 5, noNaN: true }), { minLength: 1, maxLength: 40 }), async (costs) => {
    const store = makeStore();
    await Promise.all(costs.map((c) => store.usageAdd('global', '2026-12-01', { cost: c, calls: 1 })));
    const row = await store.usageGet('global', '2026-12-01');
    return row.calls === costs.length && Math.abs(row.cost - costs.reduce((a, b) => a + b, 0)) < 1e-9;
  }), { numRuns: 50 });
});

test('the operator network is localhost, 127/8, ::1, 10/8, 192.168/16 and 172.16/12 only', () => {
  for (const u of ['http://localhost:1/v1', 'http://127.0.0.2/v1', 'http://[::1]:8/v1', 'http://10.1.2.3/v1', 'http://192.168.0.9/v1', 'http://172.20.0.1/v1']) assert.equal(onOwnNetwork(u), true, u);
  for (const u of ['https://api.example.com/v1', 'http://172.32.0.1/v1', 'http://192.0.2.1/v1', 'not a url']) assert.equal(onOwnNetwork(u), false, u);
});

test('a provider at an own-network address written in an IPv6 spelling is on the own network; names and other ranges are priced', () => {
  for (const u of ['http://[::ffff:10.0.0.1]/v1', 'http://[::ffff:192.168.1.1]/v1', 'http://[::ffff:172.16.0.9]/v1', 'http://[::ffff:127.0.0.1]/v1']) assert.equal(onOwnNetwork(u), true, u);
  for (const u of ['http://[::ffff:8.8.8.8]/v1', 'http://[fd00::1]/v1', 'http://[::ffff:100.64.0.1]/v1', 'http://llm.internal/v1']) assert.equal(onOwnNetwork(u), false, u);
});

test('property: any console ceiling, written to the settings file and read back at the next start, is the ceiling in force', async () => {
  await fc.assert(fc.asyncProperty(
    fc.record({ amount: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_000_000_000 }), fc.double({ min: 0, max: 1_000_000_000, noNaN: true, noDefaultInfinity: true }), fc.constantFrom(1e-7, 5e-324, 0.1 + 0.2)), window: fc.constantFrom('day', 'month'), currency: fc.constantFrom('USD', 'GBP', 'EUR') }),
    async (ceiling) => {
      const store = makeStore();
      const file = await writeConsoleCeiling(store, ceiling);
      const restarted = cfg(Object.fromEntries(Object.entries(file).map(([k, v]) => [k, parseSetting(settingOf(k), v).value])));
      await reconcileSpendLimit(restarted, store);
      const g = resolveGlobal(await store.quotaGet('global'), restarted, 'USD');
      assert.ok(g, `no ceiling after a restart with ${JSON.stringify(ceiling)}`);
      assert.equal(g.amount, ceiling.amount);
      assert.equal(g.window, ceiling.window);
    }), { numRuns: 200 });
});

test('property: an operator price saved from the console reads back as the same price', async () => {
  const { planPriceSave } = await import('../../server/src/services/pricing.js');
  const { validateOperatorPrice } = await import('../src/prices.js');
  fc.assert(fc.property(fc.oneof(fc.double({ min: 0, max: 999, noNaN: true }), fc.constantFrom(1e-7, 5e-324, 0.000001)), fc.double({ min: 0, max: 999, noNaN: true }), (pin, pout) => {
    const plan = planPriceSave({ in: pin, out: pout, currency: 'USD' });
    fc.pre(plan.ok === true && plan.patch.price_in !== null);
    const back = validateOperatorPrice(plan.patch.price_in, plan.patch.price_out, plan.patch.price_currency);
    assert.ok(back.ok && back.price, JSON.stringify(plan.patch));
    assert.equal(back.price.in, pin);
    assert.equal(back.price.out, pout);
  }), { numRuns: 300 });
});
