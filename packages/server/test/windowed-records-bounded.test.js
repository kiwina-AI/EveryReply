// What the product keeps in memory about recent events is bounded by the rule
// that reads it, never by the rate of the events: fifty thousand events inside
// one window cost no more than the rule needs. Every module that holds a window
// is found by searching the sources, and each is driven here or named with what
// bounds it, so a keeper added later fails the scan until it is one or the other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createBreaker } from '../../core/src/turnstile.js';
import { Limiter } from '../src/http/ratelimit.js';
import { meetsBound } from '../../core/test/helpers/timing.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const EVENTS = 50_000;
const BUDGET_MS = 3000;

/** Every source file of every package. */
function sources() {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { if (!['node_modules', 'test', 'build', 'ui'].includes(e.name)) walk(p); } else if (p.endsWith('.js')) out.push(p);
    }
  };
  walk(ROOT);
  return out;
}

/** @param {() => void} work */
function msOf(work) {
  const started = process.hrtime.bigint();
  work();
  return Number(process.hrtime.bigint() - started) / 1e6;
}

/** Each keeper driven at volume, with the rule that reads what it keeps. */
const DRIVEN = {
  'core/src/turnstile.js': () => {
    let t = 0;
    const breaker = createBreaker(() => t);
    const unknown = { outcome: 'unknown', reachable: false, codes: [] };
    const ms = msOf(() => { for (let i = 0; i < EVENTS; i += 1) { t += 1; breaker.record(unknown); } });
    // The rule still holds after the flood: an answered call closes the breaker,
    // three unknown outcomes inside the window open it again.
    breaker.record({ outcome: 'genuine', reachable: true, codes: [] });
    assert.equal(breaker.isOpen(), false, 'an answered call closes the breaker');
    for (let i = 0; i < 3; i += 1) { t += 1; breaker.record(unknown); }
    assert.equal(breaker.isOpen(), true, 'three unknown outcomes inside the window open the breaker');
    return ms;
  },
  'server/src/http/ratelimit.js': () => {
    let now = 0;
    const limiter = new Limiter({ windowMs: 60_000, maxKeys: 1000, now: () => now });
    const ms = msOf(() => { for (let i = 0; i < EVENTS; i += 1) { now += 1; limiter.hit(`192.0.2.${i}`, 10); } });
    assert.ok(limiter.table.size <= 1000, `the table holds ${limiter.table.size} keys`);
    assert.equal(limiter.hit('198.51.100.9', 1), 0);
    assert.notEqual(limiter.hit('198.51.100.9', 1), 0, 'the limit still refuses the second request of a window');
    return ms;
  },
};

/** A module that names a window and keeps nothing, with what it does instead. */
const NOT_A_KEEPER = {
  'core/src/config-table.js': 'declares the settings RATE_LIMIT_WINDOW_MS and SPEND_LIMIT_WINDOW; it keeps no event',
  'core/src/rate-buckets.js': 'names the buckets and the setting of each; the counting is the limiter of the host',
  'core/src/try/rate.js': 'names the buckets of the Try routes and works out the seconds left of a window',
  'core/src/spend-limit.js': 'reads the ceiling and its window from the settings; the spending is counted in the store',
  'server/src/server.js': 'builds the limiter with a cap on its keys',
  'server/src/http/app.js': 'builds the limiter with a cap on its keys',
  'server/src/services/limits.js': 'names the spending settings the console reads and writes',
  'worker/src/rate.js': 'counts in the database, since an isolate of the Worker keeps nothing between requests',
};

test('every module that holds a window of recent events is driven at volume here or named with what bounds it', () => {
  const files = sources();
  assert.ok(files.length > 50, 'the source files were not found');
  const keepers = files.filter((f) => /WINDOW_MS|windowMs/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(ROOT.length));
  assert.ok(keepers.length > 4, `${keepers.length} modules name a window`);
  assert.deepEqual(keepers.filter((k) => !(k in DRIVEN) && !(k in NOT_A_KEEPER)), []);
  assert.deepEqual(Object.keys(DRIVEN).filter((k) => !keepers.includes(k)), [], 'a driven module is no longer found by the search');
});

for (const [name, drive] of Object.entries(DRIVEN)) {
  test(`${name}: fifty thousand events inside one window cost no more than the rule needs`, () => {
    assert.equal(meetsBound(() => {
      const ms = drive();
      return ms < BUDGET_MS ? '' : `${EVENTS} events took ${ms.toFixed(0)} ms, over the ${BUDGET_MS} ms budget`;
    }), '');
  });
}
