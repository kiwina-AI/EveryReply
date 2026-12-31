// A spending ceiling save is whole or not at all: whichever write of the save the store
// refuses, the Limits screen reads the ceiling and the visitor cap as they were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemApp, as } from './helpers/system-app.js';
import { servicesOf } from '../src/services/index.js';

const WRITES = ['quotaSet', 'settingSet'];

for (const name of WRITES) {
  for (const nth of [1, 2]) {
    test(`the Limits save: the spend store refusing write ${nth} of ${name} leaves the ceiling and the visitor cap as they were`, async () => {
      const a = await systemApp();
      try {
        const get = async () => (await a.inject({ url: '/api/limits', headers: as(a, 'read') })).json();
        await a.inject({ method: 'PUT', url: '/api/limits', headers: as(a, 'session'),
          payload: { spend: { amount: 5, window: 'month', currency: 'usd' }, questions_per_visitor: 12 } });
        const before = await get();
        const sv = servicesOf(a.ctx);
        const real = sv.spendStore[name];
        let calls = 0;
        sv.spendStore[name] = async (...args) => {
          calls += 1;
          if (calls === nth) throw Object.assign(new Error('store down'), { code: 'ECONNRESET' });
          return real.apply(sv.spendStore, args);
        };
        const r = await a.inject({ method: 'PUT', url: '/api/limits', headers: as(a, 'session'),
          payload: { spend: { amount: 9, window: 'day', currency: 'usd' }, questions_per_visitor: 25 } });
        sv.spendStore[name] = real;
        if (calls < nth) return; // the save makes fewer such writes: nothing to refuse
        assert.equal(r.statusCode, 500);
        const after = await get();
        assert.deepEqual(after.spend, before.spend);
        assert.deepEqual(after.questions_per_visitor, before.questions_per_visitor);
      } finally { await a.close(); }
    });
  }
}
