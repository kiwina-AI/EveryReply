// A request folded into work already running is forgotten when that work ends,
// whether it ended well or in a fault: the next sweep of the bakery's site does
// one pass, never an extra pass left over from a sweep that failed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { createDismissals } from '../../../packages/server/src/sites/dismissals.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

test('a sweep that failed leaves no pass queued for the next one', async () => {
  const passes = [];
  let failNext = true;
  const ctx = {
    store: {
      async getTenant(id) {
        passes.push(id);
        if (failNext) throw Object.assign(new Error('site unreadable'), { code: 'ESTORE' });
        return { id, dismissed: [] };
      },
      async listTenants() { return []; },
    },
    siteLocks: { siteWrite: async (_s, _id, fn) => fn({ dismissed: [] }) },
  };
  const d = createDismissals(ctx, { log: { warn() {}, info() {} } });
  const first = d.sweep('bakery');
  // A dismissal made while the sweep runs asks for one more pass.
  d.sweep('bakery');
  await first;
  const afterFailure = passes.length;
  failNext = false;
  passes.length = 0;
  await d.sweep('bakery');
  assert.equal(passes.length, 1, `a sweep that failed left ${passes.length - 1} extra pass or passes queued for the next sweep`);
  assert.ok(afterFailure >= 1, 'the failing sweep read the site at all');
});

test('a request folded into a sweep that ends well is still carried out once', async () => {
  const passes = [];
  const ctx = {
    store: {
      async getTenant(id) { passes.push(id); return { id, dismissed: [] }; },
      async listTenants() { return []; },
    },
    siteLocks: { siteWrite: async (_s, _id, fn) => fn({ dismissed: [] }) },
  };
  const d = createDismissals(ctx, { log: { warn() {}, info() {} } });
  const first = d.sweep('bakery');
  d.sweep('bakery');
  await first;
  assert.equal(passes.length, 2, 'a request during a sweep asks for one more pass');
});

test('every queue of folded requests is cleared however its work ended', () => {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) out.push({ path: relative(ROOT, p).split('\\').join('/'), text: readFileSync(p, 'utf8') });
    }
  };
  walk(join(ROOT, 'packages', 'server', 'src'));
  // A module that folds a request into work already running: the work is kept in one table and the request in another.
  const subjects = out.filter((m) => /\brunning\b[\s\S]*\bagain\b/.test(m.text) && /finally\s*\{/.test(m.text));
  assert.ok(subjects.length >= 1, `${subjects.length} modules fold a request into work already running`);
  const bad = [];
  for (const m of subjects) {
    for (const hit of m.text.matchAll(/finally\s*\{([\s\S]{0,300}?)\n\s*\}/g)) {
      const body = hit[1];
      if (/running\.delete\(/.test(body) && !/again\.delete\(/.test(body)) {
        bad.push(`${m.path}: work is forgotten while the request folded into it is kept`);
      }
    }
  }
  assert.deepEqual(bad, [], 'a folded request outlives the work it was folded into');
});
