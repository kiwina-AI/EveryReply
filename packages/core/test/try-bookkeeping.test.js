// A write of bookkeeping never takes away what it records: a demonstration is
// built, refused or answered whatever the statistics store does. The writes are
// found by driving the real store through a fault, so a write added later joins
// the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runBuildGate } from '../src/try/gate.js';
import { recordTryEvent, refusedEvent } from '../src/try/stats.js';
import { effectiveLimits } from '../src/try/limits.js';
import { tryStore, tryConfig } from './helpers/try-store.js';

const SRC = new URL('../src/try/', import.meta.url);
const FILES = readdirSync(SRC).filter((n) => n.endsWith('.js'));

/** Every recorder of statistics the Try sources export, by search. */
function recorders() {
  const out = [];
  for (const name of FILES) {
    const text = readFileSync(new URL(name, SRC), 'utf8');
    for (const m of text.matchAll(/^export (?:async )?function (record\w+|\w*Event)/gm)) out.push({ name, fn: m[1] });
  }
  return out;
}

/** The writes a store answers, each able to fault. */
function faultingStore(real, failing) {
  return new Proxy(real, {
    get(target, prop) {
      const value = target[prop];
      if (typeof value !== 'function') return value;
      if (!failing.has(String(prop))) return value.bind(target);
      return async () => { throw new Error(`the store refuses ${String(prop)}`); };
    },
  });
}

test('every recorder of statistics is driven by this case', async () => {
  const found = recorders();
  assert.ok(found.length >= 2, `recorders found: ${found.map((r) => `${r.name}:${r.fn}`).join(', ')}`);
  const stats = await import('../src/try/stats.js');
  for (const r of found) assert.equal(typeof stats[r.fn] ?? typeof undefined, 'function', `${r.fn} is not exported by the statistics module`);
});

test('every write the statistics make can fault without the record throwing', async () => {
  const fx = await tryStore();
  try {
    const writes = ['addUsage', 'addTryLog', 'getUsage', 'setSetting', 'settingSet'];
    for (const write of writes) {
      const store = faultingStore(fx.store, new Set([write]));
      for (const ev of [{ kind: 'view' }, { kind: 'build', host: 'www.bakery.example', code: 'invalid_url' }, { kind: 'build', host: 'www.bakery.example', code: 'built', tenantId: 't' }]) {
        await assert.doesNotReject(recordTryEvent(store, ev, Date.UTC(2026, 11, 4)), `${write} with ${JSON.stringify(ev)}`);
      }
      const refusal = refusedEvent({ id: 't', name: 'Bakery' }, 'How do I order?', 'spent');
      await assert.doesNotReject(recordTryEvent(store, refusal, Date.UTC(2026, 11, 4)), `${write} with a refusal`);
    }
  } finally { await fx.close(); }
});

test('a refused demonstration still answers the visitor when every statistics write faults', async () => {
  const fx = await tryStore();
  try {
    const config = tryConfig({});
    const store = faultingStore(fx.store, new Set(['addUsage', 'addTryLog']));
    const deps = { store, config, limits: effectiveLimits(config, await fx.store.getSettings()), secret: 's3cret', now: fx.clock.now,
      siteverify: async () => new Response(JSON.stringify({ success: true, action: 'try', hostname: 'try.example.com' }), { status: 200, headers: { 'content-type': 'application/json' } }) };
    const r = await runBuildGate({ origin: null, body: { site_url: 'ftp://www.bakery.example/menu' }, clientAddress: '203.0.113.7' }, deps);
    assert.equal(r.answer.body.code, 'invalid_url', JSON.stringify(r));
    assert.equal(r.answer.status, 400);
  } finally { await fx.close(); }
});

test('a demonstration whose address is accepted still passes the gate when the statistics faults', async () => {
  const fx = await tryStore();
  try {
    const config = tryConfig({});
    const store = faultingStore(fx.store, new Set(['addTryLog']));
    const deps = { store, config, limits: effectiveLimits(config, await fx.store.getSettings()), secret: 's3cret', now: fx.clock.now,
      siteverify: async () => new Response(JSON.stringify({ success: true, action: 'try', hostname: 'try.example.com' }), { status: 200, headers: { 'content-type': 'application/json' } }) };
    const r = await runBuildGate({ origin: null, body: { site_url: 'www.bakery.example' }, clientAddress: '203.0.113.7' }, deps);
    assert.equal('origin' in r, true, `the gate refused the address: ${JSON.stringify(r.answer ?? r)}`);
    assert.equal(r.host, 'bakery.example', `the gate answered the host ${r.host}`);
  } finally { await fx.close(); }
});

test('with a store that answers, the statistics are recorded', async () => {
  const fx = await tryStore();
  try {
    await recordTryEvent(fx.store, { kind: 'view' }, fx.clock.now());
    const log = await fx.store.listTryLog(new Date(0));
    assert.equal(log.length, 1, 'nothing was recorded by a store that answers');
    assert.equal(log[0].kind, 'view');
  } finally { await fx.close(); }
});
