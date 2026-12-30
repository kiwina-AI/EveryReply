// A request the product refuses without doing any work never holds a visitor's
// allowance, not even while it is in flight: a blank question from one visitor
// of www.bakery.example never refuses the next visitor's real question.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import fc from 'fast-check';
import { admitVisitor } from '../../../packages/core/src/admission.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** A store that counts, with every write recorded as it happens. */
function countingStore(settings = {}) {
  const counts = new Map();
  const writes = [];
  return {
    writes,
    counts,
    async settingGet(k) { return settings[k] ?? null; },
    async secretGet() { return null; },
    async secretGetOrCreate(_k, make) { return make(); },
    async usageAdd(key, period, add) {
      writes.push({ key, calls: add.calls });
      const now = (counts.get(`${key}|${period}`) ?? 0) + (add.calls ?? 0);
      counts.set(`${key}|${period}`, now);
      return { calls: now };
    },
    async usageGet(key, period) { return { calls: counts.get(`${key}|${period}`) ?? 0 }; },
  };
}

const DEPS = (store) => ({ store, breaker: { isOpen: () => false }, now: () => 1_765_000_000_000, log: null });

test('a blank question never takes the day allowance from a real question', async () => {
  const store = countingStore({ visitor_questions_per_day: '1' });
  const blank = await admitVisitor({ kind: 'question', siteId: 'bakery', hours: null, demo: false, preview: false,
    blank: true, network: '203.0.113.0/24', pass: null }, DEPS(store));
  // The blank question is still in flight when the next visitor asks a real question.
  const real = await admitVisitor({ kind: 'question', siteId: 'bakery', hours: null, demo: false, preview: false,
    blank: false, network: '203.0.113.0/24', pass: null }, DEPS(store));
  assert.equal(real.code, null, "a blank question held the day's allowance against a real question");
  assert.equal(blank.code, null, 'the blank question itself was admitted');
  await blank.release();
  await real.spend();
});

test('a blank question writes nothing at all', async () => {
  await fc.assert(fc.asyncProperty(
    fc.integer({ min: 1, max: 5 }), fc.constantFrom(null, 'pass-value'), fc.boolean(),
    async (cap, pass, armed) => {
      const store = countingStore({ visitor_questions_per_day: String(cap),
        ...(armed ? { turnstile_enabled: 'true', turnstile_site_key: 'site-key' } : {}) });
      const a = await admitVisitor({ kind: 'question', siteId: 'bakery', hours: null, demo: false, preview: false,
        blank: true, network: '198.51.100.0/24', pass }, DEPS(store));
      await a.release();
      assert.deepEqual(store.writes, [], 'a blank question wrote a usage count');
      assert.equal(a.code, null, 'a blank question was refused for an allowance it never took');
    },
  ), { numRuns: 60 });
});

test('a real question still takes the allowance it is given', async () => {
  const store = countingStore({ visitor_questions_per_day: '1' });
  const first = await admitVisitor({ kind: 'question', siteId: 'bakery', hours: null, demo: false, preview: false,
    blank: false, network: '203.0.113.0/24', pass: null }, DEPS(store));
  await first.spend();
  const second = await admitVisitor({ kind: 'question', siteId: 'bakery', hours: null, demo: false, preview: false,
    blank: false, network: '203.0.113.0/24', pass: null }, DEPS(store));
  assert.equal(second.code, 'visitor_limit', 'a day allowance of one refuses the second question');
});

test('every question admitted by a route says whether it is blank', () => {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  for (const pkg of ['server', 'core', 'worker']) {
    try { walk(join(ROOT, 'packages', pkg, 'src')); } catch { /* a package not installed here */ }
  }
  const callers = out.filter((m) => /admitVisitor\(\{/.test(m.text) && !m.path.endsWith('admission.js'));
  assert.ok(callers.length >= 1, `${callers.length} callers of the visitor admission`);
  const bad = [];
  for (const m of callers) {
    for (const hit of m.text.matchAll(/admitVisitor\(\{([\s\S]{0,400}?)\}/g)) {
      const call = hit[1];
      if (/kind: 'question'/.test(call) && !/blank:/.test(call)) bad.push(`${m.path}: a question is admitted without saying whether it is blank`);
    }
  }
  assert.deepEqual(bad, [], 'a question is admitted before the product knows it has words');
});
