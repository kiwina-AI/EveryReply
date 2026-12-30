// A network that has used up its allowance of wrong API keys stays refused:
// a flood of other callers filling the limiter table cannot sweep its count away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIdentify } from '../src/auth/identify.js';
import { Limiter } from '../src/http/ratelimit.js';

test('a network at its wrong-key allowance stays refused after the limiter table is flooded', async () => {
  const limiter = new Limiter({ windowMs: 60000, maxKeys: 20 });
  let lookups = 0;
  const ctx = {
    store: { getApiKey: async () => { lookups++; return null; }, touchApiKey: async () => {} },
    config: { RATE_LIMIT_KEY_FAILURES: 3 }, limiter, activity: null, keys: { session: Buffer.alloc(32) },
  };
  const identify = createIdentify(ctx);
  const wrong = 'er_0123456789ab_' + 'A'.repeat(40);
  const req = () => ({ method: 'GET', headers: { authorization: 'Bearer ' + wrong }, erClientIp: '198.51.100.7', log: { warn() {} } });
  for (let i = 0; i < 3; i++) assert.equal(await identify(req()), null);
  assert.equal(lookups, 3);
  // Many other callers, each still under its own limit, fill the table past its cap.
  for (let i = 0; i < 200; i++) limiter.hit(`ask:203.0.113.${i % 250}:${i}`, 100);
  assert.equal(await identify(req()), null);
  assert.equal(lookups, 3, 'the flood set the network free: its next wrong key was checked again');
});
