// A change made while a failed write is reloading the last state on disk is lost with the reload:
// its write is reported as failed, never as done, whatever order the writes interleave in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { FlushQueue } from '../src/store/json-file.js';

test('property: no write is reported done unless its change is in what was written', async () => {
  await fc.assert(fc.asyncProperty(fc.array(fc.record({ at: fc.constantFrom('before', 'during-write', 'during-reload', 'after'), fail: fc.boolean() }), { minLength: 1, maxLength: 6 }), async (plan) => {
    let state = { items: [] };
    let disk = { items: [] };
    let writing = null, reloading = null;
    const failNext = [];
    const q = new FlushQueue({
      path: '/nowhere/store.json',
      getState: () => state,
      write: async (_p, text) => {
        await new Promise((r) => { writing = r; });
        if (failNext.shift()) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        disk = JSON.parse(text);
      },
      reload: async () => { await new Promise((r) => { reloading = r; }); state = structuredClone(disk); },
    });
    const outcomes = [];
    const change = (n) => { state.items.push(n); return q.flush().then(() => outcomes.push([n, true]), () => outcomes.push([n, false])); };
    const all = [];
    let n = 0;
    for (const step of plan) {
      failNext.push(step.fail);
      all.push(change(n++));
      await new Promise((r) => setImmediate(r));
      if (step.at === 'during-write' && writing) { all.push(change(n++)); }
      const w = writing; writing = null; w?.();
      await new Promise((r) => setImmediate(r));
      if (step.at === 'during-reload' && reloading) { all.push(change(n++)); }
      const rl = reloading; reloading = null; rl?.();
      await new Promise((r) => setImmediate(r));
    }
    for (let i = 0; i < 50 && (writing || reloading || outcomes.length < all.length); i++) {
      const w = writing; writing = null; w?.();
      const rl = reloading; reloading = null; rl?.();
      failNext.length = 0;
      await new Promise((r) => setImmediate(r));
    }
    await Promise.all(all);
    for (const [item, done] of outcomes) if (done) assert.ok(disk.items.includes(item), `write of ${item} was reported done but ${item} is not on disk: ${JSON.stringify(disk.items)}`);
  }), { numRuns: 300 });
});
