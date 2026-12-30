// Every bucket's path test is compiled once, at load: matching a request
// builds no regular expression, for the product's buckets and the Try feature's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCT_BUCKETS } from '../src/rate-buckets.js';
import { TRY_BUCKETS } from '../src/try/rate.js';

const PATHS = ['/api/tenants/a/ask', '/api/tenants/a/pass', '/api/tenants/a/upload', '/sso/x/start', '/api/tenants/a/bubble.png', '/api/tenants/a/answer-files/f', '/nothing'];

test('matching a request against the buckets builds no regular expression', () => {
  const buckets = [...PRODUCT_BUCKETS, ...TRY_BUCKETS];
  const Real = globalThis.RegExp;
  let built = 0;
  globalThis.RegExp = new Proxy(Real, { construct(t, a) { built += 1; return Reflect.construct(t, a); }, apply(t, self, a) { built += 1; return Reflect.apply(t, self, a); } });
  try {
    for (const b of buckets) for (const p of PATHS) b.match(p);
  } finally { globalThis.RegExp = Real; }
  assert.equal(built, 0);
  assert.ok(PRODUCT_BUCKETS.find((b) => b.name === 'widget').match('/api/tenants/a/bubble.png'));
  assert.ok(!PRODUCT_BUCKETS.find((b) => b.name === 'ask').match('/api/tenants/a/ask/x'));
});
