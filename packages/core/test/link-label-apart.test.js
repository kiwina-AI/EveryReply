// Taking the brackets out of an answer never joins two words: a label and the
// address beside it stay two words, and the address can still be read, matched
// against the website's own pages and linked by the renderer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import * as linkcheck from '../../../packages/core/src/answer-linkcheck.js';

const BAKERY = 'https://www.bakery.example';
const ALLOWED = [`${BAKERY}/sourdough`, `${BAKERY}/opening-hours`, `${BAKERY}/order`];
/** The last pass itself, which the module hands out so a check can drive it. */
function lastPass() {
  assert.equal(typeof linkcheck.settle, 'function', 'the last pass of the link check can be driven');
  return linkcheck.settle;
}
const pass = (text) => lastPass()(text, new Set(ALLOWED), new Map(), { left: 8 }).text;

test("a label and its address stay apart when the brackets come out", () => {
  const out = pass(`Our sourdough loaf: [Sourdough](${BAKERY}/sourdough) is baked daily.`);
  assert.ok(!/Sourdoughhttps/.test(out), `the label was fused with its address: ${out}`);
  assert.match(out, /Sourdough https:/, 'the label and the address are two words');
  assert.ok(out.includes(`${BAKERY}/sourdough`), 'the address was lost');
});

test('an address a label was fused to is still matched against the website', () => {
  const r = linkcheck.checkLinks(`See [our hours](${BAKERY}/opening-hours) and [ordering](${BAKERY}/order).`, ALLOWED);
  assert.equal(r.dropped, 0, `${r.dropped} allowed address or addresses were dropped`);
  for (const u of [`${BAKERY}/opening-hours`, `${BAKERY}/order`]) assert.ok(r.text.includes(u), `${u} was lost from the answer`);
});

test('however the label and the address are written, the address survives the last pass', () => {
  fc.assert(fc.property(
    fc.stringMatching(/^[A-Za-z]{1,12}$/),
    fc.constantFrom(...ALLOWED),
    fc.constantFrom('](', '] (', ']  (', ']\t('),
    (label, url, between) => {
      const out = pass(`Read this: [${label}${between}${url}) for more.`);
      assert.ok(out.includes(url), `the address ${url} was lost: ${out}`);
      assert.ok(!out.includes(`${label}${url}`), `the label was fused with its address: ${out}`);
    },
  ), { numRuns: 200 });
});

test('an address the website does not hold is still dropped by the last pass', () => {
  const out = pass('Try [this one](https://elsewhere.example/offer) instead.');
  assert.ok(!out.includes('elsewhere.example'), 'an address the website does not hold is dropped');
});

test('the last pass of every answer puts a space where the brackets were', () => {
  const body = readFileSync(new URL('../../../packages/core/src/answer-linkcheck.js', import.meta.url), 'utf8');
  const fn = body.slice(body.indexOf('export function settle'));
  const head = fn.slice(0, fn.indexOf('\n}'));
  assert.ok(/replace\([^)]*\]\\s\*\\\(/.test(head) && /, ' '\)/.test(head),
    'the last pass takes the brackets out without putting a space where they were');
});
