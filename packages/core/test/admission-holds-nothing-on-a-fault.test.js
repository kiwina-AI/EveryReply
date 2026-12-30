// Admission holds nothing it has not granted: a store fault anywhere in the
// check frees every reservation already taken. The store calls are found by
// driving the real admission and recording them, and the kinds of admission are
// taken from the module's own declaration, so a call or a kind added later joins
// the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { admitVisitor } from '../src/admission.js';
import { PASS_KEY_SECRET } from '../src/turnstile.js';
import { makeStore } from './llm-fakes.js';

const NOW = Date.UTC(2026, 11, 1, 12);
const NET = '192.0.2.7';
const SOURCE = readFileSync(new URL('../src/admission.js', import.meta.url), 'utf8');

/** The kinds of admission the module declares. */
function kinds() {
  const m = /kind\s*:\s*((?:'[a-z]+'\s*\|\s*)*'[a-z]+')/.exec(SOURCE);
  assert.ok(m, 'the kinds of admission were not found');
  return [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1]);
}

const armedStore = () => makeStore({
  settings: { turnstile_enabled: 'true', turnstile_site_key: 'site-key', visitor_questions_per_day: '5' },
  secrets: { turnstile_secret: 'secret', [PASS_KEY_SECRET]: 'pass-key' },
});
const deps = (store) => ({ store, breaker: { isOpen: () => false }, now: () => NOW });
const input = (kind) => ({ kind, siteId: 'site-1', network: NET });

/** Every reservation the store holds. @param {{usage:Map<string,{calls:number}>}} store */
const heldRows = (store) => [...store.usage].filter(([, v]) => v.calls !== 0).map(([k, v]) => `${k.replace('\u0000', ' ')}=${v.calls}`);

/**
 * The store with its calls counted, and the nth call of any method refused.
 * @param {any} real @param {number} fault the call to refuse, or -1 for none
 * @param {string[]} seen the methods called, in order
 */
function watched(real, fault, seen) {
  return new Proxy(real, {
    get(target, prop) {
      const v = target[prop];
      if (typeof v !== 'function' || prop === 'row') return v;
      return async (...args) => {
        seen.push(String(prop));
        if (seen.length - 1 === fault) throw new Error(`the store refuses ${String(prop)} (call ${fault})`);
        return v.apply(target, args);
      };
    },
  });
}

for (const kind of kinds()) {
  test(`a store fault at any point of a ${kind} admission leaves no reservation held`, async () => {
    const order = [];
    const clean = armedStore();
    await admitVisitor(input(kind), deps(watched(clean, -1, order)));
    assert.ok(order.length >= 4, `the admission made ${order.length} store calls`);
    assert.ok(order.indexOf('usageAdd') >= 0 && order.lastIndexOf('usageAdd') > order.indexOf('usageAdd'), 'no reservation is taken before a later call');

    let refused = 0;
    for (let at = 0; at < order.length; at += 1) {
      const store = armedStore();
      const seen = [];
      await assert.rejects(admitVisitor(input(kind), deps(watched(store, at, seen))), /the store refuses/, `call ${at} (${order[at]})`);
      assert.deepEqual(heldRows(store), [], `call ${at} (${order[at]}) left a reservation held`);
      refused += 1;
    }
    assert.equal(refused, order.length);
  });
}

test('an admission that is granted still holds its reservation until it is spent or released', async () => {
  const store = armedStore();
  const a = await admitVisitor(input('question'), deps(store));
  assert.equal(a.modelAllowed, true);
  assert.notDeepEqual(heldRows(store), []);
  await a.release();
  assert.deepEqual(heldRows(store), []);
});
