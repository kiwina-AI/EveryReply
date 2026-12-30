// A stored setting that cannot be read is absent: the value the product uses is
// the value the console shows, and an unreadable stored rate never leaves the
// installation with no rate at all while a rate is configured.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createPrices, validateOperatorPrice } from '../../../packages/core/src/prices.js';

const CONFIG = Object.freeze({ PRICE_PER_M_INPUT: 3, PRICE_PER_M_OUTPUT: 15, PRICE_CURRENCY: 'USD' });
const noCall = () => { throw new Error('the rate list was read for the operator rate'); };

/** The rate the product uses, with these stored settings. */
function rateUsed(stored) {
  const store = { settingGet: async (k) => stored[k] };
  return createPrices({ config: CONFIG, store, fetch: noCall }).operator();
}

/**
 * The rate the settings name: the stored pair when it reads as a rate, and the
 * rate the configuration names whenever the stored pair does not - cleared,
 * half-stored or unreadable alike, because the stored pair is an override of
 * the configuration's rate and nothing else.
 */
function rateNamed(stored) {
  const v = validateOperatorPrice(stored.price_in, stored.price_out, stored.price_currency);
  if (v.ok && v.price) return v.price;
  const e = validateOperatorPrice(CONFIG.PRICE_PER_M_INPUT, CONFIG.PRICE_PER_M_OUTPUT, CONFIG.PRICE_CURRENCY);
  return e.ok ? e.price : null;
}

const value = fc.oneof(
  fc.constant(undefined), fc.constant(null), fc.constant(''), fc.constant('   '),
  fc.constant('not a number'), fc.constant('-1'), fc.constant('1e4'), fc.constant('12.5'),
  fc.integer({ min: 0, max: 20 }).map(String), fc.constant('99999'),
);

test('property: the rate used is the rate the settings name, whatever is stored', async () => {
  await fc.assert(fc.asyncProperty(
    value, value, fc.constantFrom(undefined, 'USD', 'EUR', 'ZZZ', ''),
    async (price_in, price_out, price_currency) => {
      const stored = { price_in, price_out, price_currency };
      assert.deepEqual(await rateUsed(stored), rateNamed(stored), `stored ${JSON.stringify(stored)}`);
    },
  ), { numRuns: 400 });
});

test("the bakery's installation uses the configured rate when the stored rate cannot be read", async () => {
  const used = await rateUsed({ price_in: 'not a number', price_out: '2', price_currency: 'USD' });
  assert.deepEqual(used, { in: 3, out: 15, currency: 'USD' }, 'an unreadable stored rate left the installation with no rate');
});

test('a stored rate that reads is still the rate used', async () => {
  const used = await rateUsed({ price_in: '1', price_out: '4', price_currency: 'EUR' });
  assert.deepEqual(used, { in: 1, out: 4, currency: 'EUR' }, 'a stored rate is not used');
});
