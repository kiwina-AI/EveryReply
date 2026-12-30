// The rate the System screen shows is the rate the meter counts at, for every stored and configured rate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { systemApp, as } from './helpers/system-app.js';
import { servicesOf } from '../src/services/index.js';

const rate = fc.oneof(fc.constant(null), fc.constantFrom('0', '1', '2.5', '-1', 'abc', '20000'));
const currency = fc.oneof(fc.constant(null), fc.constantFrom('USD', 'gbp', 'EUR', 'ILS', 'XX'));

test('whatever rates are stored, the System screen shows the rate the meter counts at', async () => {
  const a = await systemApp({ env: { PRICE_PER_M_INPUT: '3', PRICE_PER_M_OUTPUT: '15', PRICE_CURRENCY: 'USD' } });
  try {
    await fc.assert(fc.asyncProperty(rate, rate, currency, async (pin, pout, cur) => {
      await a.store.patchSettings({ price_in: pin, price_out: pout, price_currency: cur });
      const shown = (await a.inject({ url: '/api/system', headers: as(a, 'read') })).json().pricing;
      const metered = await servicesOf(a.ctx).prices.operator();
      assert.deepEqual([shown.in, shown.out], [metered?.in ?? null, metered?.out ?? null], JSON.stringify({ pin, pout, cur, shown }));
      if (metered) assert.equal(shown.currency, metered.currency);
    }), { numRuns: 120 });
  } finally { await a.close(); }
});
